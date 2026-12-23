-- MyMusic V2, Phase 1 — Migration 02: tracks, audio ownership, no-copy sharing
--
-- A track row is the ownership record for exactly one private Storage
-- object. The object key is deterministic:
--
--     storage_path = '<owner_id>/<track_id>'        (both are UUIDs)
--
-- Sharing never copies audio: `group_song_access` is a permission row
-- pointing at the owner's single track/object. Revoking a share deletes
-- that row; the object and every other share are untouched.

-- ---------------------------------------------------------------------------
-- tracks
-- ---------------------------------------------------------------------------

create table public.tracks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null
    constraint tracks_title_len
    check (char_length(btrim(title)) between 1 and 500),
  artist text not null default ''
    constraint tracks_artist_len
    check (char_length(artist) <= 500),
  album text not null default ''
    constraint tracks_album_len
    check (char_length(album) <= 500),
  album_artist text not null default ''
    constraint tracks_album_artist_len
    check (char_length(album_artist) <= 500),
  duration_seconds integer not null default 0
    constraint tracks_duration_nonneg
    check (duration_seconds >= 0),
  mime_type text not null
    constraint tracks_mime_allowlist
    check (mime_type in (
      'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac',
      'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/opus',
      'audio/flac', 'audio/x-flac', 'audio/webm',
      'audio/aiff', 'audio/x-aiff'
    )),
  file_name text not null
    constraint tracks_file_name_len
    check (char_length(btrim(file_name)) between 1 and 255),
  file_size_bytes bigint not null
    constraint tracks_file_size_positive
    check (file_size_bytes > 0),
  -- Content fingerprint (V1 imports use one too), for duplicate detection.
  fingerprint text
    constraint tracks_fingerprint_len
    check (fingerprint is null or char_length(fingerprint) between 1 and 255),
  storage_path text not null unique
    constraint tracks_storage_path_shape
    check (storage_path = owner_id::text || '/' || id::text),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One owned copy of a given fingerprint per user (NULLs never conflict).
  constraint tracks_owner_fingerprint_unique unique (owner_id, fingerprint)
);

comment on table public.tracks is
  'Ownership + metadata for one private Storage object at storage_path = owner_id/track_id. Quota counters are updated by triggers in migration 04; file_size_bytes is immutable once recorded.';

comment on column public.tracks.storage_path is
  'Deterministic private-bucket key: <owner_id>/<track_id>. Enforced by CHECK constraint; Storage policies parse the same shape.';

create index tracks_owner_id_idx on public.tracks (owner_id);
create index tracks_owner_created_idx on public.tracks (owner_id, created_at desc);

alter table public.tracks enable row level security;

revoke all on table public.tracks from public, anon;
grant select, insert, update, delete on table public.tracks to authenticated;

create trigger tracks_set_updated_at
before update on public.tracks
for each row execute function public.set_updated_at();

-- Immutable identity/economics columns: metadata (title, tags, lyrics in
-- later phases) may change; ownership, object key and recorded size may
-- not, because quotas and Storage policies depend on them.
create or replace function public.guard_track_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.owner_id is distinct from old.owner_id
     or new.storage_path is distinct from old.storage_path
     or new.file_size_bytes is distinct from old.file_size_bytes then
    raise exception 'tracks id, owner_id, storage_path and file_size_bytes are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_track_update() from public;

create trigger tracks_guard_update
before update on public.tracks
for each row execute function public.guard_track_update();

-- ---------------------------------------------------------------------------
-- group_song_access (no-copy sharing)
-- ---------------------------------------------------------------------------

create table public.group_song_access (
  track_id uuid not null references public.tracks (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  shared_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (track_id, group_id)
);

comment on table public.group_song_access is
  'Permission to read one existing track for members of one group. Sharing inserts a row here only; audio is never copied and no second Storage object is created.';

create index group_song_access_group_id_idx on public.group_song_access (group_id);

alter table public.group_song_access enable row level security;

revoke all on table public.group_song_access from public, anon;
grant select, insert, delete on table public.group_song_access to authenticated;

-- Only the track owner may share, and only into a group they belong to.
-- (The same invariants are re-checked by trigger, so a future policy edit
-- cannot silently widen sharing.)
create or replace function public.guard_group_song_access_insert()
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
    raise exception 'group_song_access.track_id does not reference a track'
      using errcode = '23503';
  end if;

  if new.shared_by is distinct from v_track_owner then
    raise exception 'only the track owner may share a track'
      using errcode = '42501';
  end if;

  if not public.is_group_member(new.group_id, new.shared_by) then
    raise exception 'the track owner is not a member of the target group'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_group_song_access_insert() from public;

create trigger group_song_access_guard_insert
before insert on public.group_song_access
for each row execute function public.guard_group_song_access_insert();

-- ---------------------------------------------------------------------------
-- can_read_track helper (defined after both tables exist)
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
          or exists (
            select 1
            from public.group_song_access as gsa
            where gsa.track_id = t.id
              and public.is_group_member(gsa.group_id, p_user_id)
          )
        )
    );
$$;

comment on function public.can_read_track(uuid, uuid) is
  'True when the user owns the track or belongs to a group it is shared with. Deliberately ignores is_platform_admin and group roles.';

revoke all on function public.can_read_track(uuid, uuid) from public;
grant execute on function public.can_read_track(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Track policies. SELECT: the owner, or a member of any group this track
-- is shared with. NOTE: no exception for platform admins or group admins
-- (Phase 1 requirement 13). INSERT additionally requires a reserved
-- upload slot, enforced atomically by the BEFORE INSERT trigger added in
-- migration 04 (reserve_storage -> upload object -> insert track row).
-- ---------------------------------------------------------------------------

create policy tracks_select_visible
on public.tracks
for select
to authenticated
using (public.can_read_track(id, (select auth.uid())));

create policy tracks_insert_own
on public.tracks
for insert
to authenticated
with check (owner_id = (select auth.uid()));

create policy tracks_update_own
on public.tracks
for update
to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy tracks_delete_own
on public.tracks
for delete
to authenticated
using (owner_id = (select auth.uid()));

-- Share policies. Revocation is a DELETE of the permission row and takes
-- effect immediately for every subsequent read (track row and Storage).
create policy group_song_access_select
on public.group_song_access
for select
to authenticated
using (
  exists (
    select 1 from public.tracks t
    where t.id = track_id and t.owner_id = (select auth.uid())
  )
  or public.is_group_member(group_id, (select auth.uid()))
);

create policy group_song_access_insert_owner
on public.group_song_access
for insert
to authenticated
with check (
  shared_by = (select auth.uid())
  and exists (
    select 1 from public.tracks t
    where t.id = track_id and t.owner_id = (select auth.uid())
  )
  and public.is_group_member(group_id, (select auth.uid()))
);

create policy group_song_access_delete_owner
on public.group_song_access
for delete
to authenticated
using (shared_by = (select auth.uid()));

-- No UPDATE policy: shares are created or revoked, never edited in place.
