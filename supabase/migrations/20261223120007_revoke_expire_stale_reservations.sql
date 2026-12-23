-- MyMusic V2 — Phase 2 pre-merge hardening (audit S6).
--
-- expire_stale_reservations() is a SECURITY DEFINER maintenance helper: it
-- locks the singleton app_config row and sweeps overdue holds. Migration 04
-- granted EXECUTE to `authenticated` so any signed-in user could trigger
-- the sweep (and force the config lock) at will. That is no longer needed:
-- every quota operation (reserve_storage / release_reservation /
-- commit trigger paths) already calls it internally under the definer
-- context, which does not depend on the caller's EXECUTE grant.
--
-- Revoke direct EXECUTE from authenticated (anon/public never had it).
-- Privileged cleanup remains available to the postgres/service roles and
-- to SECURITY DEFINER quota functions owned by postgres.

revoke execute on function public.expire_stale_reservations() from authenticated;

comment on function public.expire_stale_reservations() is
  'Moves overdue held reservations to expired and returns their bytes to both counters. Called internally (SECURITY DEFINER) at the start of every quota operation; direct EXECUTE is revoked from authenticated/anon (migration 07) so end users cannot force the config lock.';
