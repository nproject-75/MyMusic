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
