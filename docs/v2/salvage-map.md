# Salvage map — Architecture A (friends system), archived for later porting

**Decision (2026-12-23):** Architecture **B** — the owner-public cloud
library with anonymous visitors and device-only local imports — is the
core and single source of truth on this branch. Architecture **A**
(private per-user accounts, friendships, sharing, quotas) is **optional
friend accounts** to be added in later prompts. Login must **never** be
required to listen: anonymous streaming of the public catalogue stays.

All A code below was removed from this branch and is preserved intact on
the archive branch:

```text
archive/v2-friends-system   (tip at time of archival: dba6414)
```

Retrieve any file with e.g. `git show archive/v2-friends-system:<path>`.

## Files worth porting later (in rough dependency order)

### 1. Auth + account pages
- `src/state/AuthProvider.tsx` — full version with `signUp` (username +
  display name), password `signIn`, `resetPassword`, `updatePassword`,
  `deleteAccount`, and profile loading. **Note:** this branch keeps a
  slimmed AuthProvider (session + magic-link `signInWithOtp` + `signOut`)
  because B's owner login needs it; porting A means *extending* it, not
  reverting to the archived file wholesale.
- `src/pages/LoginPage.tsx`, `src/pages/SignupPage.tsx`,
  `src/pages/ForgotPasswordPage.tsx`, `src/pages/UpdatePasswordPage.tsx`
- `src/components/cloud/AuthGuards.tsx` (`RequireAuth` route guard)

### 2. Profiles & usernames
- `src/lib/cloud/profileService.ts` — profile fetch/update, avatar
  upload (`MAX_AVATAR_BYTES`), avatar/thumbnail URLs
- `src/lib/cloud/username.ts` — `validateUsername` rules
- `src/components/cloud/AvatarImage.tsx`
- `src/pages/ProfilePage.tsx`

### 3. Friendships, requests, blocks
- `src/lib/cloud/friendsService.ts` — `listFriends`, `sendFriendRequest`,
  `blockUser`/`unblockUser`, `getProfile`, search by username
- `src/pages/FriendsPage.tsx`, `src/pages/FriendProfilePage.tsx`
- Migrations `20261223120001_profiles_and_groups.sql` (profiles/groups
  tables; note `is_platform_admin` there is operational-only and grants
  no RLS access) and `20261223120006_friends_and_sharing.sql`
  (friendships, friend_requests, blocks, `friend_song_access`,
  `respond_to_friend_request` RPC, `search_users_by_username`)

### 4. Sharing + groups
- `src/lib/cloud/sharingService.ts` — visible/shares logic, group
  shares (`shareToGroup`), friend visibility, orphan cleanup,
  `getQuotaSummary`, legacy play logging. (Its one B-relevant export,
  `listPublicCloudTracks`, was moved to
  `src/lib/cloud/publicCatalogueService.ts` on this branch.)
- `src/components/cloud/ShareDialog.tsx`
- `src/pages/SharedWithMePage.tsx`, `src/pages/MyUploadsPage.tsx`
- Migrations `20261223120002_tracks_and_sharing.sql` (private `tracks`,
  `can_read_track`, groups + `group_song_access`) and
  `20261223120003_favorites_and_listening_history.sql` (cloud-side
  favorites/history tables — B keeps likes device-local instead)

### 5. Quotas & reservations
- Migration `20261223120004_app_config_and_quotas.sql` (`app_config`,
  `quota_counters`, `storage_reservations`, reserve/expire RPCs) and
  `20261223120007_revoke_expire_stale_reservations.sql` (security fix
  S6 — keep that lesson if reservations ever return)
- A-parts of `src/lib/cloud/uploadService.ts`: `fetchServerMaxFileBytes`,
  `releaseReservation`, `uploadCloudTrack`, `updateMyTrackMetadata`,
  `extractUploadMetadata`, `fileSizeLimitError`. (B keeps only
  `friendlyUploadError` + `uploadViaXhr` from that file.)
- `src/components/cloud/uploadQueue.ts` (in `src/lib/cloud/`), the
  `UploadManager` component (`src/components/cloud/UploadManager.tsx`),
  and `src/pages/UploadPage.tsx`

### 6. Private bucket & signed-URL streaming
- Migration `20261223120005_private_music_bucket.sql` (authenticated-only
  `music` bucket policies — conflicts with B's public bucket; porting A
  means a *second, private* bucket, not touching B's)
- `supabase/functions/playback-url/` — Edge Function minting signed
  URLs (CORS allowlist fix S5 included)
- `src/lib/cloud/streamingService.ts` (`mintPlaybackUrl`,
  `getPlaybackUrl`), `src/lib/cloud/signedUrlCache.ts`
- Legacy row types/adapters in `src/lib/cloud/types.ts`
  (`CloudTrackRow`, `SharedTrackRow`, …) and `cloudRowToTrack` in
  `src/lib/cloud/adapter.ts`; the `ownRows`/`sharedRows`/`tracksById`/
  `toggleFavorite`/`logCloudPlay` machinery in the archived
  `CloudProvider.tsx`

### 7. Account deletion
- Migration `20261223120008_delete_my_account.sql`
  (`delete_my_account()` RPC; anon execution denied by design)

### 8. Config & ops (already partly in B — check before porting)
- **Runtime config injection** (`window.__MYMUSIC_ENV__` > Settings
  localStorage > `VITE_SUPABASE_*`, Tauri `MYMUSIC_SUPABASE_*` env
  bridge in `src/lib/supabase.ts`): **kept in B** because the Tauri
  shell uses it. The archived branch has the same mechanism; no port
  needed unless A adds new variables.
- `tests/database/run_local_tests.py` (+ `run.sh`, `last-run.json`) —
  the behavioural A suite (23/23 at archival). B's suite is
  `tests/database/test_cloud_rls.py` (kept, credential-free) sharing the
  same `harness.sql` stubs.
- `tests/v2-phase1-schema.test.ts`, `tests/v2-phase2-schema.test.ts`,
  `tests/cloud-auth.test.tsx`, `.github/workflows/v2-phase1-db.yml`,
  `scripts/staging/`, `scripts/verify-staging.sh`,
  `docs/v2/phase1-*.md`, `docs/v2/phase2-*.md`,
  `docs/v2/staging-checklist.md` — A-era tests/CI/docs; salvage when
  porting the matching feature.
- `src/lib/cloud/client.ts` helpers used only by A (check imports
  before deleting anything else from it).

## Porting principles (when A returns)

1. **Anonymous listening is inviolable.** Friend accounts are additive:
   visitors keep streaming the public catalogue with no prompt.
2. **B stays the source of truth** for the public catalogue
   (`0001_init.sql`, public `music` bucket, `cloud_tracks`, unified
   TrackRef library, `UploadDialog` destination toggle). A features
   land *alongside* (second private bucket, extra tables/policies),
   never by weakening B's RLS.
3. **Re-run the denial proofs** after porting: extend
   `tests/database/test_cloud_rls.py` (or restore `run_local_tests.py`)
   so anon still cannot write anywhere, and non-owners still cannot
   write the public catalogue/storage.
4. **No service-role keys in client code**, ever; owner authority is
   `(auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'` for B and the
   per-user `auth.uid()` checks for A tables.
