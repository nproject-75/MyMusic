-- MyMusic V2 — staging verification queries (read-only).
-- Run in the STAGING project's SQL Editor (never production for checks like
-- these if you prefer, they are SELECT-only and safe anywhere).
-- Expected results are noted above each query.

-- §1 Buckets: expect 2 rows — music (public=f, 52428800),
--    avatars (public=f, 2097152).
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('music', 'avatars')
order by id;

-- §2a Policy count: expect 45 in public+storage
--    (46 created, 1 dropped by migration 06: profiles_select_authenticated).
select count(*) as active_policies
from pg_policies
where schemaname in ('public', 'storage');

-- §2b RLS enabled everywhere: expect every row relrowsecurity = true,
--    14 public tables (+ storage.objects managed by Supabase).
select relname, relrowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by relname;

-- §3 app_config (FREE staging values): expect
--    personal_quota_bytes=209715200, max_file_bytes=52428800,
--    provider_storage_limit_bytes=1073741824,
--    provider_max_file_bytes=52428800.
select personal_quota_bytes, shared_quota_bytes, max_file_bytes,
       provider_storage_limit_bytes, provider_max_file_bytes,
       provider_headroom_bytes, provider_used_bytes, provider_reserved_bytes,
       reservation_ttl_minutes
from public.app_config;

-- §4a S6: expect false (authenticated must NOT execute the sweep directly).
select has_function_privilege(
         'authenticated',
         'public.expire_stale_reservations()',
         'EXECUTE') as authenticated_can_expire_directly;

-- §4b Account deletion RPC: expect true.
select has_function_privilege(
         'authenticated',
         'public.delete_my_account()',
         'EXECUTE') as authenticated_can_delete_account;

-- §4c Core quota RPCs: expect true for both.
select has_function_privilege('authenticated', 'public.reserve_storage(uuid,bigint)', 'EXECUTE') as can_reserve,
       has_function_privilege('authenticated', 'public.release_reservation(uuid)', 'EXECUTE') as can_release;
