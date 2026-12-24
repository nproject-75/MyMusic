-- =====================================================================
-- MyMusic — 0002: optional friend accounts (architecture A foundation)
-- =====================================================================
-- Apply AFTER 0001_init.sql. This migration only ADDS tables, policies,
-- RPCs and a private `avatars` bucket; it does not alter architecture B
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
-- Storage: PRIVATE avatars bucket (the public `music` bucket is
-- untouched). Authenticated users read; writes only under <uid>/.
-- ---------------------------------------------------------------------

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
