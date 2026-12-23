-- MyMusic V2, Phase 1 — Migration 05: private music bucket + Storage RLS
--
-- One bucket, `music`, always private (public = false), capped at the FREE
-- plan's 50 MiB per-object limit. Audio MIME types only. There must never
-- be a public music bucket: playback in later phases uses short-lived
-- signed URLs minted after the same can_read_track() check used here.
--
-- Object keys are exactly '<owner_id>/<track_id>' (see public.tracks).
-- Storage policies therefore never trust a client-supplied owner claim:
-- they parse the key, require the parsed owner to be auth.uid(), and (for
-- reads by non-owners and for writes) cross-check public.tracks /
-- public.storage_reservations.

-- ---------------------------------------------------------------------------
-- Key parsing helpers (strict UUID shape, else NULL => policy denies)
-- ---------------------------------------------------------------------------

create or replace function public.parse_storage_owner(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then split_part(p_name, '/', 1)::uuid
    else null
  end;
$$;

create or replace function public.parse_storage_track_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then split_part(p_name, '/', 2)::uuid
    else null
  end;
$$;

comment on function public.parse_storage_owner(text) is
  'Owner UUID parsed from a strict <owner>/<track> object key, or NULL for any other shape. Used by storage.objects policies.';

revoke all on function public.parse_storage_owner(text) from public;
revoke all on function public.parse_storage_track_id(text) from public;
grant execute on function public.parse_storage_owner(text) to authenticated;
grant execute on function public.parse_storage_track_id(text) to authenticated;

-- ---------------------------------------------------------------------------
-- The bucket: private, 50 MiB FREE-plan cap, audio MIME allowlist.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'music',
  'music',
  false,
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
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

comment on table storage.buckets is
  'Managed by migration 20261223120005: bucket ''music'' must stay private with a 50 MiB file_size_limit on the FREE plan.';

-- ---------------------------------------------------------------------------
-- storage.objects policies for the music bucket.
-- (No policies are created for anon; no UPDATE policy exists, so objects
-- are immutable in Phase 1 — replace = delete + upload a new track id.)
-- ---------------------------------------------------------------------------

-- SELECT: the object's owner (parsed key == uid), or any user who can
-- read the track that owns this exact object (shared via a group).
create policy music_objects_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'music'
  and (
    public.parse_storage_owner(name) = (select auth.uid())
    or exists (
      select 1
      from public.tracks as t
      where t.id = public.parse_storage_track_id(storage.objects.name)
        and t.storage_path = storage.objects.name
        and public.can_read_track(t.id, (select auth.uid()))
    )
  )
);

-- INSERT: only into your own prefix, only with a held reservation whose
-- size matches the uploaded object's reported size. This closes the
-- "upload first, bypass quota" path: no reservation, no object.
create policy music_objects_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'music'
  and public.parse_storage_owner(name) = (select auth.uid())
  and exists (
    select 1
    from public.storage_reservations as r
    where r.track_id = public.parse_storage_track_id(storage.objects.name)
      and r.user_id = (select auth.uid())
      and r.status = 'held'
      and r.expires_at > now()
      and r.size_bytes = coalesce((metadata ->> 'size')::bigint, -1)
  )
);

-- DELETE: only your own prefix (orphan cleanup after a track delete, or
-- abandoning an upload). Nobody else can delete your objects.
create policy music_objects_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'music'
  and public.parse_storage_owner(name) = (select auth.uid())
);

-- Intentionally NO update policy and NO anon policies on storage.objects.
