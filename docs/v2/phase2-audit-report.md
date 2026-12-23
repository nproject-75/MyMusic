# MyMusic V2 — Phase 2 Production-Readiness Audit

Date: **2026-12-23** · Branch: `arena/b65dac41-mymusic` (PR #3, **open, not merged**) ·
Commits audited: `ae7edd8` (Phase 1), `3344aae` (Step 0), `c5a0ce4` (Steps 1–5), `f82961a` (Step 6) ·
Diff vs `main`: 55 files, +8,609 / −60 · Hosted Supabase: **not linked, not deployed, not modified**

> **Bottom line:** the Phase 2 code is locally verified to a good standard (all
> suites re-run green during this audit, Edge Function executed locally with
> mocked clients, migration upgrade path exercised). It is **not yet proven
> against a real staging Supabase project**, and hosted streaming must not be
> claimed working until §5's staging script passes. No blocking security
> defects were found; the issues below are mostly hardening/UX items plus the
> inherent signed-URL window. Recommendation: **stage it, run §5, fix B1, then merge.**

### Evidence legend

- ✅ **Locally verified** — executed in this audit (real local PostgreSQL, unit/UI tests, or local execution of the actual Edge Function code with mocked Supabase clients).
- 🧪 **Implemented, needs staging** — code complete, but correctness depends on hosted Supabase behaviour that local stubs cannot prove.
- ⚠️ **Known issue** — see §2.

---

## 1. Verified features

### Migrations & ordering ✅
Six migrations, timestamp-ordered `…120001`–`…120006`, fresh-apply from scratch verified repeatedly (DB suite). **Upgrade path additionally verified in this audit:** migrations 01–05 applied, live data seeded (2 users, group + membership), then 06 applied — usernames backfilled (`alice_a`, `bob_b`), all data intact, and a new signup claiming a taken username (`alice_a`) safely fell back to a generated handle instead of failing the Auth transaction.

### Database / RLS (14 public tables, 45 active policies) ✅ (local PG)
- Every table has RLS enabled in its creating migration; no `DISABLE RLS`, no `service_role`/admin-flag bypass in any policy (statically asserted, behaviourally tested).
- `can_read_track()` = owner ∨ (no block either way ∧ group-share ∨ `all_friends`∧friend ∨ selected-friend∧friend). Unfriend/block/revoke take effect on the next read — all tested.
- Playback-relevant: friends/group-admins/platform-admins **cannot** UPDATE/DELETE others' tracks or objects; share insertion is owner-only (policy + trigger double-check); friendships are created only by the locked `respond_to_friend_request()` RPC (no INSERT policy exists); request sender/recipient immutable.
- Quota: reservation lifecycle, TTL refresh, provider-capacity guard, two-connection races, counter invariants — 23/23 DB checks.

### Avatars bucket ✅ (policy level) / 🧪 (client level)
Private, 2 MiB, image MIME allowlist; owner-write under `<uid>/avatar[-n].ext`, authenticated read, no UPDATE/anon policies. DB suite proves own-write allowed, foreign-write and `.gif` denied. Client upload flow (signed 300s display URLs) is implemented but has **no UI test** — verify at staging.

### Uploads: cancel / retry / quota release / orphans ✅ mostly
- Reserve → XHR upload (progress + abort) → insert-row commit; failure at any point releases the reservation (unit-tested with fake XHR incl. 403 and provider-capacity short-circuit before any bytes are sent).
- Retry reuses the track UUID, so the idempotent reservation refreshes instead of double-counting (queue reducer tested).
- Orphan cleanup: My Uploads scans the owner's storage prefix and deletes objects with no track row (implemented; not UI-tested).
- ⚠️ One functional bug found: **B1 below**.

### Signed URL expiration & refresh ✅ (logic) / 🧪 (browser)
Cache unit-tested (fresh reuse, 15s skew remint, in-flight dedupe, invalidate). Player schedules refresh at expiry−15s with position-preserving swap; on failure it re-mints once then errors with a Skip action. The **timer/swap/seek behaviour inside a real browser audio element is untested** — staging item M6.

### Edge Function ✅ (local execution) / 🧪 (hosted)
The actual `supabase/functions/playback-url/index.ts` was bundled and executed locally with mocked Supabase clients. Results: no token → **401**, invalid trackId → **400**, malformed JSON → **400**, GET → **405**, happy path → **200 {url, expiresIn: 60}**, track invisible to caller (revoked/not owned) → **403**, signing failure → **500**. Visibility is checked with a user-scoped client *before* the service-role client mints — correct fail-closed shape. 🧪 Still unproven: platform JWT validation, injected secrets, and real signed-URL playback.

### Authentication ✅ (logic) / 🧪 (real Auth server)
Session/profile loading, route-guard redirect/allow, and signup metadata flow are unit-tested with a fake auth client; the DB half (username claiming + collision fallback) is proven in the upgrade test above. Real email-confirmation delivery and token refresh need staging. No service-role key exists anywhere in `src/` (grep-verified); only `VITE_SUPABASE_ANON_KEY` is referenced.

### V1 without Supabase configuration ✅
No `.env*` in the repo except `.env.example`; `getSupabase()` returns null without env vars, providers render inert signed-out states, and the full UI test suite (which runs unconfigured) passes. Local IndexedDB library, import, queue, and blob playback paths are untouched by cloud code except the player's source-resolver branch on `cloud:` ids.

### Fresh-setup documentation — partial ⚠️
`docs/v2/phase2-architecture.md` §7 sketches deployment, but it omits Auth redirect-URL configuration and the exact verification queries. Exact steps are supplied in §4 below; fold them back into the doc before go-live.

---

## 2. Remaining bugs

| ID | Severity | Issue |
| --- | --- | --- |
| **B1** | Medium-Low | **Retry loop after finalize failure.** If the object uploaded but the `tracks` insert failed, retry reuses the same path with `x-upsert: false` → Storage "already exists" → fails again until the orphan cleanup deletes the object. Fix: on retry, if reserve shows no hold and object exists, delete-then-reupload (or upload with upsert after ownership check). |
| B2 | Low | Cancel during *finalize* (track-row insert) is not abortable — the insert completes anyway and the item flips to done. Cosmetic/state confusion only. |
| B3 | Low | Silent username fallback: if the chosen username is taken, signup succeeds with a generated handle; the UI never tells the user. They'll see it on their profile. |
| B4 | Low | `deleteMyTrack()` / `removeObjects()` ignore Storage errors — a failed object delete leaves an orphan (recoverable via the cleanup scan). |
| B5 | Low | Upload metadata longer than DB CHECK limits (title >500 chars, etc.) fails at insert with a generic message. |
| B6 | Low | Cloud upload accepts duration 0 when the browser can't probe the file (V1 local import rejects undecodable files); such a track may fail at playback time instead. |
| B7 | Low | Orphan scan is capped at 1000 objects (no pagination) — fine at FREE scale, wrong someday. |
| B8 | Info | Cloud queue entries are dropped on session-restore if the cloud library hasn't loaded yet; local restore unaffected. |

No password-reset or account-deletion flows exist (not in Phase 2 scope; account deletion would cascade rows but orphan storage objects — needs a designed flow before it's offered).

## 3. Security risks & assumptions

| ID | Risk | Assessment |
| --- | --- | --- |
| S1 | **Direct-API signed URLs.** Any signed-in user can call the Storage API with their own JWT and request a long TTL for tracks they can read; the Edge Function only governs the app's path. | Medium, inherent to bearer URLs. Already-issued URLs live ≤60s via the app; a hand-minted URL lives as long as the user asked. Accept for Phase 2; document to users. |
| S2 | **Revocation window.** Already-issued URLs remain valid until expiry (≤60s app path). | Low-Medium, bounded & documented. New mints fail closed immediately (DB-tested). |
| S3 | `is_platform_admin` is readable by self/friends/co-group members (profile SELECT). It grants nothing today. | Low today; **must** be column-locked before any future admin feature trusts it client-side. |
| S4 | Avatars: any authenticated user can mint signed URLs for known avatar paths (paths are exposed to friends/co-group; 300s TTL). | Low (avatars are low-sensitivity). |
| S5 | Edge Function CORS echoes any Origin with `Authorization` allowed. Token is bearer-not-ambient, so CSRF risk is minimal. | Low; allowlist the app origin at deploy time. |
| S6 | `expire_stale_reservations()` is callable by any signed-in user — only expires overdue holds, but takes the config lock. | Low (brief serialization; no data risk). |
| S7 | Username search allows substring enumeration by any signed-in user (≥2 chars, 20-row cap, no rate limit); no reserved names (`admin`, `support`, …). | Low; add reserved-name check + consider rate limiting at staging. |
| S8 | Friend-request spam has no rate limit (one pending per pair only). | Low. |
| S9 | Sessions live in `localStorage` (supabase-js default) — any future XSS becomes session theft. No `dangerouslySetInnerHTML` exists in `src/` today (grep-verified). | Info; keep content rendering escaped. |
| S10 | **Assumption:** hosted Storage sets `metadata.size` to the true object size, which the music INSERT policy relies on (reservation-size match). Locally stub-verified only. | **Must verify at staging (M3).** If hosted metadata differs, uploads will be denied — fail-closed, not a leak. |
| S11 | **Assumption:** the XHR upload headers (`Authorization`, `apikey`, `x-upsert`) are accepted by hosted Storage exactly as the SDK sends them. | Verify at staging (M3). |
| S12 | `guard_quota_counter`, triggers etc. assume Supabase's `postgres` BYPASSRLS ownership for SECURITY DEFINER helpers (standard pattern; harness mimics it). | Verify policies behave identically on hosted (M2). |

## 4. Deployment prerequisites (exact fresh-setup steps)

1. **Create the staging project first** (separate from production): Supabase dashboard → New project; note Project URL + anon key (Settings → API). *Never* the service-role key in frontend env.
2. **Apply migrations 01–06 in filename order** — either `supabase link --project-ref <ref>` (run by you) + `supabase db push`, or SQL Editor: paste each whole file in order, run, confirm no errors.
3. **Auth configuration:** Authentication → Providers → Email: enabled; **Confirm email: ON (recommended)**. Authentication → URL Configuration: Site URL = your app origin; Redirect URLs += `http://localhost:5173/**` (dev) and `https://<your-app-origin>/**` (prod) so confirmation links land correctly.
4. **Verify buckets:** Storage → `music` (Private, 50 MiB file-size limit, audio MIME allowlist) and `avatars` (Private, 2 MiB, jpeg/png/webp). If a bucket pre-exists with other settings, migrations 05/06 force these values on conflict.
5. **Verify RLS quick count:** SQL: `select count(*) from pg_policies where schemaname in ('public','storage');` — expect 45 active (46 created, 1 dropped by migration 06). Spot-check `music`/`avatars` policies exist.
6. **Deploy the Edge Function:** `supabase functions deploy playback-url`. The platform injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — confirm presence in Dashboard → Edge Functions → Secrets view (values hidden). Do not paste keys into files/chat.
7. **App env:** copy `.env.example` → `.env.local`, set `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` only. Vite bakes env at **build time** — rebuild/redeploy the frontend after changing them.
8. **Quota sanity:** `select personal_quota_bytes, max_file_bytes, provider_storage_limit_bytes from public.app_config;` → expect `209715200 / 52428800 / 1073741824`. Do **not** raise to production targets on FREE.
9. Run the §5 staging script end-to-end (two accounts) before calling hosted streaming "working".

## 5. Manual testing instructions (staging — the part that proves hosted behaviour)

Use two browsers (or browser + incognito) for Accounts A and B.

- **M1 Signup/username:** A signs up with username `aria_music` → confirm email → sign in → profile shows `@aria_music`. B signs up claiming `aria_music` → succeeds with a *generated* username (see B3) visible on B's profile.
- **M2 RLS spot-check:** B (stranger) opens A's `/friends/<A-id>` directly → profile unavailable (tightened policy). SQL Editor as `authenticated` is not available — rely on UI negatives.
- **M3 Upload path (validates S10/S11):** A uploads a small MP3 from Upload page → progress completes → appears in My Uploads. If it fails with a policy error, inspect Storage object `metadata.size` in the dashboard.
- **M4 Cancel/retry (validates B1):** A starts an upload, cancels mid-way → no track, quota unchanged (My Uploads card), retry succeeds. Then: force a finalize failure (e.g. title >500 chars via a crafted file is hard — instead delete the tracks-row insert by temporary network block?) — at minimum confirm the orphan-scan finds a manually planted object: upload via dashboard to `A/<random-uuid>` prefix, run cleanup scan → listed → delete works.
- **M5 Quota:** attempt a >50 MB file → friendly rejection before upload. (Filling 200 MiB to test the personal cap is optional; DB suite already proves enforcement.)
- **M6 Streaming (validates player refresh):** share a song A→B (all-friends). As B: play it, seek to 50%, let it run past 60s → playback continues past the first URL expiry (refresh swap), position preserved. Shuffle/repeat/queue-next across local + cloud tracks.
- **M7 Revocation (validates S1/S2 honestly):** while B is playing, A revokes the share → current URL finishes (≤60s) → B presses play again / next → **fails** with "no longer available". Edge Function: B now cannot obtain a new URL; A still can.
- **M8 Friends lifecycle:** B→A request, A rejects; B→A again, A accepts; block B from A's friend list → B loses shared access immediately (M7-style), B→A new request denied, B search no longer finds A; unblock → B can search again but is **not** re-friended automatically.
- **M9 Avatars:** A uploads an avatar (jpg/png ≤2 MiB) → visible on A's profile/friend rows; >2 MiB file rejected client-side; dashboard shows object under `avatars/A/avatar-<ts>.jpg`, bucket stays Private.
- **M10 V1-offline regression:** rebuild with env vars removed (or block the Supabase domain in devtools) → local import/play/queue/playlists all work; sidebar shows no Cloud section.

## 6. Recommended next phase

**Phase 3 — Staging hardening (before merge/go-live):**
1. Create the staging project; run §4 steps 2–8 and §5 M1–M10; fix anything the real platform surfaces (esp. S10/S11).
2. Fix **B1** (retry: delete-then-reupload or upsert-after-ownership-check) and fold §4 into the architecture doc.
3. Small hardening batch: reserved usernames, Edge Function origin allowlist, password-reset + account-deletion design (object cleanup included), orphan reaper (scheduled, server-side), artwork-bytes decision.
4. Only then merge PR #3 and repeat §4–§5 against production with fresh eyes.

*Audit executed locally only. Hosted streaming is **not** claimed working. PR #3 left open for your review.*
