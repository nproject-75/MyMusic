# MyMusic V2 — Phase 1 test results

Date: **2026-12-23** · Branch: `arena/b65dac41-mymusic` · Remote Supabase: **not linked, not touched**

## Database security suite — 22/22 passed

Real local PostgreSQL via `pgserver` (no mocks of RLS/plpgsql), migrations
applied from scratch in filename order on top of Supabase-shaped
`auth`/`storage` stubs (`tests/database/harness.sql`). Postgres version and
exact check list are also recorded machine-readably in
`tests/database/last-run.json` (git-ignored byproduct; CI uploads it as an
artifact).

PostgreSQL: **PostgreSQL 16.2** (local, throwaway cluster)

| # | Check | Result |
| --- | --- | --- |
| 1. | setup: auth users get profiles + quota counters via triggers | PASS |
| 2. | setup: group, owner membership, tracks, no-copy share | PASS |
| 3. | rls: private track readable only by its owner | PASS |
| 4. | storage rls: private objects readable only by owner / share members | PASS |
| 5. | sharing is no-copy (no extra track or object rows) | PASS |
| 6. | admins (group + platform) cannot read/share/delete friends' private songs | PASS |
| 7. | groups: roster visibility, owner-only admin, protected owner row, no self-promotion | PASS |
| 8. | favorites + listening history: own rows only, insert requires track visibility | PASS |
| 9. | revocation takes effect immediately; re-share restores access | PASS |
| 10. | storage writes: own prefix + held reservation + matching size required | PASS |
| 11. | track insert: committed only against caller's own matching reservation | PASS |
| 12. | quota tables + commit function are not client-writable | PASS |
| 13. | quota: max-file, exact personal-quota boundary, release frees bytes | PASS |
| 14. | track delete releases used quota | PASS |
| 15. | reservations expire and cannot be committed late | PASS |
| 16. | provider guard: app limits and counters can never exceed FREE capacity | PASS |
| 17. | shared quota caps distinct bytes shared into a group | PASS |
| 18. | bucket: private, 50 MiB cap, no anon storage policies | PASS |
| 19. | counter invariants: provider + per-user counters match ground truth | PASS |
| 20. | concurrency: two racing reservations cannot both pass the provider guard | PASS |
| 21. | concurrency: same user racing two connections cannot double-spend personal quota | PASS |
| 22. | counter invariants still hold after concurrency rounds | PASS |

Concurrency checks used two simultaneous connections with a barrier start:
one racing for the last 40 MiB of provider capacity (exactly one winner,
loser rejected with `provider_capacity_exceeded`), one racing a single user
against their own 30 MiB test quota on two connections (exactly one 20 MiB
hold recorded).

## Static schema invariants + V1 regression — 74/74 passed

`npm test` (Vitest): all pre-existing V1 suites unchanged and passing, plus
`tests/v2-phase1-schema.test.ts` pinning RLS-on-every-table, no admin-bypass
policies, private 50 MiB bucket, FREE byte caps, and no secrets/client deps.

## Typecheck and build

- `npm run typecheck` — pass
- `npm run build` — pass (pre-existing chunk-size warning only)

## How to re-run

```bash
tests/database/run.sh     # database suite (creates /tmp venv on first run)
npm test                  # static invariants + full V1 regression
npm run typecheck && npm run build
```

## Caveat

Behavioural tests ran against PostgreSQL 16.2 with harness stubs that mirror
the Supabase `auth.uid()` GUC contract and `storage.buckets`/`storage.objects`
shapes the migrations use. They prove the migration SQL itself (policies,
triggers, quota functions, locking). A first apply to the hosted project
should be followed by the same scenario checks locally via `supabase start`.
