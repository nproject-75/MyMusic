# MyMusic V2 — Phase 1: Database and Security

> **Status:** implemented and tested locally on branch `arena/b65dac41-mymusic`.
> The hosted Supabase project was **not** linked, deployed to, or modified in
> this phase. No frontend code changed; V1 (IndexedDB) behaviour is untouched.
> Phase 2 has **not** started.

## 1. Constraints this design is built around

The hosted project is on the **Supabase FREE plan**. Those ceilings — not the
future production targets — are the numbers the schema enforces today.

| Limit | FREE plan (enforced now) | Future production target |
| --- | --- | --- |
| Total project Storage | **1 GiB** (1,073,741,824 B) | grows with plan |
| Max single upload | **50 MiB** (52,428,800 B) | 250 MiB |
| Database size | 500 MB | grows with plan |
| Personal quota / user | **200 MiB test quota** (configurable) | 2 GiB |
| Shared quota / group | **256 MiB test quota** (configurable) | 5 GiB |

Two layers of defence keep application settings from ever exceeding the
provider ceilings:

1. **`public.app_config` CHECK constraints.** The singleton config row stores
   both the provider ceilings (`provider_storage_limit_bytes` = 1 GiB,
   `provider_max_file_bytes` = 50 MiB) and the smaller application limits.
   Constraints require every application limit and every byte counter to stay
   at or below `provider_limit − provider_headroom` (headroom defaults to
   10%, 107,374,182 B, left free for metadata, WAV headers and provider
   bookkeeping). Entering production targets (2 GiB personal, 5 GiB shared,
   250 MiB files) into this FREE project **fails at the database level**.
2. **The bucket itself.** The `music` bucket is created private
   (`public = false`) with `file_size_limit = 52428800`, so even a direct
   Storage upload cannot exceed 50 MiB. App config and bucket limit must be
   raised together, in one migration, if the plan ever changes.

## 2. Schema overview

```mermaid
erDiagram
    profiles ||--o{ groups : owns
    profiles ||--o{ group_members : joins
    groups ||--o{ group_members : has
    profiles ||--o{ tracks : owns
    tracks ||--o{ group_song_access : shared_to
    groups ||--o{ group_song_access : receives
    profiles ||--o{ favorites : marks
    tracks ||--o{ favorites : marked_by
    profiles ||--o{ listening_history : logs
    tracks ||--o{ listening_history : logged_in
    profiles ||--|| quota_counters : has
    profiles ||--o{ storage_reservations : holds
    app_config ||--|| quota_counters : caps
```

| Table | Purpose |
| --- | --- |
| `profiles` | 1:1 with `auth.users`; display name, avatar key, `is_platform_admin` operational flag (grants nothing). Auto-created by trigger on signup. |
| `groups` | Sharing circles with an `owner_id`. |
| `group_members` | Roster with `owner` / `admin` / `member` roles. Exactly one owner row per group (trigger-enforced). |
| `tracks` | Ownership + metadata for exactly one private Storage object. |
| `group_song_access` | Permission row: "members of group G may read track T". Sharing inserts this row only — **audio is never copied**. |
| `favorites` | Per-user favourite markers. |
| `listening_history` | Append-only per-user play log. |
| `app_config` | Singleton: provider ceilings, headroom, app quotas, reservation TTL, provider counters. |
| `quota_counters` | Per-user `reserved_bytes` / `used_bytes`. Client-readable (own row), never client-writable. |
| `storage_reservations` | Time-boxed upload slots tying a future track UUID to held quota. |

Every table has Row Level Security enabled in the same migration that creates
it. There is no migration window where a table exists without RLS.

## 3. Tracks and the deterministic object key

Each track owns exactly one object in the private bucket at

```
storage_path = '<owner_id>/<track_id>'        (both UUIDs)
```

enforced by a CHECK constraint on `tracks`. `id`, `owner_id`, `storage_path`
and `file_size_bytes` are immutable after insert (trigger), because quota
counters and Storage policies key off them. Metadata (title, artist, album,
…) stays editable by the owner. A per-owner content `fingerprint` unique
constraint mirrors V1's duplicate detection.

## 4. Sharing without copying, and revocation

- Sharing = `INSERT INTO group_song_access`. Only the track owner may share,
  and only into a group they belong to (RLS policy **and** trigger re-check
  the same invariants, so a future policy edit cannot widen sharing).
- Readers are resolved by `can_read_track(track_id, user_id)`: the owner, or
  any member of a group the track is shared with.
- **Revocation is a `DELETE` of the permission row** and takes effect on the
  very next read — track row, Storage object listing and (in Phase 2) signed
  URL minting all re-evaluate the same predicate. The audio object and all
  other shares are untouched. A revoked user's old favourite/history rows
  remain visible **to that user only** and grant no access to the track.

## 5. Private storage

One bucket, `music`, always private, audio MIME allowlist only. Policies on
`storage.objects` (authenticated only; no anon policy; **no UPDATE policy**
so objects are immutable in Phase 1):

| Op | Rule |
| --- | --- |
| SELECT | Parsed key owner `= auth.uid()`, **or** the parsed track is readable by the caller via `can_read_track`. |
| INSERT | Own prefix only, **and** a held reservation for that track whose size matches the uploaded object's reported size. No reservation → no upload. |
| DELETE | Own prefix only (orphan cleanup). |

Object keys are parsed with strict UUID-shape helpers; any malformed key
parses to NULL and is denied. Policies never trust a client-supplied owner
claim — the key, `tracks`, and `storage_reservations` must all agree.

> Playback in Phase 2 must mint **short-lived signed URLs only after** the
> same `can_read_track` check passes, with a TTL short enough that a
> revocation is never masked for long. Phase 1 deliberately creates no
> public URL path of any kind.

## 6. Quota model: reservation → upload → commit

Account-level "check the quota, then upload" races are closed by making the
hold itself a database transaction:

```
reserve_storage(track_id, size)        -- Phase 2 client call, step 1
  lock app_config row                  -- serialises ALL quota mutations
  sweep expired holds
  check size <= max_file_bytes
  check provider: used + reserved + size <= provider_limit - headroom
  check user:     used + reserved + size <= least(personal_quota, provider cap)
  insert held reservation (15 min TTL), increment reserved counters
        │
        ▼  upload object to private bucket (Storage policy needs the hold)
        │
insert into tracks (...)               -- step 3
  trigger: commit_reservation() moves reserved → used (both counters)
delete from tracks (...)               -- trigger moves used → released
```

Guarantees:

- **No concurrent over-allocation.** Every mutating quota function locks the
  singleton `app_config` row first (then the per-user counter, then the
  reservation — a fixed lock order, so no deadlock cycle). Two racing
  reservations are serialised before either reads the counters, so both can
  never pass against the same stale numbers. Verified with two real
  connections racing (see test results): exactly one hold wins, at both the
  provider ceiling and the personal quota.
- **Fail-closed counters.** CHECK constraints on `app_config` and
  `quota_counters` make it impossible to *record* counters above the
  effective caps even if a function had a bug — the transaction aborts.
- **Clients cannot write counters.** `quota_counters`,
  `storage_reservations` and `app_config` have SELECT grants/policies only.
  All writes happen inside SECURITY DEFINER functions; the internal
  `commit_reservation()` is revoked from API roles entirely, so reserved
  bytes can only become "used" by actually inserting the owning track row.
- **Expiry.** Uncommitted holds expire after `reservation_ttl_minutes`
  (15) and are swept at the start of the next quota operation, returning
  bytes to both counters. A late commit is rejected.
- **Shared quota** caps the sum of *distinct* track sizes shared into a
  group (`least(shared_quota, provider cap)`), serialised per-group by
  locking the group row. Shares are logical: bytes still count once,
  against the owner.
- **Idempotent retry:** reserving the same held track+size again returns
  the existing hold instead of double-counting.
- Invariant, asserted by tests after every scenario:
  `provider_used = Σ tracks.file_size_bytes`,
  `provider_reserved = Σ held reservations`, and the same per user.

## 7. Authorization model (RLS role matrix)

Helper predicates are SECURITY DEFINER with pinned `search_path` so policy
checks don't recurse: `is_group_member(group, user)` and
`can_read_track(track, user)`. **Neither consults `is_platform_admin` nor
group roles.** There is deliberately no admin bypass anywhere:

| Actor | Own private track | Track shared to my group | Others' favourites/history | Quota/config writes |
| --- | --- | --- | --- | --- |
| Owner | ✅ read/write | — | own only | via functions only |
| Group member (friend) | ❌ | ✅ read | own only | via functions only |
| Group **admin** | ❌ | ✅ read (same as member) | own only | cannot share/delete others' tracks |
| **Platform admin** (`is_platform_admin`) | ❌ | ❌ unless member | ❌ | ❌ (flag is self-promotion-proof) |
| Outsider (signed-in) | ❌ | ❌ | ❌ | ❌ |
| `anon` | ❌ (no grants, no policies) | ❌ | ❌ | ❌ |

`service_role` / `postgres` bypass RLS by design in Supabase — that is
infrastructure, not an application role. Phase 1 rules: service-role keys
never ship to a client, and application "admin" features must never be
implemented by handing out that key or by adding an admin bypass policy.

Profile rows (`display_name`, avatar key, admin flag) are readable by any
signed-in user — needed for group UI — but contain no secrets and no storage
paths to audio. `guard_profile_update()` (intentionally SECURITY *INVOKER*,
so `current_user` is the caller) prevents self-promotion to platform admin.

## 8. V1 preservation

Phase 1 adds backend schema only. No `src/` file changed, IndexedDB/Dexie
models are untouched, no Supabase client dependency was added, and no audio
was added to Git (fixtures remain the existing generated tones). The full V1
test suite passes unchanged (see test results).

## 9. Applying this to the hosted project (later, on your instruction)

Nothing below was executed in Phase 1. When you decide to go live:

1. Review `supabase/migrations/` — they are plain ordered SQL and can be
   applied with the Supabase CLI (`supabase link` + `supabase db push`,
   run by you) or pasted into the SQL editor in filename order.
2. Confirm in the dashboard: bucket `music` shows **Private**, file-size
   limit 50 MiB, and Storage RLS policies `music_objects_*` exist.
3. Confirm `app_config` shows the FREE values (1 GiB / 50 MiB / 200 MiB /
   256 MiB) — do not "fix" them to production targets on this plan.
4. Re-run `tests/database/run.sh` (local) plus the static suite (`npm test`).

## 10. Known residuals / Phase 2 entry points

- **Orphan objects:** if a track insert fails after the Storage upload, the
  object exists with no track row. The owner can delete it (own-prefix
  DELETE), the reservation expires and frees quota; a periodic reaper is a
  Phase 2 hardening item.
- **Shared-quota is logical,** by design: it caps distinct bytes shared into
  a group, while physical bytes are counted once against the owner.
- **Config/bucket sync:** raising `max_file_bytes` requires a matching
  bucket `file_size_limit` change in the same future migration.
- **Signed-URL TTL** policy belongs to Phase 2 playback work.
- Tests run against a local PostgreSQL with Supabase-shaped `auth` /
  `storage` stubs (`tests/database/harness.sql`); the first hosted apply
  should be followed by the same scenario checks against `supabase start`
  or a scratch project.

## 11. File map

```
supabase/
  config.toml                     local config, deliberately unlinked
  seed.sql                        no-op guard for local resets
  migrations/
    20261223120001_profiles_and_groups.sql
    20261223120002_tracks_and_sharing.sql
    20261223120003_favorites_and_listening_history.sql
    20261223120004_app_config_and_quotas.sql
    20261223120005_private_music_bucket.sql
tests/
  v2-phase1-schema.test.ts        static invariants, runs in `npm test`
  database/
    harness.sql                   Supabase-shaped auth/storage stubs (test-only)
    run_local_tests.py            22-check behavioural suite (real local PG)
    run.sh                        one-command runner (venv under /tmp)
docs/v2/
  phase1-architecture.md          this document
  phase1-test-results.md          recorded results
.github/workflows/v2-phase1-db.yml  CI for the database suite
```
