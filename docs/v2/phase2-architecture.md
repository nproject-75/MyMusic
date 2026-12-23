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

- Database suite (`tests/database/run.sh`): **23/23** — Phase 1 checks
  plus the friends scenario (usernames, search gating, request
  lifecycle incl. third-party/sender response denial, block severance,
  all-friends vs selected-friend reads, unfriend revocation, avatars
  bucket, reservation refresh).
- Frontend: 20 cloud unit/service tests (adapter, username rules, upload
  queue reducer, XHR orchestration incl. reserve-release-on-failure and
  provider-capacity short-circuit, signed-URL cache/minting incl. revoked
  mint denial), 3 auth UI tests (session/profile loading, route guard
  redirect/allow).
- Regression: full `npm test` (104 tests incl. untouched V1 suites),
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

## 7. Going live later (your steps, when you choose)

1. Apply migrations 01–06 to the hosted project (CLI `supabase db push`
   or SQL editor in filename order).
2. Dashboard → Authentication: keep email confirmations as desired;
   note signup now collects `username`/`display_name` metadata.
3. Deploy the function: `supabase functions deploy playback-url`
   (service-role key is injected by the platform — never put it in
   frontend env).
4. Verify bucket `avatars` is private/2 MiB and `music` is private/50 MiB.
5. Create `.env.local` from `.env.example` with the project URL + **anon**
   key only, rebuild, and run through: signup → friend request → upload →
   share → play as the friend → revoke → confirm playback minting fails.
