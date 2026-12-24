-- =====================================================================
-- MyMusic — staging verification (READ-ONLY)
-- =====================================================================
-- Paste into Dashboard -> SQL Editor (or run via the Management API)
-- AFTER applying scripts/staging/bootstrap.sql. Every row must say
-- status = 'ok'. Run it after any re-apply or manual Storage-UI fix.
-- Storage policies are matched SEMANTICALLY (name prefix + command +
-- roles + whitespace/cast-normalized USING/WITH CHECK), because the
-- Storage UI appends a unique suffix to policy names it creates.
-- The two READ policies must additionally be unrestricted beyond the
-- bucket condition (public bucket read; any-authenticated avatar read).
-- Contains no secrets and changes nothing.
-- =====================================================================

with sp as (
  -- storage.objects policies with normalized expressions: lowercased,
  -- whitespace and ::text casts stripped, so substring checks are
  -- insensitive to how PostgreSQL deparses the policy definitions.
  select policyname,
         cmd,
         ('anon'::text = any (roles::text[])) as has_anon,
         ('authenticated'::text = any (roles::text[])) as has_auth,
         replace(regexp_replace(lower(coalesce(qual, '')), '\s+', '', 'g'), '::text', '') as nqual,
         replace(regexp_replace(lower(coalesce(with_check, '')), '\s+', '', 'g'), '::text', '') as ncheck
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
)
select 'cloud_tracks table exists' as check_name,
       case when to_regclass('public.cloud_tracks') is not null then 'ok' else 'FAIL' end as status,
       coalesce(to_regclass('public.cloud_tracks')::text, 'missing') as detail
union all
select 'cloud_tracks RLS enabled',
       case when relrowsecurity then 'ok' else 'FAIL' end,
       'relrowsecurity=' || relrowsecurity
from pg_class where oid = to_regclass('public.cloud_tracks')
union all
select 'cloud_tracks policies = 4',
       case when n = 4 then 'ok' else 'FAIL' end,
       'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'cloud_tracks') s
union all
select '0002 tables exist (7/7)',
       case when n = 7 then 'ok' else 'FAIL' end,
       'count=' || n || ' of profiles, user_favorites, user_playlists, listening_history, friendships, friend_requests, blocks'
from (select count(*) n from information_schema.tables
      where table_schema = 'public'
        and table_name in ('profiles','user_favorites','user_playlists',
                           'listening_history','friendships','friend_requests','blocks')) s
union all
select 'RLS enabled on all 8 public tables',
       case when n = 8 then 'ok' else 'FAIL' end,
       'rls_on=' || n || ' of 8'
from (select count(*) n from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
      where ns.nspname = 'public' and c.relrowsecurity
        and c.relname in ('cloud_tracks','profiles','user_favorites','user_playlists',
                          'listening_history','friendships','friend_requests','blocks')) s
union all
select 'profiles policies = 3',
       case when n = 3 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'profiles') s
union all
select 'user_favorites policies = 4',
       case when n = 4 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'user_favorites') s
union all
select 'user_playlists policies = 4',
       case when n = 4 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'user_playlists') s
union all
select 'listening_history policies = 2',
       case when n = 2 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'listening_history') s
union all
select 'friendships policies = 3',
       case when n = 3 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'friendships') s
union all
select 'friend_requests policies = 3',
       case when n = 3 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'friend_requests') s
union all
select 'blocks policies = 3',
       case when n = 3 then 'ok' else 'FAIL' end, 'count=' || n
from (select count(*) n from pg_policies
      where schemaname = 'public' and tablename = 'blocks') s
union all
select 'music bucket public + 50 MiB limit',
       case when b.public and b.file_size_limit = 52428800 then 'ok' else 'FAIL' end,
       'public=' || coalesce(b.public::text, 'missing bucket')
         || ', file_size_limit=' || coalesce(b.file_size_limit::text, 'null')
from (select public, file_size_limit from storage.buckets where id = 'music') b
union all
select 'avatars bucket private',
       case when b.public = false then 'ok' else 'FAIL' end,
       'public=' || coalesce(b.public::text, 'missing bucket')
from (select public from storage.buckets where id = 'avatars') b
union all
select 'music read: SELECT anon+authenticated, bucket=music',
       case when exists (select 1 from sp where starts_with(policyname, 'music_public_read') and cmd = 'SELECT' and has_anon and has_auth and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) = 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'music_public_read') and cmd = 'SELECT' and has_anon and has_auth and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) = 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'music insert: INSERT authenticated owner-role + UUID path',
       case when exists (select 1 from sp where starts_with(policyname, 'music_owner_insert') and cmd = 'INSERT' and has_auth and not has_anon and position('bucket_id=''music''' in ncheck) > 0 and position('->>''role'')=''owner''' in ncheck) > 0 and position('[0-9a-fa-f]{8}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{12}' in ncheck) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'music_owner_insert') and cmd = 'INSERT' and has_auth and not has_anon and position('bucket_id=''music''' in ncheck) > 0 and position('->>''role'')=''owner''' in ncheck) > 0 and position('[0-9a-fa-f]{8}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{12}' in ncheck) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'music update: UPDATE authenticated owner-role + UUID path',
       case when exists (select 1 from sp where starts_with(policyname, 'music_owner_update') and cmd = 'UPDATE' and has_auth and not has_anon and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) > 0 and position('bucket_id=''music''' in ncheck) > 0 and position('->>''role'')=''owner''' in ncheck) > 0 and position('[0-9a-fa-f]{8}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{12}' in ncheck) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'music_owner_update') and cmd = 'UPDATE' and has_auth and not has_anon and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) > 0 and position('bucket_id=''music''' in ncheck) > 0 and position('->>''role'')=''owner''' in ncheck) > 0 and position('[0-9a-fa-f]{8}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{4}-[0-9a-fa-f]{12}' in ncheck) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'music delete: DELETE authenticated owner-role',
       case when exists (select 1 from sp where starts_with(policyname, 'music_owner_delete') and cmd = 'DELETE' and has_auth and not has_anon and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'music_owner_delete') and cmd = 'DELETE' and has_auth and not has_anon and position('bucket_id=''music''' in nqual) > 0 and position('->>''role'')=''owner''' in nqual) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'avatars read: SELECT authenticated, bucket=avatars',
       case when exists (select 1 from sp where starts_with(policyname, 'avatars_select') and cmd = 'SELECT' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('auth.uid()' in nqual) = 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'avatars_select') and cmd = 'SELECT' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('auth.uid()' in nqual) = 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'avatars insert: INSERT authenticated own-<uid>/ prefix',
       case when exists (select 1 from sp where starts_with(policyname, 'avatars_insert') and cmd = 'INSERT' and has_auth and not has_anon and position('bucket_id=''avatars''' in ncheck) > 0 and position('starts_with(name,' in ncheck) > 0 and position('auth.uid()' in ncheck) > 0 and position('||''/''' in ncheck) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'avatars_insert') and cmd = 'INSERT' and has_auth and not has_anon and position('bucket_id=''avatars''' in ncheck) > 0 and position('starts_with(name,' in ncheck) > 0 and position('auth.uid()' in ncheck) > 0 and position('||''/''' in ncheck) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'avatars update: UPDATE authenticated own-<uid>/ prefix',
       case when exists (select 1 from sp where starts_with(policyname, 'avatars_update') and cmd = 'UPDATE' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('starts_with(name,' in nqual) > 0 and position('auth.uid()' in nqual) > 0 and position('||''/''' in nqual) > 0 and position('bucket_id=''avatars''' in ncheck) > 0 and position('starts_with(name,' in ncheck) > 0 and position('auth.uid()' in ncheck) > 0 and position('||''/''' in ncheck) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'avatars_update') and cmd = 'UPDATE' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('starts_with(name,' in nqual) > 0 and position('auth.uid()' in nqual) > 0 and position('||''/''' in nqual) > 0 and position('bucket_id=''avatars''' in ncheck) > 0 and position('starts_with(name,' in ncheck) > 0 and position('auth.uid()' in ncheck) > 0 and position('||''/''' in ncheck) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'avatars delete: DELETE authenticated own-<uid>/ prefix',
       case when exists (select 1 from sp where starts_with(policyname, 'avatars_delete') and cmd = 'DELETE' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('starts_with(name,' in nqual) > 0 and position('auth.uid()' in nqual) > 0 and position('||''/''' in nqual) > 0) then 'ok' else 'FAIL' end,
       coalesce((select string_agg(policyname, ', ') from sp where starts_with(policyname, 'avatars_delete') and cmd = 'DELETE' and has_auth and not has_anon and position('bucket_id=''avatars''' in nqual) > 0 and position('starts_with(name,' in nqual) > 0 and position('auth.uid()' in nqual) > 0 and position('||''/''' in nqual) > 0), 'no policy matched')
from (select 1 as one) dummy
union all
select 'anon denied on all 0002 tables',
       case when exists (
         select 1 from unnest(array['public.profiles','public.user_favorites','public.user_playlists',
                                    'public.listening_history','public.friendships',
                                    'public.friend_requests','public.blocks']) t
         where has_table_privilege('anon', t, 'SELECT')
            or has_table_privilege('anon', t, 'INSERT')
            or has_table_privilege('anon', t, 'UPDATE')
            or has_table_privilege('anon', t, 'DELETE')
       ) then 'FAIL' else 'ok' end,
       'has_table_privilege(anon) must be false everywhere'
union all
select 'anon EXECUTE denied on all 5 RPCs',
       case when exists (
         select 1 from unnest(array['public.respond_request(uuid,boolean)',
                                    'public.delete_my_account()',
                                    'public.search_users_by_username(text)',
                                    'public.cancel_friend_request(uuid)',
                                    'public.friend_play_count(uuid)']) f
         where has_function_privilege('anon', f, 'EXECUTE')
       ) then 'FAIL' else 'ok' end,
       'has_function_privilege(anon) must be false everywhere'
union all
select 'authenticated EXECUTE granted on all 5 RPCs',
       case when exists (
         select 1 from unnest(array['public.respond_request(uuid,boolean)',
                                    'public.delete_my_account()',
                                    'public.search_users_by_username(text)',
                                    'public.cancel_friend_request(uuid)',
                                    'public.friend_play_count(uuid)']) f
         where not has_function_privilege('authenticated', f, 'EXECUTE')
       ) then 'FAIL' else 'ok' end,
       'has_function_privilege(authenticated) must be true everywhere'
order by check_name;
