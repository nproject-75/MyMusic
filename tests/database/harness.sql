-- Test harness ONLY (never deployed): stubs for the Supabase-managed
-- schemas/roles that the Phase 1 migrations reference, so the migrations
-- can run against a plain local PostgreSQL (via the `pgserver` wheel).
--
-- On a real Supabase project these objects already exist:
--   * roles: anon, authenticated, service_role
--   * auth.users + auth.uid() reading the request.jwt.claims GUC
--   * storage.buckets + storage.objects with RLS enabled
-- The runner applies this file BEFORE the numbered migrations, then
-- applies every migration in supabase/migrations/ in filename order.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
-- Owner of the storage tables, mirroring hosted Supabase. The split
-- storage migrations SET LOCAL ROLE to it; the local test superuser may
-- switch to any role, exactly like the Management API admin can.
create role supabase_storage_admin nologin;

create schema auth;
create schema storage;

-- On hosted Supabase the storage schema itself is owned by
-- supabase_storage_admin; mirror that so SET LOCAL ROLE DDL can run.
alter schema storage owner to supabase_storage_admin;

grant usage on schema auth to anon, authenticated, service_role, supabase_storage_admin;
grant usage on schema storage to anon, authenticated, service_role, supabase_storage_admin;
grant usage on schema public to anon, authenticated, service_role;

-- Supabase-shaped Auth user stub (columns used by the migrations).
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Mirrors Supabase auth.uid(): the `sub` claim of the JWT claims GUC that
-- PostgREST sets per request. Test connections set it with set_config().
create or replace function auth.uid()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(
    coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'sub',
    ''
  )::uuid;
$$;

grant execute on function auth.uid() to public;

-- Supabase-shaped Storage stubs (columns + RLS shape used by migration 05).
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now()
);

create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null,
  name text not null,
  owner uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);

alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;

alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

grant select, insert, update, delete on storage.buckets to authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
grant select, insert, update, delete on storage.objects to anon;
