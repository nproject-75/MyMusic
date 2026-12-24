-- MyMusic — Phase 2 init (owner-public cloud library)
-- =====================================================================
-- Paste this ENTIRE file into Dashboard -> SQL Editor -> New query -> Run
-- on a FRESH Supabase project. It is written to be safely re-runnable.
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
-- Storage bucket "music": public read, 50 MiB cap, audio MIME types
-- ---------------------------------------------------------------------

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

-- ---------------------------------------------------------------------
-- Storage policies: read for all, write/delete/update owner-role only.
-- (If the legacy private-sharing migrations ran on this project, remove
-- their authenticated-only music policies first.)
-- ---------------------------------------------------------------------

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
