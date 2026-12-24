-- =====================================================================
-- MyMusic — STAGING BOOTSTRAP (paste once into Dashboard -> SQL Editor)
-- =====================================================================
-- Applies, IN ORDER: 0001_init.sql, 0001_storage.sql,
-- 0002_friend_accounts.sql, 0002_storage.sql, 0003_friend_social.sql.
-- Fully idempotent: safe to re-run after a partial/failed apply.
--
-- STORAGE NOTE: storage.buckets/storage.objects are owned by
-- supabase_storage_admin, so the two *_storage.sql sections run inside
-- guarded DO blocks (set local role supabase_storage_admin). If your
-- role cannot switch, the block raises a NOTICE with the exact
-- Dashboard -> Storage fallback steps and the rest still applies.
-- Afterwards paste scripts/staging/verify.sql and expect all "ok".
--
-- GENERATED FILE: regenerate by concatenating the five migrations in
-- the order above. Source of truth lives in supabase/migrations/.
-- =====================================================================


-- ===== BEGIN 0001_init.sql =====

-- MyMusic — Phase 2 init (owner-public cloud library)
-- =====================================================================
-- Apply this file, then 0001_storage.sql, in Dashboard -> SQL Editor
-- (or paste scripts/staging/bootstrap.sql once for 0001+0002+0003).
-- Everything is idempotent and safe to re-run after a partial apply.
--
-- Model:
--   * Table public.cloud_tracks holds the owner's public catalogue.
--   * SELECT is allowed for everyone (anon + authenticated).
--   * INSERT/UPDATE/DELETE require the JWT claim
--       app_metadata.role = 'owner'
--     (set it for your user — see docs/SETUP.md).
--   * Storage bucket "music" is PUBLIC-READ with a 50 MiB per-file cap
--     and an audio MIME allowlist. Write/delete are owner-role only.
--   * Object paths must be unguessable UUIDs (optionally
--     "<track-uuid>/<object-uuid>.mp3"). The catalogue is public by
--     design: never store private songs in this bucket/table.
--
-- NOTE: this is the standalone simple model. Do not combine it with the
-- legacy 20261223* private-sharing migrations on the same project; if
-- you previously ran those, the drops below remove their music-bucket
-- policies and flip the bucket to public-read.
-- =====================================================================

-- ---------------------------------------------------------------------
-- cloud_tracks
-- ---------------------------------------------------------------------

create table if not exists public.cloud_tracks (
  id uuid primary key default gen_random_uuid(),
  title text not null
    constraint cloud_tracks_title_len
    check (char_length(btrim(title)) between 1 and 500),
  artist text not null default ''
    constraint cloud_tracks_artist_len
    check (char_length(artist) <= 500),
  album text not null default ''
    constraint cloud_tracks_album_len
    check (char_length(album) <= 500),
  year integer
    constraint cloud_tracks_year_range
    check (year is null or (year >= 1000 and year <= 9999)),
  genre text
    constraint cloud_tracks_genre_len
    check (genre is null or char_length(genre) <= 100),
  -- Duration in seconds.
  duration integer not null default 0
    constraint cloud_tracks_duration_nonneg
    check (duration >= 0),
  fingerprint text
    constraint cloud_tracks_fingerprint_len
    check (fingerprint is null or char_length(fingerprint) between 1 and 255),
  file_size bigint not null
    constraint cloud_tracks_file_size_positive
    check (file_size > 0 and file_size <= 52428800),
  storage_path text not null unique
    constraint cloud_tracks_storage_path_shape
    check (
      storage_path ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?(\.[A-Za-z0-9]+)?$'
    ),
  artwork_path text
    constraint cloud_tracks_artwork_path_len
    check (artwork_path is null or char_length(artwork_path) between 1 and 500),
  created_at timestamptz not null default now()
);

comment on table public.cloud_tracks is
  'Owner-public music catalogue. Readable by anon + authenticated; writable only when app_metadata.role = ''owner'' (see docs/SETUP.md).';

create index if not exists cloud_tracks_created_at_idx
  on public.cloud_tracks (created_at desc);
create index if not exists cloud_tracks_fingerprint_idx
  on public.cloud_tracks (fingerprint);

-- ---------------------------------------------------------------------
-- RLS: public read, owner-role writes
-- ---------------------------------------------------------------------

alter table public.cloud_tracks enable row level security;

grant select on public.cloud_tracks to anon, authenticated;
grant insert, update, delete on public.cloud_tracks to authenticated;

drop policy if exists cloud_tracks_select_all on public.cloud_tracks;
drop policy if exists cloud_tracks_insert_owner on public.cloud_tracks;
drop policy if exists cloud_tracks_update_owner on public.cloud_tracks;
drop policy if exists cloud_tracks_delete_owner on public.cloud_tracks;

create policy cloud_tracks_select_all
on public.cloud_tracks
for select
to anon, authenticated
using (true);

create policy cloud_tracks_insert_owner
on public.cloud_tracks
for insert
to authenticated
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');

create policy cloud_tracks_update_owner
on public.cloud_tracks
for update
to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');

create policy cloud_tracks_delete_owner
on public.cloud_tracks
for delete
to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'owner');

-- ---------------------------------------------------------------------
-- Storage ("music" bucket + policies) lives in 0001_storage.sql —
-- apply it IMMEDIATELY after this file. It is split out because
-- storage.objects is owned by supabase_storage_admin: the SQL Editor's
-- postgres role cannot CREATE POLICY on it (42501), so the storage file
-- runs its DDL inside a guarded DO block (set local role
-- supabase_storage_admin, NOTICE + Storage-UI fallback on failure).
-- scripts/staging/bootstrap.sql applies everything in order at once.
-- ---------------------------------------------------------------------

-- ===== BEGIN 0001_storage.sql =====

-- =====================================================================
-- MyMusic — 0001 storage layer: public `music` bucket + policies
-- =====================================================================
-- Apply IMMEDIATELY AFTER 0001_init.sql (or via
-- scripts/staging/bootstrap.sql, which runs everything in order).
--
-- Why this file is separate: storage.buckets / storage.objects are owned
-- by the `supabase_storage_admin` role. The Dashboard SQL Editor runs as
-- `postgres`, which is not the owner, so a bare CREATE POLICY on
-- storage.objects aborts the whole script with 42501 ("must be owner of
-- table objects"). This file therefore attempts the storage DDL as
-- supabase_storage_admin inside a guarded DO block:
--
--   * if the role switch works, the bucket + policies are applied
--     (identical expressions to the pre-split 0001_init.sql);
--   * if it does not, the block raises a NOTICE with the exact Storage
--     UI fallback steps and the rest of the migration is unaffected.
--
-- Everything here is idempotent (bucket upsert, drop-if-exists before
-- every create), so re-running after a partial apply is safe.
-- =====================================================================

do $mymusic$
begin
  begin
    execute 'set local role supabase_storage_admin';

    execute $ddl$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values (
        'music',
        'music',
        true,
        52428800,
        array[
          'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac',
          'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/opus',
          'audio/flac', 'audio/x-flac', 'audio/webm',
          'audio/aiff', 'audio/x-aiff'
        ]
      )
      on conflict (id) do update
      set
        name = excluded.name,
        public = true,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

      alter table storage.objects enable row level security;

      drop policy if exists music_objects_select on storage.objects;
      drop policy if exists music_objects_insert on storage.objects;
      drop policy if exists music_objects_delete_own on storage.objects;
      drop policy if exists music_public_read on storage.objects;
      drop policy if exists music_owner_insert on storage.objects;
      drop policy if exists music_owner_update on storage.objects;
      drop policy if exists music_owner_delete on storage.objects;

      create policy music_public_read
      on storage.objects
      for select
      to anon, authenticated
      using (bucket_id = 'music');

      create policy music_owner_insert
      on storage.objects
      for insert
      to authenticated
      with check (
        bucket_id = 'music'
        and (auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'
        and name ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?(\.[A-Za-z0-9]+)?$'
      );

      create policy music_owner_update
      on storage.objects
      for update
      to authenticated
      using (
        bucket_id = 'music'
        and (auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'
      )
      with check (
        bucket_id = 'music'
        and (auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'
        and name ~ '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?(\.[A-Za-z0-9]+)?$'
      );

      create policy music_owner_delete
      on storage.objects
      for delete
      to authenticated
      using (
        bucket_id = 'music'
        and (auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'
      );
    $ddl$;

    execute 'reset role';
    raise notice 'MyMusic storage layer applied: public music bucket (50 MiB, audio MIME allowlist) + 4 storage.objects policies.';

  exception
    when insufficient_privilege or undefined_object then
      raise notice '%', $notice$
MyMusic storage setup SKIPPED: this role cannot switch to supabase_storage_admin (owner of storage.buckets/storage.objects), so the music bucket + its 4 policies were NOT applied. The table/RLS layer from 0001_init.sql is unaffected. Finish in Dashboard -> Storage:
 1) New bucket: name "music", Public bucket ON, File size limit 52428800 bytes (50 MiB), Allowed MIME types: audio/mpeg, audio/mp4, audio/x-m4a, audio/aac, audio/wav, audio/x-wav, audio/ogg, audio/opus, audio/flac, audio/x-flac, audio/webm, audio/aiff, audio/x-aiff.
 2) Storage -> Policies -> storage.objects: add policy music_public_read (SELECT, roles anon + authenticated, USING (bucket_id = 'music')); music_owner_insert (INSERT, authenticated, owner-role + UUID path CHECK), music_owner_update (UPDATE, same), music_owner_delete (DELETE, authenticated, owner-role) — copy the exact expressions from supabase/migrations/0001_storage.sql.
Then paste scripts/staging/verify.sql into the SQL Editor and expect every row to say ok.
$notice$;

    when others then
      raise notice 'MyMusic storage setup FAILED (SQLSTATE %: %). Bucket/policies rolled back; tables are unaffected. Re-run 0001_storage.sql, or apply the Dashboard -> Storage steps described in docs/SETUP.md section 2, then run scripts/staging/verify.sql.', sqlstate, sqlerrm;
  end;
end;
$mymusic$;

-- ===== BEGIN 0002_friend_accounts.sql =====

-- =====================================================================
-- MyMusic — 0002: optional friend accounts (architecture A foundation)
-- =====================================================================
-- Apply AFTER 0001_init.sql. This migration only ADDS tables, policies,
-- RPCs and (via 0002_storage.sql) a private `avatars` bucket; it does not alter architecture B
-- (cloud_tracks stays public-read / owner-write, the `music` bucket
-- stays public, anonymous listening keeps working with no account).
--
-- Security invariants:
--   * anon has NO grants and NO policies on any new table, and no
--     EXECUTE on the RPCs — every write path requires auth.uid().
--   * authenticated users only ever touch their own rows (profiles are
--     readable by any signed-in user for friend discovery).
--   * delete_my_account() acts only on auth.uid() and relies on FK
--     cascades from auth.users.
-- =====================================================================

-- ---------------------------------------------------------------------
-- profiles: one row per auth user, auto-created by trigger
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null
    constraint profiles_username_unique unique
    constraint profiles_username_shape
    check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now()
);

comment on table public.profiles is
  'Friend-account profile (architecture A foundation). SELECT for authenticated; INSERT/UPDATE own row only.';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
  v_display  text;
begin
  v_username := lower(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'username'), ''), ''));
  if v_username !~ '^[a-z0-9_]{3,20}$' then
    -- Fallback handle: 'user_' + first 8 hex chars of the uuid (13 chars,
    -- always matches the CHECK, collisions practically impossible).
    v_username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  v_display := nullif(btrim(new.raw_user_meta_data ->> 'display_name'), '');
  if v_display is null then
    v_display := nullif(split_part(coalesce(new.email, ''), '@', 1), '');
  end if;
  begin
    insert into public.profiles (id, username, display_name)
    values (new.id, v_username, v_display)
    on conflict (id) do nothing;
  exception when unique_violation then
    -- Requested username already taken: fall back to the generated handle.
    insert into public.profiles (id, username, display_name)
    values (
      new.id,
      'user_' || substr(replace(new.id::text, '-', ''), 1, 8),
      v_display
    )
    on conflict (id) do nothing;
  end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;

drop policy if exists profiles_select_authenticated on public.profiles;
create policy profiles_select_authenticated
on public.profiles
for select
to authenticated
using (true);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own
on public.profiles
for insert
to authenticated
with check (id = auth.uid());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
on public.profiles
for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid());

-- ---------------------------------------------------------------------
-- user_favorites: per-account likes (tombstoned soft delete)
-- ---------------------------------------------------------------------

create table if not exists public.user_favorites (
  user_id uuid not null references auth.users (id) on delete cascade,
  track_ref text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, track_ref)
);

alter table public.user_favorites enable row level security;

revoke all on table public.user_favorites from anon;
grant select, insert, update, delete on public.user_favorites to authenticated;

drop policy if exists user_favorites_select_own on public.user_favorites;
create policy user_favorites_select_own
on public.user_favorites for select to authenticated
using (user_id = auth.uid());

drop policy if exists user_favorites_insert_own on public.user_favorites;
create policy user_favorites_insert_own
on public.user_favorites for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists user_favorites_update_own on public.user_favorites;
create policy user_favorites_update_own
on public.user_favorites for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists user_favorites_delete_own on public.user_favorites;
create policy user_favorites_delete_own
on public.user_favorites for delete to authenticated
using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- user_playlists: per-account playlists of TrackRefs (tombstoned)
-- ---------------------------------------------------------------------

create table if not exists public.user_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  track_refs text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists user_playlists_user_idx
  on public.user_playlists (user_id, updated_at desc);

alter table public.user_playlists enable row level security;

revoke all on table public.user_playlists from anon;
grant select, insert, update, delete on public.user_playlists to authenticated;

drop policy if exists user_playlists_select_own on public.user_playlists;
create policy user_playlists_select_own
on public.user_playlists for select to authenticated
using (user_id = auth.uid());

drop policy if exists user_playlists_insert_own on public.user_playlists;
create policy user_playlists_insert_own
on public.user_playlists for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists user_playlists_update_own on public.user_playlists;
create policy user_playlists_update_own
on public.user_playlists for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists user_playlists_delete_own on public.user_playlists;
create policy user_playlists_delete_own
on public.user_playlists for delete to authenticated
using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- listening_history: append-only play records (own rows only)
-- ---------------------------------------------------------------------

create table if not exists public.listening_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  track_ref text not null,
  played_at timestamptz not null default now(),
  seconds integer
);

create index if not exists listening_history_user_played_idx
  on public.listening_history (user_id, played_at desc);

alter table public.listening_history enable row level security;

revoke all on table public.listening_history from anon;
grant select, insert on public.listening_history to authenticated;

drop policy if exists listening_history_select_own on public.listening_history;
create policy listening_history_select_own
on public.listening_history for select to authenticated
using (user_id = auth.uid());

drop policy if exists listening_history_insert_own on public.listening_history;
create policy listening_history_insert_own
on public.listening_history for insert to authenticated
with check (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- friendships: canonical pair rows (user_id < friend_id always)
-- ---------------------------------------------------------------------

create table if not exists public.friendships (
  user_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  constraint friendships_canonical_pair check (user_id < friend_id),
  constraint friendships_not_self check (user_id <> friend_id)
);

alter table public.friendships enable row level security;

revoke all on table public.friendships from anon;
grant select, insert, delete on public.friendships to authenticated;

drop policy if exists friendships_select_either on public.friendships;
create policy friendships_select_either
on public.friendships for select to authenticated
using (user_id = auth.uid() or friend_id = auth.uid());

drop policy if exists friendships_insert_either on public.friendships;
create policy friendships_insert_either
on public.friendships for insert to authenticated
with check (user_id = auth.uid() or friend_id = auth.uid());

drop policy if exists friendships_delete_either on public.friendships;
create policy friendships_delete_either
on public.friendships for delete to authenticated
using (user_id = auth.uid() or friend_id = auth.uid());

-- ---------------------------------------------------------------------
-- friend_requests + respond_request RPC (atomic accept/decline)
-- ---------------------------------------------------------------------

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users (id) on delete cascade,
  to_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    constraint friend_requests_status_shape
    check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_not_self check (from_id <> to_id)
);

-- At most one pending request per direction between a pair.
create unique index if not exists friend_requests_one_pending_idx
  on public.friend_requests (from_id, to_id)
  where status = 'pending';

create index if not exists friend_requests_to_idx
  on public.friend_requests (to_id, status);

alter table public.friend_requests enable row level security;

revoke all on table public.friend_requests from anon;
grant select, insert, update on public.friend_requests to authenticated;

drop policy if exists friend_requests_select_either on public.friend_requests;
create policy friend_requests_select_either
on public.friend_requests for select to authenticated
using (from_id = auth.uid() or to_id = auth.uid());

drop policy if exists friend_requests_insert_sender on public.friend_requests;
create policy friend_requests_insert_sender
on public.friend_requests for insert to authenticated
with check (from_id = auth.uid());

drop policy if exists friend_requests_update_recipient on public.friend_requests;
create policy friend_requests_update_recipient
on public.friend_requests for update to authenticated
using (to_id = auth.uid())
with check (to_id = auth.uid());

-- ---------------------------------------------------------------------
-- blocks: blocker severs any friendship with the blocked user
-- ---------------------------------------------------------------------

create table if not exists public.blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

alter table public.blocks enable row level security;

revoke all on table public.blocks from anon;
grant select, insert, delete on public.blocks to authenticated;

drop policy if exists blocks_select_either on public.blocks;
create policy blocks_select_either
on public.blocks for select to authenticated
using (blocker_id = auth.uid() or blocked_id = auth.uid());

drop policy if exists blocks_insert_blocker on public.blocks;
create policy blocks_insert_blocker
on public.blocks for insert to authenticated
with check (blocker_id = auth.uid());

drop policy if exists blocks_delete_blocker on public.blocks;
create policy blocks_delete_blocker
on public.blocks for delete to authenticated
using (blocker_id = auth.uid());

create or replace function public.sever_friendship_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friendships
  where user_id = least(new.blocker_id, new.blocked_id)
    and friend_id = greatest(new.blocker_id, new.blocked_id);
  return new;
end;
$$;

drop trigger if exists blocks_sever_friendship on public.blocks;
create trigger blocks_sever_friendship
  after insert on public.blocks
  for each row execute function public.sever_friendship_on_block();

-- Atomic respond: the recipient accepts or declines a pending request.
-- On accept, insert the canonical friendship pair. If a block exists in
-- either direction, the friendship is severed, the request is declined,
-- and the outcome 'blocked' is returned. Returns 'accepted' |
-- 'declined' | 'blocked'.
create or replace function public.respond_request(p_request_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.friend_requests%rowtype;
  v_lo  uuid;
  v_hi  uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_req
  from public.friend_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'friend request not found' using errcode = 'P0002';
  end if;

  if v_req.to_id <> v_uid then
    raise exception 'only the recipient can respond to this request' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'friend request already handled' using errcode = '22023';
  end if;

  v_lo := least(v_req.from_id, v_req.to_id);
  v_hi := greatest(v_req.from_id, v_req.to_id);

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = v_req.from_id and b.blocked_id = v_req.to_id)
       or (b.blocker_id = v_req.to_id and b.blocked_id = v_req.from_id)
  ) then
    delete from public.friendships where user_id = v_lo and friend_id = v_hi;
    update public.friend_requests
      set status = 'declined', responded_at = now()
      where id = p_request_id;
    return 'blocked';
  end if;

  if p_accept then
    insert into public.friendships (user_id, friend_id)
    values (v_lo, v_hi)
    on conflict do nothing;
    update public.friend_requests
      set status = 'accepted', responded_at = now()
      where id = p_request_id;
    return 'accepted';
  end if;

  delete from public.friendships where user_id = v_lo and friend_id = v_hi;
  update public.friend_requests
    set status = 'declined', responded_at = now()
    where id = p_request_id;
  return 'declined';
end;
$$;

revoke all on function public.respond_request(uuid, boolean) from public;
revoke all on function public.respond_request(uuid, boolean) from anon;
grant execute on function public.respond_request(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- delete_my_account: delete the caller's auth.users row (cascades)
-- ---------------------------------------------------------------------
-- Everything in this migration references auth.users ON DELETE CASCADE,
-- so deleting the auth row removes the profile, favorites, playlists,
-- history, friendships, requests and blocks. Avatar objects under
-- <uid>/ in storage are NOT cascaded (storage.objects has no FK to
-- auth.users); sweep them client-side or accept the orphans.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------
-- Storage (PRIVATE avatars bucket + policies) lives in
-- 0002_storage.sql — apply it IMMEDIATELY after this file. Same split
-- rationale as 0001_storage.sql: storage.* DDL runs as
-- supabase_storage_admin inside a guarded DO block so the Dashboard SQL
-- Editor (postgres) cannot abort the migration with 42501.
-- ---------------------------------------------------------------------

-- ===== BEGIN 0002_storage.sql =====

-- =====================================================================
-- MyMusic — 0002 storage layer: PRIVATE `avatars` bucket + policies
-- =====================================================================
-- Apply IMMEDIATELY AFTER 0002_friend_accounts.sql (or via
-- scripts/staging/bootstrap.sql, which runs everything in order).
--
-- Same split rationale as 0001_storage.sql: storage.buckets /
-- storage.objects are owned by `supabase_storage_admin`, so DDL here
-- runs inside a guarded DO block that attempts
-- `set local role supabase_storage_admin` and, on insufficient
-- privilege, raises a NOTICE with the exact Storage UI fallback steps
-- instead of aborting the migration. The public `music` bucket from
-- 0001_storage.sql is untouched. Idempotent: safe to re-run.
-- =====================================================================

do $mymusic$
begin
  begin
    execute 'set local role supabase_storage_admin';

    execute $ddl$
      insert into storage.buckets (id, name, public)
      values ('avatars', 'avatars', false)
      on conflict (id) do update
      set name = excluded.name, public = false;

      drop policy if exists avatars_select_authenticated on storage.objects;
      create policy avatars_select_authenticated
      on storage.objects
      for select
      to authenticated
      using (bucket_id = 'avatars');

      drop policy if exists avatars_insert_own_prefix on storage.objects;
      create policy avatars_insert_own_prefix
      on storage.objects
      for insert
      to authenticated
      with check (
        bucket_id = 'avatars'
        and starts_with(name, auth.uid()::text || '/')
      );

      drop policy if exists avatars_update_own_prefix on storage.objects;
      create policy avatars_update_own_prefix
      on storage.objects
      for update
      to authenticated
      using (
        bucket_id = 'avatars'
        and starts_with(name, auth.uid()::text || '/')
      )
      with check (
        bucket_id = 'avatars'
        and starts_with(name, auth.uid()::text || '/')
      );

      drop policy if exists avatars_delete_own_prefix on storage.objects;
      create policy avatars_delete_own_prefix
      on storage.objects
      for delete
      to authenticated
      using (
        bucket_id = 'avatars'
        and starts_with(name, auth.uid()::text || '/')
      );
    $ddl$;

    execute 'reset role';
    raise notice 'MyMusic storage layer applied: private avatars bucket + 4 storage.objects policies.';

  exception
    when insufficient_privilege or undefined_object then
      raise notice '%', $notice$
MyMusic avatars storage SKIPPED: this role cannot switch to supabase_storage_admin (owner of storage.buckets/storage.objects), so the avatars bucket + its 4 policies were NOT applied. All 0002 tables/RPCs are unaffected. Finish in Dashboard -> Storage:
 1) New bucket: name "avatars", Public bucket OFF (no file size limit, no MIME restriction needed).
 2) Storage -> Policies -> storage.objects: add policy avatars_select_authenticated (SELECT, authenticated, USING (bucket_id = 'avatars')); avatars_insert_own_prefix (INSERT), avatars_update_own_prefix (UPDATE), avatars_delete_own_prefix (DELETE) — authenticated, WITH CHECK/USING bucket_id = 'avatars' AND starts_with(name, auth.uid()::text || '/') — copy the exact expressions from supabase/migrations/0002_storage.sql.
Then paste scripts/staging/verify.sql into the SQL Editor and expect every row to say ok.
$notice$;

    when others then
      raise notice 'MyMusic avatars storage FAILED (SQLSTATE %: %). Bucket/policies rolled back; tables are unaffected. Re-run 0002_storage.sql, or apply the Dashboard -> Storage steps described in docs/SETUP.md section 2, then run scripts/staging/verify.sql.', sqlstate, sqlerrm;
  end;
end;
$mymusic$;

-- ===== BEGIN 0003_friend_social.sql =====

-- =====================================================================
-- MyMusic — 0003: friends as a SOCIAL layer (search / cancel / counts)
-- =====================================================================
-- Apply AFTER 0002_friend_accounts.sql. Purely additive: three new RPCs
-- over the 0002 tables. NO private sharing is introduced — the public
-- cloud library (0001) stays public to everyone, there are no groups
-- and no share grants. Friendships here are social only.
--
--   * search_users_by_username(p_query) — ported from architecture A
--     (min 2 chars, capped, signed-in only) adapted to 0002 columns;
--     returns each match plus the caller's friendship state toward them.
--   * cancel_friend_request(p_request_id) — the SENDER can cancel their
--     own pending request (the 0002 recipient-only update policy made
--     this impossible before).
--   * friend_play_count(p_user_id) — total listening-history count,
--     disclosed ONLY to friends (or self); the raw history rows stay
--     private under 0002 RLS.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Username search for signed-in users
-- ---------------------------------------------------------------------

create or replace function public.search_users_by_username(p_query text)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  is_self boolean,
  friendship_state text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select auth.uid() as uid
  )
  select
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.id = me.uid,
    case
      when p.id = me.uid then 'self'
      when exists (
        select 1 from public.blocks b
        where (b.blocker_id = me.uid and b.blocked_id = p.id)
           or (b.blocker_id = p.id and b.blocked_id = me.uid)
      ) then 'blocked'
      when exists (
        select 1 from public.friendships f
        where f.user_id = least(me.uid, p.id)
          and f.friend_id = greatest(me.uid, p.id)
      ) then 'friends'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.from_id = me.uid and fr.to_id = p.id
      ) then 'request_sent'
      when exists (
        select 1 from public.friend_requests fr
        where fr.status = 'pending'
          and fr.from_id = p.id and fr.to_id = me.uid
      ) then 'request_received'
      else 'none'
    end
  from public.profiles as p, me
  where me.uid is not null
    and char_length(btrim(coalesce(p_query, ''))) >= 2
    and p.username ilike '%' || btrim(p_query) || '%'
  order by p.username
  limit 20;
$$;

comment on function public.search_users_by_username(text) is
  'Substring username search for signed-in users (min 2 chars, capped at 20). Returns minimal profile columns plus is_self and friendship_state (self|blocked|friends|request_sent|request_received|none).';

revoke all on function public.search_users_by_username(text) from public;
revoke all on function public.search_users_by_username(text) from anon;
grant execute on function public.search_users_by_username(text) to authenticated;

-- ---------------------------------------------------------------------
-- Cancel a sent friend request (sender only, pending only)
-- ---------------------------------------------------------------------

create or replace function public.cancel_friend_request(p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.friend_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_req
  from public.friend_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'friend request not found' using errcode = 'P0002';
  end if;

  if v_req.from_id <> v_uid then
    raise exception 'only the sender can cancel this request' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'friend request already handled' using errcode = '22023';
  end if;

  update public.friend_requests
    set status = 'declined', responded_at = now()
    where id = p_request_id;
  return 'cancelled';
end;
$$;

comment on function public.cancel_friend_request(uuid) is
  'Sender-only cancellation of a pending friend request (marks it declined). Recipients use respond_request instead.';

revoke all on function public.cancel_friend_request(uuid) from public;
revoke all on function public.cancel_friend_request(uuid) from anon;
grant execute on function public.cancel_friend_request(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Total play count for a friend profile (count only, never the rows)
-- ---------------------------------------------------------------------

create or replace function public.friend_play_count(p_user_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22023';
  end if;
  if p_user_id <> v_uid and not exists (
    select 1 from public.friendships f
    where f.user_id = least(v_uid, p_user_id)
      and f.friend_id = greatest(v_uid, p_user_id)
  ) then
    raise exception 'play counts are visible to friends only' using errcode = '42501';
  end if;
  return (select count(*) from public.listening_history h where h.user_id = p_user_id);
end;
$$;

comment on function public.friend_play_count(uuid) is
  'Total listening-history count for a friend (or self). Raises 42501 for non-friends; individual history rows remain private.';

revoke all on function public.friend_play_count(uuid) from public;
revoke all on function public.friend_play_count(uuid) from anon;
grant execute on function public.friend_play_count(uuid) to authenticated;
