-- =====================================================================
-- MyMusic — staging verification (READ-ONLY)
-- =====================================================================
-- Paste into Dashboard -> SQL Editor (or run via the Management API)
-- AFTER applying scripts/staging/bootstrap.sql. Every row must say
-- status = 'ok'. Run it after any re-apply or manual Storage-UI fix.
-- Contains no secrets and changes nothing.
-- =====================================================================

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
select 'music storage.objects policies = 4',
       case when n = 4 then 'ok' else 'FAIL' end,
       'count=' || n || ' (music_public_read, music_owner_insert, music_owner_update, music_owner_delete)'
from (select count(*) n from pg_policies
      where schemaname = 'storage' and tablename = 'objects'
        and policyname in ('music_public_read','music_owner_insert','music_owner_update','music_owner_delete')) s
union all
select 'avatars storage.objects policies = 4',
       case when n = 4 then 'ok' else 'FAIL' end,
       'count=' || n || ' (avatars_select/insert/update/delete)'
from (select count(*) n from pg_policies
      where schemaname = 'storage' and tablename = 'objects'
        and policyname like 'avatars_%') s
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
