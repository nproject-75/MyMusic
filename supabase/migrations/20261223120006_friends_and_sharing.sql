-- MyMusic V2, Phase 2 — Migration 06: friends system and friend sharing
--
-- Adds, additively on top of Phase 1:
--   * profiles.username (unique handle) + controlled username search
--     (the Phase 1 "any signed-in user can read any profile" policy is
--     tightened to self / friend / pending-request / co-group-member);
--   * friendships, friend_requests (responded to only via an atomic RPC),
--     and blocks (inserting a block severs friendship, pending requests
--     and friend shares between the pair);
--   * friend-based track sharing: tracks.friend_visibility
--     ('private' | 'all_friends') for friends-only songs, plus
--     friend_song_access rows for selected-friend shares. can_read_track()
--     is extended accordingly and additionally denies reads across a
--     block in either direction. Unfriending revokes friend-based access
--     immediately because every read re-checks current friendship;
--   * track descriptive metadata columns used by uploads (year, genre,
--     lyrics, accent colours);
--   * reservation refresh: re-reserving the same held track+size extends
--     its TTL instead of leaving the original expiry to lapse mid-upload;
--   * a private `avatars` bucket (image MIME only, 2 MiB cap, owner-write
--     under '<owner_id>/avatar[-<n>].<ext>').

-- ---------------------------------------------------------------------------
-- profiles.username
-- ---------------------------------------------------------------------------

alter table public.profiles
add column username text;

-- Deterministic backfill for pre-Phase-2 rows (sanitised display name,
-- numeric suffix on collision). Runs in created_at order.
do $$
declare
  r record;
  v_base text;
  v_user text;
  v_n integer;
begin
  for r in
    select id, display_name
    from public.profiles
    where username is null
    order by created_at, id
  loop
    v_base := regexp_replace(lower(r.display_name), '[^a-z0-9_]+', '_', 'g');
    v_base := regexp_replace(v_base, '^_+|_+$', '', 'g');
    if char_length(v_base) < 3 then
      v_base := v_base || '_' || substr(replace(r.id::text, '-', ''), 1, 6);
    end if;
    v_base := left(v_base, 20);
    v_user := v_base;
    v_n := 0;
    while exists (select 1 from public.profiles where username = v_user) loop
      v_n := v_n + 1;
      if v_n > 900 then
        v_user := left(v_base, 13) || '_' || substr(md5(r.id::text), 1, 6);
        exit;
      end if;
      v_user := left(v_base, 20 - char_length(v_n::text) - 1) || '_' || v_n::text;
    end loop;
    update public.profiles set username = v_user where id = r.id;
  end loop;
end;
$$;

alter table public.profiles
alter column username set not null,
add constraint profiles_username_format
  check (username ~ '^[a-z0-9][a-z0-9_]{2,19}$');

create unique index profiles_username_unique_idx
  on public.profiles (username);

comment on column public.profiles.username is
  'Unique lowercase handle ([a-z0-9_]{3,20}) used for friend search. Claimed from signup metadata by handle_new_auth_user with a generated fallback; uniqueness is enforced here.';

-- Signup now also claims a username. A taken username falls back to a
-- generated handle instead of failing the Auth signup transaction.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display text;
  v_requested text;
  v_username text;
begin
  v_display := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(new.email, '@', 1), ''),
    'MyMusic user'
  );
  v_requested := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  if v_requested ~ '^[a-z0-9][a-z0-9_]{2,19}$' then
    v_username := v_requested;
  else
    v_username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;

  begin
    insert into public.profiles (id, display_name, username)
    values (new.id, v_display, v_username)
    on conflict (id) do nothing;
  exception when unique_violation then
    insert into public.profiles (id, display_name, username)
    values (
      new.id,
      v_display,
      'user_' || substr(replace(new.id::text, '-', ''), 1, 12)
    )
    on conflict (id) do nothing;
  end;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;

-- ---------------------------------------------------------------------------
-- friendships / friend_requests / blocks (tables first, helpers next)
-- ---------------------------------------------------------------------------

create table public.friendships (
  user_a_id uuid not null references public.profiles (id) on delete cascade,
  user_b_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a_id, user_b_id),
  -- Canonical ordering: user_a_id < user_b_id (uuid ordering), so each
  -- unordered pair has exactly one possible row.
  constraint friendships_canonical_pair
    check (user_a_id < user_b_id)
);

comment on table public.friendships is
  'Undirected friendship edges, stored once per unordered pair in canonical (least, greatest) order. Rows are created only by respond_to_friend_request(''accept''); either side may delete their own edge (unfriend).';

create index friendships_user_b_idx on public.friendships (user_b_id);

alter table public.friendships enable row level security;
revoke all on table public.friendships from public, anon;
grant select, delete on table public.friendships to authenticated;

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    constraint friend_requests_status_check
    check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_not_self
    check (sender_id <> recipient_id)
);

comment on table public.friend_requests is
  'Friend request lifecycle. Status changes happen only through respond_to_friend_request() so accepting is atomic with friendship creation.';

create unique index friend_requests_one_pending_per_pair
  on public.friend_requests (sender_id, recipient_id)
  where status = 'pending';

create index friend_requests_recipient_status_idx
  on public.friend_requests (recipient_id, status);
create index friend_requests_sender_status_idx
  on public.friend_requests (sender_id, status);

alter table public.friend_requests enable row level security;
revoke all on table public.friend_requests from public, anon;
grant select, insert, delete on table public.friend_requests to authenticated;

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self
    check (blocker_id <> blocked_id)
);

comment on table public.blocks is
  'Directed blocks. Visible only to the blocker. Inserting a block severs the friendship, cancels pending requests both ways, and deletes friend shares between the pair (trigger below).';

create index blocks_blocked_idx on public.blocks (blocked_id);

alter table public.blocks enable row level security;
revoke all on table public.blocks from public, anon;
grant select, insert, delete on table public.blocks to authenticated;

-- ---------------------------------------------------------------------------
-- Relationship helpers (after the tables exist)
-- ---------------------------------------------------------------------------

create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null
    and p_b is not null
    and p_a <> p_b
    and exists (
      select 1
      from public.friendships
      where user_a_id = least(p_a, p_b)
        and user_b_id = greatest(p_a, p_b)
    );
$$;

comment on function public.are_friends(uuid, uuid) is
  'True when the two users are currently friends (canonical pair row exists). SECURITY DEFINER for use inside policies.';

revoke all on function public.are_friends(uuid, uuid) from public;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

create or replace function public.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null
    and p_b is not null
    and exists (
      select 1
      from public.blocks
      where (blocker_id = p_a and blocked_id = p_b)
         or (blocker_id = p_b and blocked_id = p_a)
    );
$$;

comment on function public.is_blocked_between(uuid, uuid) is
  'True when a block exists in either direction between the two users.';

revoke all on function public.is_blocked_between(uuid, uuid) from public;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Friendship / request / block policies
-- ---------------------------------------------------------------------------

create policy friendships_select_either_side
on public.friendships
for select
to authenticated
using (user_a_id = (select auth.uid()) or user_b_id = (select auth.uid()));

-- No INSERT policy: friendships are created only by the accept RPC.
create policy friendships_delete_either_side
on public.friendships
for delete
to authenticated
using (user_a_id = (select auth.uid()) or user_b_id = (select auth.uid()));

create policy friend_requests_select_counterparties
on public.friend_requests
for select
to authenticated
using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));

create policy friend_requests_insert_sender
on public.friend_requests
for insert
to authenticated
with check (
  sender_id = (select auth.uid())
  and sender_id <> recipient_id
  and not public.is_blocked_between(sender_id, recipient_id)
  and not public.are_friends(sender_id, recipient_id)
);

-- No UPDATE policy: responses go through respond_to_friend_request().
-- The sender may delete a still-pending request they sent (cancel).
create policy friend_requests_delete_sender_pending
on public.friend_requests
for delete
to authenticated
using (sender_id = (select auth.uid()) and status = 'pending');

create or replace function public.guard_friend_request_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sender_id is distinct from old.sender_id
     or new.recipient_id is distinct from old.recipient_id
     or new.created_at is distinct from old.created_at then
    raise exception 'friend request sender, recipient and created_at are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_friend_request_update() from public;

create trigger friend_requests_guard_update
before update on public.friend_requests
for each row execute function public.guard_friend_request_update();

create policy blocks_select_own
on public.blocks
for select
to authenticated
using (blocker_id = (select auth.uid()));

create policy blocks_insert_own
on public.blocks
for insert
to authenticated
with check (blocker_id = (select auth.uid()) and blocker_id <> blocked_id);

create policy blocks_delete_own
on public.blocks
for delete
to authenticated
using (blocker_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Track metadata columns + friend-visibility flag
-- ---------------------------------------------------------------------------

alter table public.tracks
add column year integer
  constraint tracks_year_range
  check (year is null or (year >= 1000 and year <= 9999)),
add column genre text
  constraint tracks_genre_len
  check (genre is null or char_length(genre) <= 100),
add column lyrics text
  constraint tracks_lyrics_len
  check (lyrics is null or char_length(lyrics) <= 20000),
add column accent text
  constraint tracks_accent_format
  check (accent is null or accent ~ '^#[0-9a-fA-F]{6}$'),
add column accent_alt text
  constraint tracks_accent_alt_format
  check (accent_alt is null or accent_alt ~ '^#[0-9a-fA-F]{6}$'),
add column friend_visibility text not null default 'private'
  constraint tracks_friend_visibility_check
  check (friend_visibility in ('private', 'all_friends'));

comment on column public.tracks.friend_visibility is
  '''private'': only selected-friend shares (friend_song_access) and group shares apply. ''all_friends'': every current friend of the owner may read the track. Evaluated live, so unfriending revokes immediately.';

-- ---------------------------------------------------------------------------
-- friend_song_access (selected-friend shares)
-- ---------------------------------------------------------------------------

create table public.friend_song_access (
  track_id uuid not null references public.tracks (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  shared_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (track_id, user_id),
  constraint friend_song_access_not_self_share
    check (user_id <> shared_by)
);

comment on table public.friend_song_access is
  'Selected-friend shares: one row per (track, friend) the owner chose. Read access additionally requires the friendship to still exist, so unfriending revokes even before any cleanup.';

create index friend_song_access_user_idx
  on public.friend_song_access (user_id);

alter table public.friend_song_access enable row level security;
revoke all on table public.friend_song_access from public, anon;
grant select, insert, delete on table public.friend_song_access to authenticated;

create or replace function public.guard_friend_song_access_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_track_owner uuid;
begin
  select owner_id into v_track_owner
  from public.tracks
  where id = new.track_id;

  if v_track_owner is null then
    raise exception 'friend_song_access.track_id does not reference a track'
      using errcode = '23503';
  end if;

  if new.shared_by is distinct from v_track_owner then
    raise exception 'only the track owner may share a track'
      using errcode = '42501';
  end if;

  if not public.are_friends(new.shared_by, new.user_id) then
    raise exception 'selected-friend shares require an active friendship'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_friend_song_access_insert() from public;

create trigger friend_song_access_guard_insert
before insert on public.friend_song_access
for each row execute function public.guard_friend_song_access_insert();

create policy friend_song_access_select
on public.friend_song_access
for select
to authenticated
using (
  shared_by = (select auth.uid())
  or user_id = (select auth.uid())
);

create policy friend_song_access_insert_owner
on public.friend_song_access
for insert
to authenticated
with check (
  shared_by = (select auth.uid())
  and exists (
    select 1 from public.tracks t
    where t.id = track_id and t.owner_id = (select auth.uid())
  )
  and public.are_friends((select auth.uid()), user_id)
);

create policy friend_song_access_delete_owner
on public.friend_song_access
for delete
to authenticated
using (shared_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- can_read_track(): Phase 2 predicate (replaces the Phase 1 definition)
-- ---------------------------------------------------------------------------

create or replace function public.can_read_track(p_track_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and exists (
      select 1
      from public.tracks as t
      where t.id = p_track_id
        and (
          t.owner_id = p_user_id
          or (
            not public.is_blocked_between(t.owner_id, p_user_id)
            and (
              exists (
                select 1
                from public.group_song_access as gsa
                where gsa.track_id = t.id
                  and public.is_group_member(gsa.group_id, p_user_id)
              )
              or (
                t.friend_visibility = 'all_friends'
                and public.are_friends(t.owner_id, p_user_id)
              )
              or exists (
                select 1
                from public.friend_song_access as fsa
                where fsa.track_id = t.id
                  and fsa.user_id = p_user_id
                  and public.are_friends(t.owner_id, p_user_id)
              )
            )
          )
        )
    );
$$;

comment on function public.can_read_track(uuid, uuid) is
  'Phase 2: owner, or (unless blocked either way) group-share member, current friend under all_friends, or selected friend under an active friendship. Still ignores is_platform_admin and group roles.';

revoke all on function public.can_read_track(uuid, uuid) from public;
grant execute on function public.can_read_track(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- respond_to_friend_request(): atomic accept/reject/cancel
-- ---------------------------------------------------------------------------

create or replace function public.respond_to_friend_request(
  p_request_id uuid,
  p_action text
)
returns public.friend_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.friend_requests%rowtype;
  v_result public.friend_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_action not in ('accept', 'reject', 'cancel') then
    raise exception 'action must be accept, reject or cancel' using errcode = '22023';
  end if;

  select * into v_req
  from public.friend_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'friend request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'friend request % is no longer pending (status %)', p_request_id, v_req.status
      using errcode = '55000';
  end if;

  if p_action = 'cancel' then
    if v_req.sender_id is distinct from v_uid then
      raise exception 'only the sender may cancel a friend request'
        using errcode = '42501';
    end if;
    update public.friend_requests
    set status = 'cancelled', responded_at = now()
    where id = v_req.id
    returning * into v_result;
    return v_result;
  end if;

  -- accept / reject belong to the recipient.
  if v_req.recipient_id is distinct from v_uid then
    raise exception 'only the recipient may % a friend request', p_action
      using errcode = '42501';
  end if;

  if p_action = 'reject' then
    update public.friend_requests
    set status = 'rejected', responded_at = now()
    where id = v_req.id
    returning * into v_result;
    return v_result;
  end if;

  -- accept
  if public.is_blocked_between(v_req.sender_id, v_req.recipient_id) then
    raise exception 'cannot accept a friend request across a block'
      using errcode = '42501';
  end if;

  insert into public.friendships (user_a_id, user_b_id)
  values (least(v_req.sender_id, v_req.recipient_id), greatest(v_req.sender_id, v_req.recipient_id))
  on conflict (user_a_id, user_b_id) do nothing;

  update public.friend_requests
  set status = 'accepted', responded_at = now()
  where id = v_req.id
  returning * into v_result;

  return v_result;
end;
$$;

comment on function public.respond_to_friend_request(uuid, text) is
  'Recipient accepts (atomically creating the canonical friendship) or rejects; sender cancels. Row-locked and pending-only, so double-responses cannot create duplicate edges.';

revoke all on function public.respond_to_friend_request(uuid, text) from public;
grant execute on function public.respond_to_friend_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Block severance trigger
-- ---------------------------------------------------------------------------

create or replace function public.sever_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friendships
  where user_a_id = least(new.blocker_id, new.blocked_id)
    and user_b_id = greatest(new.blocker_id, new.blocked_id);

  update public.friend_requests
  set status = 'cancelled', responded_at = now()
  where status = 'pending'
    and (
      (sender_id = new.blocker_id and recipient_id = new.blocked_id)
      or (sender_id = new.blocked_id and recipient_id = new.blocker_id)
    );

  delete from public.friend_song_access as fsa
  using public.tracks as t
  where fsa.track_id = t.id
    and (
      (t.owner_id = new.blocker_id and fsa.user_id = new.blocked_id)
      or (t.owner_id = new.blocked_id and fsa.user_id = new.blocker_id)
    );

  return new;
end;
$$;

revoke all on function public.sever_on_block() from public;

create trigger blocks_sever_relationships
after insert on public.blocks
for each row execute function public.sever_on_block();

-- ---------------------------------------------------------------------------
-- Tightened profile visibility + username search
-- ---------------------------------------------------------------------------

drop policy profiles_select_authenticated on public.profiles;

create policy profiles_select_visible
on public.profiles
for select
to authenticated
using (
  id = (select auth.uid())
  or public.are_friends(id, (select auth.uid()))
  or exists (
    select 1
    from public.friend_requests fr
    where fr.status = 'pending'
      and (
        (fr.sender_id = id and fr.recipient_id = (select auth.uid()))
        or (fr.recipient_id = id and fr.sender_id = (select auth.uid()))
      )
  )
  or exists (
    select 1
    from public.group_members mine
    join public.group_members theirs
      on theirs.group_id = mine.group_id
    where mine.user_id = (select auth.uid())
      and theirs.user_id = profiles.id
  )
);

-- Controlled discovery: returns a fixed, minimal column set (never the
-- admin flag or quota data), excludes blocked pairs, requires >= 2 chars.
create or replace function public.search_users_by_username(p_query text)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_path text,
  is_self boolean,
  friendship_state text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select auth.uid()) as uid
  )
  select
    p.id,
    p.username,
    p.display_name,
    p.avatar_path,
    p.id = me.uid,
    case
      when p.id = me.uid then 'self'
      when public.are_friends(p.id, me.uid) then 'friends'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.sender_id = me.uid and fr.recipient_id = p.id
      ) then 'request_sent'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.sender_id = p.id and fr.recipient_id = me.uid
      ) then 'request_received'
      else 'none'
    end
  from public.profiles as p, me
  where me.uid is not null
    and char_length(btrim(p_query)) >= 2
    and position(lower(btrim(p_query)) in p.username) > 0
    and not public.is_blocked_between(p.id, me.uid)
  order by
    case when p.username = lower(btrim(p_query)) then 0 else 1 end,
    p.username
  limit 20;
$$;

comment on function public.search_users_by_username(text) is
  'Substring username search for signed-in users. Minimal columns, blocked pairs excluded, capped at 20 rows.';

revoke all on function public.search_users_by_username(text) from public;
grant execute on function public.search_users_by_username(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Shared With Me listing
-- ---------------------------------------------------------------------------

create or replace function public.list_shared_with_me()
returns table (
  id uuid,
  owner_id uuid,
  owner_username text,
  owner_display_name text,
  title text,
  artist text,
  album text,
  duration_seconds integer,
  mime_type text,
  file_name text,
  file_size_bytes bigint,
  storage_path text,
  year integer,
  genre text,
  accent text,
  accent_alt text,
  via text,
  via_label text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    t.id,
    t.owner_id,
    p.username,
    p.display_name,
    t.title,
    t.artist,
    t.album,
    t.duration_seconds,
    t.mime_type,
    t.file_name,
    t.file_size_bytes,
    t.storage_path,
    t.year,
    t.genre,
    t.accent,
    t.accent_alt,
    case
      when exists (
        select 1 from public.friend_song_access fsa
        where fsa.track_id = t.id and fsa.user_id = (select auth.uid())
      ) then 'selected_friend'
      when t.friend_visibility = 'all_friends' then 'all_friends'
      else 'group'
    end as via,
    (
      select g.name
      from public.group_song_access gsa
      join public.groups g on g.id = gsa.group_id
      where gsa.track_id = t.id
        and public.is_group_member(gsa.group_id, (select auth.uid()))
      order by g.created_at
      limit 1
    ) as via_label,
    t.created_at
  from public.tracks as t
  join public.profiles as p on p.id = t.owner_id
  where t.owner_id <> (select auth.uid())
    and (select auth.uid()) is not null
    and public.can_read_track(t.id, (select auth.uid()))
  order by t.created_at desc;
$$;

comment on function public.list_shared_with_me() is
  'Tracks readable by the caller but owned by someone else, each tagged with the share route (selected_friend / all_friends / group + group name). Visibility is the same can_read_track predicate used by RLS and Storage.';

revoke all on function public.list_shared_with_me() from public;
grant execute on function public.list_shared_with_me() to authenticated;

-- ---------------------------------------------------------------------------
-- Reservation refresh on idempotent re-reserve
-- ---------------------------------------------------------------------------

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
  -- returns the existing hold AND extends its TTL, so a slow upload that
  -- periodically re-reserves cannot lapse mid-flight.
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
    update public.storage_reservations
    set expires_at = now() + make_interval(mins => v_cfg.reservation_ttl_minutes)
    where id = v_existing.id
    returning * into v_result;
    return v_result;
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
  'Atomically holds quota for a future upload. Phase 2: an idempotent re-reserve of the same held track+size also extends the TTL.';

revoke all on function public.reserve_storage(uuid, bigint) from public;
grant execute on function public.reserve_storage(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- avatars bucket (private, images only, 2 MiB)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy avatars_objects_select
on storage.objects
for select
to authenticated
using (bucket_id = 'avatars');

-- Keys: '<owner_id>/avatar[-<n>].(jpg|png|webp)' — one segment after the
-- owner prefix, extension allowlisted; timestamped variants let clients
-- replace an avatar without needing an UPDATE policy.
create policy avatars_objects_insert_own
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'avatars'
  and split_part(name, '/', 1) = (select auth.uid())::text
  and name = split_part(name, '/', 1) || '/' || split_part(name, '/', 2)
  and split_part(name, '/', 2) ~ '^avatar(-[0-9]+)?\.(jpg|png|webp)$'
);

create policy avatars_objects_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'avatars'
  and split_part(name, '/', 1) = (select auth.uid())::text
  and name = split_part(name, '/', 1) || '/' || split_part(name, '/', 2)
  and split_part(name, '/', 2) ~ '^avatar(-[0-9]+)?\.(jpg|png|webp)$'
);

-- Intentionally NO update policy and NO anon policies for avatars.
