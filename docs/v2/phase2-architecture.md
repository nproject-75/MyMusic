# MyMusic V2 — Phase 2: Authentication, Friends, Cloud Upload & Streaming

> **Status:** implemented locally and tested (see `phase1-test-results.md`,
> Phase 2 section). The hosted Supabase project was **not linked, deployed
> to, or modified**. The `playback-url` Edge Function is committed as code
> only — deploying it is a separate, explicit step (§7). V1 local library
> and playback are unchanged when cloud env vars are absent.

## 1. What was added on top of Phase 1

Migration `20261223120006_friends_and_sharing.sql` (additive):

| Structure | Purpose |
| --- | --- |
| `profiles.username` | Unique handle `^[a-z0-9][a-z0-9_]{2,19}$`; claimed from signup metadata (lowercased) with generated fallback; backfilled for pre-existing rows. |
| `search_users_by_username()` | Controlled discovery: fixed minimal columns, ≥2 chars, ≤20 rows, blocked pairs excluded, returns friendship state. |
| Profile SELECT tightening | Replaces Phase 1's `USING (true)`: self ∨ friend ∨ pending-request counterparty ∨ co-group-member. |
| `friendships` | Canonical pair rows (`least, greatest`), created **only** by accepting a request; either side may delete (unfriend). |
| `friend_requests` | Pending/accepted/rejected/cancelled; one pending per ordered pair; sender/recipient immutable. |
| `respond_to_friend_request()` | Atomic accept (creates friendship in the same transaction) / reject / cancel, row-locked and pending-only. |
| `blocks` | Blocker-only visibility; inserting severs friendship, cancels pending requests both ways, deletes friend shares between the pair. |
| `tracks.friend_visibility` | `'private' \| 'all_friends'` — friends-only songs, evaluated live. |
| `friend_song_access` | Selected-friend shares; reads additionally require a current friendship. |
| Track metadata columns | `year`, `genre`, `lyrics`, `accent`, `accent_alt` (hex) so uploads preserve V1-extracted metadata. |
| `list_shared_with_me()` | Readable non-owned tracks tagged `selected_friend \| all_friends \| group (+ name)`. |
| Reservation refresh | Re-reserving the same held track+size extends its TTL. |
| `avatars` bucket | Private, image MIME only, 2 MiB cap, owner-write `<uid>/avatar[-n].ext`, authenticated read. |

`can_read_track()` (Phase 2 definition) = owner, **or** — unless a block exists in either direction — group-share member, **or** current friend under `all_friends`, **or** selected friend under an active friendship. It still never consults `is_platform_admin` or group roles, so friends/admins can **read** shared songs but can never modify or delete the owner's originals (no UPDATE/DELETE policies exist for them).

## 2. Frontend architecture

```
src/lib/cloud/      client.ts (env-guarded, anon key only), types.ts,
                    username.ts, adapter.ts (cloud: id namespace),
                    friendsService.ts, sharingService.ts,
                    profileService.ts, uploadService.ts (+ XHR uploader),
                    uploadQueue.ts (pure reducer), streamingService.ts,
                    signedUrlCache.ts
src/state/          AuthProvider.tsx, CloudProvider.tsx
src/components/cloud/ AuthGuards (RequireAuth), AvatarImage,
                    CloudTrackList, ShareDialog, UploadManager
src/pages/          Login, Signup, Friends, FriendProfile,
                    MyUploads, SharedWithMe, Upload, Profile
supabase/functions/ playback-url/index.ts (Edge Function source)
```

- **Env-gated:** without `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`
  (see `.env.example`), `getSupabase()` returns null, cloud routes show a
  "not configured" state, and the sidebar hides the Cloud section. The
  local IndexedDB library/player path is byte-for-byte the V1 behaviour.
- **Auth:** `AuthProvider` wraps supabase-js session handling; signup
  sends `{username, display_name}` metadata (the DB trigger claims the
  username); email-confirmation state is handled in the UI. Route guards
  apply **only** to cloud routes.
- **Player integration:** cloud tracks are adapted to the V1 `Track`
  shape with `cloud:<uuid>` ids and merged into the player's track map,
  so queue/shuffle/repeat/seek/queue UI are reused unchanged. The load
  effect resolves local ids from IndexedDB (as before) and cloud ids via
  signed URLs. Cloud plays are written to `listening_history` once 30s
  have been listened to (or on natural completion).

## 3. Upload flow (Phase 1 reservations preserved)

`UploadManager` → per file: extract metadata with the existing V1
pipeline (tags, fingerprint, duration probe, palette → hex accents;
artwork *bytes* are not uploaded in Phase 2.0) → `reserve_storage()` →
XHR upload to the Storage REST endpoint with progress + abort (the
fetch-based SDK upload exposes neither) → insert `tracks` row (trigger
commits the hold). Cancel/failure releases the reservation; retry
reuses the same track UUID so the idempotent reservation is refreshed,
never double-counted. Deleting from My Uploads removes the row (quota
trigger frees bytes) then the object; orphaned objects from interrupted
uploads can be scanned and removed from the same page.

## 4. Signed playback URLs — guarantees and the honest residual window

- Minting re-checks visibility: the Edge Function queries `tracks` **as
  the caller** (RLS + `can_read_track`), then mints a **60-second** URL
  with the service key that exists only server-side. The client fallback
  (used when the function isn't deployed) calls the same Storage API the
  function uses, still 60s, still RLS-gated at mint time.
- **Revoked users cannot obtain new URLs** — minting fails closed.
- **Already-issued URLs remain valid until their ≤60s expiry.** A
  determined user who can read a track can also call the Storage API
  directly with their own JWT; nothing client-side can prevent a longer
  TTL there. The Edge Function is the app's enforced path; keep TTLs
  short and treat URLs as bearer credentials for up to a minute.
- The player refreshes ahead of expiry (cache skew 15s) with a
  position-preserving source swap, and re-mints once on failure.

## 5. Testing

- Database suite (`tests/database/run.sh`): **26/26** — Phase 1 checks
  plus the friends scenario (usernames, search gating, request
  lifecycle incl. third-party/sender response denial, block severance,
  all-friends vs selected-friend reads, unfriend revocation, avatars
  bucket, reservation refresh, account-deletion cascade) and the S6 check (users cannot execute
  `expire_stale_reservations()` directly; internal sweep intact).
- Frontend: 25 cloud unit/service tests (adapter, username rules, upload
  queue reducer, XHR orchestration incl. reserve-release-on-failure,
  provider-capacity short-circuit, B1 finalize-retry regressions, B5
  oversize-before-reserve, signed-URL cache/minting incl. revoked
  mint denial), 3 auth UI tests (session/profile loading, route guard
  redirect/allow).
- Regression: full `npm test` (**115** tests incl. untouched V1 suites),
  `typecheck`, production `build` — all pass.

## 6. Not done / deliberate limits

- **Hosted apply & Edge Function deployment** — awaiting your instruction
  (§7). Until then, cloud features run only against a local/self-hosted
  Supabase with `.env.local` pointing at it.
- **Cloud artwork bytes** — deferred (accent gradients used instead);
  zero bytes against the 1 GiB FREE budget.
- **Notifications** — none; Friends page polls counts on load.
- **Queue session restore of cloud tracks** — a restored queue keeps
  cloud entries only if the cloud library has loaded by restore time;
  local restore behaviour is unchanged.
- Real-hosted verification still owed at first apply: Storage
  `metadata.size` behaviour for the INSERT policy, XHR upload against
  hosted Storage, and email-confirmation signup UX.

## 7. Staging deployment (reproducible, separate project — do this first)

> **Never deploy to the production project for verification.** Create a
> *separate* staging Supabase project (its own ref/URL/keys). Values below
> are placeholders (`<staging-ref>`, `<staging-url>`, `<staging-anon-key>`,
> `<your-app-origin>`) — fill them from the staging project's dashboard.
> The service-role key must never appear in frontend env, files, or chat.

Prerequisites: Supabase CLI (or use the SQL Editor instead of step 3),
Node/npm for the app build, and two test accounts (browser + incognito).

1. **Create the staging project.** Supabase dashboard → New project
   (plan: whatever you already have; do not upgrade anything for this).
   Note Project URL + anon key from Settings → API. These are the only
   two values the app ever receives.
2. **Sanity-check local config is unlinked:**
   `supabase/config.toml` must say `project_id = "mymusic-v2"` with no
   hosted `project_ref`. Link only the *staging* ref, only when you run
   the command yourself:
   `supabase link --project-ref <staging-ref>`.
3. **Apply migrations 01–07 in filename order**
   (`20261223120001_…` through `20261223120007_revoke_expire_stale_reservations.sql`):
   either `supabase db push`, or SQL Editor: paste each whole file in
   order, run, and confirm no errors before moving to the next file.
   Migration 07 revokes direct `EXECUTE` on
   `expire_stale_reservations()` from `authenticated` (audit S6);
   internal quota-function calls are unaffected.
4. **Verify buckets.** Storage → `music`: Private, 50 MiB file-size
   limit, audio MIME allowlist. `avatars`: Private, 2 MiB,
   jpeg/png/webp only. (Migrations 05/06 force these on conflict if the
   bucket pre-exists.)
5. **Verify RLS quick count (SQL Editor):**
   `select count(*) from pg_policies where schemaname in ('public','storage');`
   → expect **45** active policies (46 created, 1 dropped by migration 06).
6. **Auth configuration.** Authentication → Providers → Email: enabled,
   **Confirm email: ON (recommended)**. Authentication → URL
   Configuration: Site URL = `https://<your-app-origin>`; Redirect URLs
   += `http://localhost:5173/**` (dev) and `https://<your-app-origin>/**`
   (prod), so confirmation links land back in the app. Signup collects
   `username`/`display_name` metadata (see `handle_new_auth_user`).
7. **Deploy the Edge Function and set its origin allowlist.**
   `supabase functions deploy playback-url`, then set the function
   secret `ALLOWED_ORIGINS=https://<your-app-origin>` (comma-separated
   for multiple origins; localhost dev origins are always allowed).
   The platform injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
   `SUPABASE_SERVICE_ROLE_KEY` — confirm they exist in Dashboard → Edge
   Functions → Secrets (values stay hidden). CORS is **not**
   authorization: the function still requires a user JWT and re-checks
   track visibility under RLS before minting (audit S5).
8. **App env.** Copy `.env.example` → `.env.local`; set only
   `VITE_SUPABASE_URL=<staging-url>` and
   `VITE_SUPABASE_ANON_KEY=<staging-anon-key>`. Vite bakes env at
   **build time** — rebuild/redeploy the frontend after changing them
   (`npm run build`).
9. **Quota sanity (SQL Editor):**
   `select personal_quota_bytes, max_file_bytes, provider_storage_limit_bytes from public.app_config;`
   → expect `209715200 / 52428800 / 1073741824` (200 MiB test quota /
   50 MiB max file / 1 GiB provider cap on FREE). Do **not** raise these
   toward production targets on a FREE project; the provider-capacity
   guard must never be bypassed.
10. **Smoke-test the function directly (optional, with your own staging
    tokens only — never paste real tokens into tracked files or chat):**
    `curl -i -X POST https://<staging-ref>.supabase.co/functions/v1/playback-url -H "apikey: <staging-anon-key>" -H "Authorization: Bearer <test-user-access-token>" -H "Content-Type: application/json" -d '{"trackId":"<a-visible-track-uuid>"}'`
    → expect `200 {url, expiresIn: 60}`. Without a token expect `401`;
    with a revoked track expect `403`.

### Manual staging script M1–M10 (all require a real staging project)

These prove hosted behaviour that local suites cannot. Accounts **A**
and **B** = two browsers/incognito sessions. **All ten are manual.**

- **M1 Signup/username:** A signs up `aria_music` → confirm email →
  sign in → profile shows `@aria_music`. B claims `aria_music` →
  succeeds with a generated username (audit B3) visible on B's profile.
- **M2 RLS spot-check:** B (stranger) opens A's `/friends/<A-id>` →
  profile unavailable. *Validates S12 (SECURITY DEFINER ownership).*
- **M3 Upload path:** A uploads a small MP3 → progress completes →
  appears in My Uploads. On policy error, inspect the object's
  `metadata.size` in the dashboard. *Validates S10/S11.*
- **M4 Cancel/retry/orphans:** cancel mid-upload → no track, quota
  unchanged, retry succeeds; plant an object at `A/<random-uuid>` via
  dashboard → orphan scan lists it → delete works. *Exercises B1 fix.*
- **M5 Quota:** attempt a >50 MB file → rejected before upload with the
  per-song-limit message (B5). Filling the full 200 MiB cap optional.
- **M6 Streaming:** share A→B (all-friends); B plays, seeks, runs past
  60s → continues across signed-URL refresh, position preserved;
  shuffle/repeat/queue-next across local + cloud tracks.
- **M7 Revocation:** A revokes while B plays → current URL finishes
  (≤60s) → B replay/next **fails** "no longer available"; A can still play.
- **M8 Friends lifecycle:** request → reject → request → accept →
  block (access lost immediately, search hides A, new request denied)
  → unblock (search works, **not** re-friended automatically).
- **M9 Avatars:** upload jpg/png ≤2 MiB → visible on profile/friend
  rows; >2 MiB rejected; object under `avatars/A/avatar-<ts>.jpg`;
  bucket stays Private.
- **M10 V1 offline regression:** rebuild with env vars removed (or block
  the Supabase domain) → local import/play/queue/playlists intact; no
  Cloud section in the sidebar.

Only after M1–M10 pass should hosted streaming be described as working.
Repeat steps 3–10 against the production project later, with fresh eyes.
