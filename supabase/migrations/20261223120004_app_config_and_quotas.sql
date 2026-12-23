-- MyMusic V2, Phase 1 — Migration 04: provider-capacity guard and quotas
--
-- Free-plan reality check (the project is on Supabase FREE):
--   * total Storage across the whole project: 1 GiB
--   * maximum individual upload:            50 MiB
--   * PostgreSQL database:                  500 MB
--
-- Production targets (2 GiB personal / 5 GiB shared / 250 MiB files) must
-- therefore NEVER be copied into this project as literal limits. Instead:
--
--   effective_limit = least(configured_app_limit,
--                           provider_limit - provider_headroom)
--
-- `app_config` carries both the provider ceiling and the (much smaller,
-- operator-tunable) application quotas. CHECK constraints make it
-- impossible, even for a buggy function, to record counters above the
-- provider ceiling minus headroom, or to configure app limits above it.
-- Every mutating quota function first locks the singleton app_config row,
-- so concurrent reservations are serialised before any counter moves:
-- there is no check-then-act window in which two uploads can both pass.
--
-- Upload flow that this migration enforces:
--   1. reserve_storage(track_id, size)   -- held reservation + counters
--   2. upload object to the private bucket at <owner>/<track_id>
--      (Storage INSERT policy requires the matching held reservation)
--   3. insert the tracks row             -- trigger commits the reservation
-- Deleting the track row releases its used bytes. Reservations that are
-- never committed expire (15 min default) and release their held bytes.

-- ---------------------------------------------------------------------------
-- app_config (singleton)
-- ---------------------------------------------------------------------------

create table public.app_config (
  id boolean primary key default true check (id),
  environment text not null default 'free-development'
    constraint app_config_environment_check
    check (environment in ('free-development', 'production')),
  -- Actual provider ceilings for the FREE plan. The guard compares
  -- everything against these, never against future production targets.
  provider_storage_limit_bytes bigint not null
    constraint app_config_provider_limit_positive check (provider_storage_limit_bytes > 0),
  -- Actual provider per-object upload ceiling (FREE plan: 50 MiB). The
  -- application max_file_bytes may never exceed this, independently of
  -- the total-storage ceiling below.
  provider_max_file_bytes bigint not null
    constraint app_config_provider_max_file_positive check (provider_max_file_bytes > 0),
  provider_headroom_bytes bigint not null
    constraint app_config_headroom_nonneg check (provider_headroom_bytes >= 0),
  provider_reserved_bytes bigint not null default 0
    constraint app_config_provider_reserved_nonneg check (provider_reserved_bytes >= 0),
  provider_used_bytes bigint not null default 0
    constraint app_config_provider_used_nonneg check (provider_used_bytes >= 0),
  -- Application limits (free-development values; see INSERT below).
  max_file_bytes bigint not null
    constraint app_config_max_file_positive check (max_file_bytes > 0),
  personal_quota_bytes bigint not null
    constraint app_config_personal_quota_positive check (personal_quota_bytes > 0),
  shared_quota_bytes bigint not null
    constraint app_config_shared_quota_positive check (shared_quota_bytes > 0),
  reservation_ttl_minutes integer not null default 15
    constraint app_config_ttl_range check (reservation_ttl_minutes between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Provider-capacity guard: nothing may be configured or counted above
  -- (provider limit - headroom). Headroom stays free for metadata, WAV
  -- headers, test uploads and provider-side bookkeeping.
  constraint app_config_headroom_below_limit
    check (provider_headroom_bytes < provider_storage_limit_bytes),
  constraint app_config_counters_within_provider
    check (
      provider_used_bytes + provider_reserved_bytes
      <= provider_storage_limit_bytes - provider_headroom_bytes
    ),
  constraint app_config_max_file_within_provider
    check (max_file_bytes <= provider_storage_limit_bytes - provider_headroom_bytes),
  constraint app_config_max_file_within_provider_file_limit
    check (max_file_bytes <= provider_max_file_bytes),
  constraint app_config_provider_max_file_within_total
    check (provider_max_file_bytes <= provider_storage_limit_bytes - provider_headroom_bytes),
  constraint app_config_personal_within_provider
    check (personal_quota_bytes <= provider_storage_limit_bytes - provider_headroom_bytes),
  constraint app_config_shared_within_provider
    check (shared_quota_bytes <= provider_storage_limit_bytes - provider_headroom_bytes)
);

comment on table public.app_config is
  'Singleton. Provider ceilings (FREE plan: 1 GiB total storage) plus smaller operator-tunable app quotas. CHECK constraints cap every app limit and counter at provider_limit - headroom. Writable only by privileged roles via SQL migrations, never through the client API.';

-- FREE-development values:
--   provider limit 1 GiB        = 1073741824
--   headroom 10%                =  107374182
--   max file 50 MiB             =   52428800
--   personal test quota 200 MiB =  209715200  (NOT the 2 GiB production target)
--   shared test quota 256 MiB   =  268435456  (NOT the 5 GiB production target)
insert into public.app_config (
  environment,
  provider_storage_limit_bytes,
  provider_max_file_bytes,
  provider_headroom_bytes,
  max_file_bytes,
  personal_quota_bytes,
  shared_quota_bytes,
  reservation_ttl_minutes
)
values (
  'free-development',
  1073741824,
  52428800,
  107374182,
  52428800,
  209715200,
  268435456,
  15
)
on conflict (id) do nothing;

alter table public.app_config enable row level security;

revoke all on table public.app_config from public, anon, authenticated;
grant select on table public.app_config to authenticated;

create trigger app_config_set_updated_at
before update on public.app_config
for each row execute function public.set_updated_at();

-- Readable by signed-in clients (limits are not secret); no write policy,
-- and no write grant, so API clients cannot change limits or counters.
create policy app_config_select_authenticated
on public.app_config
for select
to authenticated
using (true);

-- ---------------------------------------------------------------------------
-- quota_counters (per user; only SECURITY DEFINER functions may write)
-- ---------------------------------------------------------------------------

create table public.quota_counters (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  reserved_bytes bigint not null default 0
    constraint quota_counters_reserved_nonneg check (reserved_bytes >= 0),
  used_bytes bigint not null default 0
    constraint quota_counters_used_nonneg check (used_bytes >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.quota_counters is
  'Per-user byte counters. Clients have SELECT on their own row only (no INSERT/UPDATE/DELETE grant or policy); all writes happen inside the SECURITY DEFINER quota functions in this migration.';

alter table public.quota_counters enable row level security;

revoke all on table public.quota_counters from public, anon, authenticated;
grant select on table public.quota_counters to authenticated;

create trigger quota_counters_set_updated_at
before update on public.quota_counters
for each row execute function public.set_updated_at();

create policy quota_counters_select_own
on public.quota_counters
for select
to authenticated
using (user_id = (select auth.uid()));

-- Last-line guard: counters may never grow past the effective personal
-- quota (least of configured quota and provider capacity). Decreases are
-- always allowed so a lowered config can never trap usage above the cap.
create or replace function public.guard_quota_counter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cfg public.app_config%rowtype;
  v_cap bigint;
begin
  select * into v_cfg from public.app_config where id;
  if not found then
    return new;
  end if;
  v_cap := least(
    v_cfg.personal_quota_bytes,
    v_cfg.provider_storage_limit_bytes - v_cfg.provider_headroom_bytes
  );
  if new.reserved_bytes + new.used_bytes > v_cap
     and (tg_op = 'INSERT' or new.reserved_bytes + new.used_bytes > old.reserved_bytes + old.used_bytes) then
    raise exception 'quota counter would exceed the effective personal quota'
      using errcode = '53400';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_quota_counter() from public;

create trigger quota_counters_guard
before insert or update on public.quota_counters
for each row execute function public.guard_quota_counter();

-- One counter row per profile, created with the profile.
create or replace function public.create_quota_counter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.quota_counters (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.create_quota_counter() from public;

create trigger profiles_create_quota_counter
after insert on public.profiles
for each row execute function public.create_quota_counter();

insert into public.quota_counters (user_id)
select id from public.profiles
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- storage_reservations
-- ---------------------------------------------------------------------------

create table public.storage_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Client-generated track UUID reserved before upload. Deliberately no FK
  -- to public.tracks: the track row is inserted only after the object
  -- upload, and the INSERT trigger matches it to this reservation.
  track_id uuid not null,
  size_bytes bigint not null
    constraint storage_reservations_size_positive check (size_bytes > 0),
  status text not null default 'held'
    constraint storage_reservations_status_check
    check (status in ('held', 'committed', 'released', 'expired')),
  expires_at timestamptz not null,
  committed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.storage_reservations is
  'Time-boxed upload slots. reserve_storage() creates a held row and moves counters; the tracks INSERT trigger commits it; release_reservation()/expiry frees held bytes. Clients may read their own rows but cannot write them directly.';

-- At most one held reservation per future track.
create unique index storage_reservations_one_held_per_track
  on public.storage_reservations (track_id)
  where status = 'held';

create index storage_reservations_user_status_idx
  on public.storage_reservations (user_id, status);
create index storage_reservations_track_id_idx
  on public.storage_reservations (track_id);

alter table public.storage_reservations enable row level security;

revoke all on table public.storage_reservations from public, anon, authenticated;
grant select on table public.storage_reservations to authenticated;

create policy storage_reservations_select_own
on public.storage_reservations
for select
to authenticated
using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Quota functions. Lock order is always: app_config row -> quota_counters
-- row -> reservation row. Holding the app_config lock serialises every
-- reservation/commit/release, which is what makes concurrent over-
-- allocation impossible (no two transactions can pass the provider check
-- against the same stale counters).
-- ---------------------------------------------------------------------------

create or replace function public.expire_stale_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_count integer := 0;
begin
  perform 1 from public.app_config where id for update;

  for r in
    select id, user_id, size_bytes
    from public.storage_reservations
    where status = 'held' and expires_at <= now()
    order by expires_at
    for update skip locked
  loop
    update public.storage_reservations
    set status = 'expired', released_at = now()
    where id = r.id;
    update public.quota_counters
    set reserved_bytes = greatest(reserved_bytes - r.size_bytes, 0)
    where user_id = r.user_id;
    update public.app_config
    set provider_reserved_bytes = greatest(provider_reserved_bytes - r.size_bytes, 0)
    where id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

comment on function public.expire_stale_reservations() is
  'Moves overdue held reservations to expired and returns their bytes to both counters. Called at the start of every quota operation; safe for any signed-in user to trigger (it can only expire overdue holds).';

revoke all on function public.expire_stale_reservations() from public;
grant execute on function public.expire_stale_reservations() to authenticated;

create or replace function public.reserve_storage(p_track_id uuid, p_size_bytes bigint)
returns public.storage_reservations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.app_config%rowtype;
  v_counter public.quota_counters%rowtype;
  v_existing public.storage_reservations%rowtype;
  v_result public.storage_reservations%rowtype;
  v_provider_cap bigint;
  v_effective_personal bigint;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_track_id is null or p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'a track id and a positive size in bytes are required'
      using errcode = '22023';
  end if;

  -- Serialise against every other quota mutation.
  select * into v_cfg from public.app_config where id for update;
  if not found then
    raise exception 'app_config singleton is missing' using errcode = '55000';
  end if;

  perform public.expire_stale_reservations();

  if p_size_bytes > v_cfg.max_file_bytes then
    raise exception 'file size % exceeds max_file_bytes %', p_size_bytes, v_cfg.max_file_bytes
      using errcode = '53400';
  end if;

  -- Idempotent retry: same user re-reserving the same held track+size
  -- returns the existing hold instead of double-counting.
  select * into v_existing
  from public.storage_reservations
  where track_id = p_track_id and status in ('held', 'committed')
  order by created_at desc
  limit 1;

  if found then
    if v_existing.status = 'committed' then
      raise exception 'track % already has a committed upload', p_track_id
        using errcode = '23505';
    end if;
    if v_existing.user_id is distinct from v_uid
       or v_existing.size_bytes is distinct from p_size_bytes then
      raise exception 'track % is already reserved with different parameters', p_track_id
        using errcode = '23505';
    end if;
    return v_existing;
  end if;

  if exists (select 1 from public.tracks where id = p_track_id) then
    raise exception 'track % already exists', p_track_id using errcode = '23505';
  end if;

  insert into public.quota_counters (user_id) values (v_uid)
  on conflict (user_id) do nothing;
  select * into v_counter
  from public.quota_counters
  where user_id = v_uid
  for update;

  v_provider_cap := v_cfg.provider_storage_limit_bytes - v_cfg.provider_headroom_bytes;

  if v_cfg.provider_used_bytes + v_cfg.provider_reserved_bytes + p_size_bytes > v_provider_cap then
    raise exception 'provider_capacity_exceeded: reserving % bytes would exceed the provider storage limit minus headroom', p_size_bytes
      using errcode = '53400';
  end if;

  v_effective_personal := least(v_cfg.personal_quota_bytes, v_provider_cap);

  if v_counter.used_bytes + v_counter.reserved_bytes + p_size_bytes > v_effective_personal then
    raise exception 'personal_quota_exceeded: reserving % bytes would exceed the effective personal quota %', p_size_bytes, v_effective_personal
      using errcode = '53400';
  end if;

  insert into public.storage_reservations (user_id, track_id, size_bytes, expires_at)
  values (
    v_uid,
    p_track_id,
    p_size_bytes,
    now() + make_interval(mins => v_cfg.reservation_ttl_minutes)
  )
  returning * into v_result;

  update public.quota_counters
  set reserved_bytes = reserved_bytes + p_size_bytes
  where user_id = v_uid;

  update public.app_config
  set provider_reserved_bytes = provider_reserved_bytes + p_size_bytes
  where id;

  return v_result;
end;
$$;

comment on function public.reserve_storage(uuid, bigint) is
  'Atomically holds quota for a future upload: locks app_config, sweeps expired holds, checks provider capacity and the effective personal quota, then records the hold. Idempotent for an identical retry.';

revoke all on function public.reserve_storage(uuid, bigint) from public;
grant execute on function public.reserve_storage(uuid, bigint) to authenticated;

create or replace function public.release_reservation(p_track_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_res public.storage_reservations%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  perform 1 from public.app_config where id for update;
  perform public.expire_stale_reservations();

  select * into v_res
  from public.storage_reservations
  where track_id = p_track_id and user_id = v_uid and status = 'held'
  for update;

  if not found then
    if exists (
      select 1 from public.storage_reservations
      where track_id = p_track_id and user_id = v_uid and status = 'committed'
    ) then
      raise exception 'reservation for track % is already committed; delete the track to release its bytes', p_track_id
        using errcode = '55000';
    end if;
    return false; -- already released/expired: releasing again is a no-op
  end if;

  update public.storage_reservations
  set status = 'released', released_at = now()
  where id = v_res.id;

  update public.quota_counters
  set reserved_bytes = greatest(reserved_bytes - v_res.size_bytes, 0)
  where user_id = v_uid;

  update public.app_config
  set provider_reserved_bytes = greatest(provider_reserved_bytes - v_res.size_bytes, 0)
  where id;

  return true;
end;
$$;

comment on function public.release_reservation(uuid) is
  'Frees a held (not yet committed) reservation and returns its bytes. Releasing a committed reservation is rejected; delete the track instead.';

revoke all on function public.release_reservation(uuid) from public;
grant execute on function public.release_reservation(uuid) to authenticated;

-- Internal: called only by the tracks INSERT trigger. NOT granted to
-- authenticated, so clients cannot move reserved bytes to used without
-- actually creating the owning track row.
create or replace function public.commit_reservation(
  p_track_id uuid,
  p_user_id uuid,
  p_size_bytes bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.storage_reservations%rowtype;
begin
  perform 1 from public.app_config where id for update;
  perform public.expire_stale_reservations();

  select * into v_res
  from public.storage_reservations
  where track_id = p_track_id and status = 'held'
  for update;

  if not found then
    raise exception 'no active storage reservation for track %; call reserve_storage first', p_track_id
      using errcode = '55000';
  end if;

  if v_res.user_id is distinct from p_user_id or v_res.size_bytes is distinct from p_size_bytes then
    raise exception 'storage reservation for track % does not match the track owner and size', p_track_id
      using errcode = '42501';
  end if;

  update public.quota_counters
  set reserved_bytes = reserved_bytes - p_size_bytes,
      used_bytes = used_bytes + p_size_bytes
  where user_id = p_user_id;
  if not found then
    raise exception 'quota counter missing for user %', p_user_id using errcode = '55000';
  end if;

  update public.app_config
  set provider_reserved_bytes = provider_reserved_bytes - p_size_bytes,
      provider_used_bytes = provider_used_bytes + p_size_bytes
  where id;

  update public.storage_reservations
  set status = 'committed', committed_at = now()
  where id = v_res.id;
end;
$$;

comment on function public.commit_reservation(uuid, uuid, bigint) is
  'Internal only (revoked from clients): moves a held reservation to committed. Invoked by the tracks BEFORE INSERT trigger.';

revoke all on function public.commit_reservation(uuid, uuid, bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Track lifecycle triggers (insert commits, delete releases)
-- ---------------------------------------------------------------------------

create or replace function public.track_insert_commit_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max_file bigint;
begin
  select max_file_bytes into v_max_file from public.app_config where id;
  if new.file_size_bytes > v_max_file then
    raise exception 'file_size_bytes % exceeds max_file_bytes %', new.file_size_bytes, v_max_file
      using errcode = '53400';
  end if;

  perform public.commit_reservation(new.id, new.owner_id, new.file_size_bytes);
  return new;
end;
$$;

revoke all on function public.track_insert_commit_reservation() from public;

create trigger tracks_commit_reservation
before insert on public.tracks
for each row execute function public.track_insert_commit_reservation();

create or replace function public.track_delete_release_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.app_config where id for update;

  update public.app_config
  set provider_used_bytes = greatest(provider_used_bytes - old.file_size_bytes, 0)
  where id;

  update public.quota_counters
  set used_bytes = greatest(used_bytes - old.file_size_bytes, 0)
  where user_id = old.owner_id;

  update public.storage_reservations
  set status = 'released', released_at = now()
  where track_id = old.id and status = 'committed';

  return old;
end;
$$;

revoke all on function public.track_delete_release_quota() from public;

create trigger tracks_release_quota_on_delete
after delete on public.tracks
for each row execute function public.track_delete_release_quota();

-- ---------------------------------------------------------------------------
-- Shared-quota guard for group_song_access
-- ---------------------------------------------------------------------------

create or replace function public.check_shared_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cfg public.app_config%rowtype;
  v_track_size bigint;
  v_current bigint;
  v_effective bigint;
begin
  -- Serialise concurrent shares into the same group.
  perform 1 from public.groups where id = new.group_id for update;

  select * into v_cfg from public.app_config where id;
  if not found then
    return new;
  end if;

  select file_size_bytes into v_track_size from public.tracks where id = new.track_id;

  select coalesce(sum(t.file_size_bytes), 0) into v_current
  from public.group_song_access as gsa
  join public.tracks as t on t.id = gsa.track_id
  where gsa.group_id = new.group_id;

  v_effective := least(
    v_cfg.shared_quota_bytes,
    v_cfg.provider_storage_limit_bytes - v_cfg.provider_headroom_bytes
  );

  if v_current + v_track_size > v_effective then
    raise exception 'shared_quota_exceeded: group already holds % of % shared bytes', v_current, v_effective
      using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function public.check_shared_quota() from public;

create trigger group_song_access_check_shared_quota
before insert on public.group_song_access
for each row execute function public.check_shared_quota();
