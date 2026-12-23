-- MyMusic V2 Phase 1 — local seed (runs only under `supabase start`).
--
-- Deliberately almost empty: production-shaped seed data (demo users,
-- demo tracks) would waste the FREE plan's 1 GiB storage budget and blur
-- the quota invariants the tests assert. The app_config singleton and
-- its FREE-plan values are inserted by migration
-- 20261223120004_app_config_and_quotas.sql; this statement is only a
-- defensive no-op if someone resets a local database by hand.

insert into public.app_config (
  environment,
  provider_storage_limit_bytes,
  provider_max_file_bytes,
  provider_headroom_bytes,
  max_file_bytes,
  personal_quota_bytes,
  shared_quota_bytes,
  reservation_ttl_minutes
)
values (
  'free-development',
  1073741824,
  52428800,
  107374182,
  52428800,
  209715200,
  268435456,
  15
)
on conflict (id) do nothing;
