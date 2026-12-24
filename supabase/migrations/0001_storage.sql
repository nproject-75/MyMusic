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
