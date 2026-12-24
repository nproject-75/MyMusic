# MyMusic staging test script

Manual acceptance script for a staging deployment. Run top to bottom on a
clean Supabase project with `0001` + `0002` + `0003` applied (see
[SETUP.md](SETUP.md)) and the app pointed at it (Settings → “Supabase
project”, or env vars). Two browser profiles are enough: call them
**Browser A** (primary) and **Browser B** (second device simulation).
Use disposable email addresses for friend accounts.

## Preconditions

- [ ] `scripts/staging/bootstrap.sql` applied (one paste, §2 of
      [SETUP.md](SETUP.md) — or some other agent/Management-API run of the
      five migrations in order). Storage NOTICE fallbacks, if any, completed
      in Dashboard → Storage.
- [ ] `scripts/staging/verify.sql` pasted after applying: **every row
      `ok`** (tables, RLS, policy counts, bucket flags, anon denials).
- [ ] Owner auth user exists with `app_metadata.role = 'owner'`.
- [ ] App origins (staging URL) added to Authentication → URL Configuration
      redirect URLs.
- [ ] At least one song already in the cloud catalogue (Browser A, owner
      upload — see O1 if empty).

## V1 — Visitor streams without login

1. Open the staging URL in a private/incognito window (Browser B). Do not
   sign in.
2. Confirm: the cloud catalogue is visible in **All Songs** with cloud
   badges; no login wall, banner, or blocking prompt anywhere.
3. Play a cloud song end-to-end. Like it and add it to a new playlist.
4. Reload the page: playback still works; the like/playlist are still
   there (device IndexedDB).
5. Open the TopBar avatar slot: it shows the discreet “sign in” affordance
   only — no account UI forced on the visitor.

**Expected:** full listen/browse experience with zero account interaction.

## F1 — Friend likes a cloud song → visible after login elsewhere

1. In Browser A, sign up at `/signup` (username `stagingfriend`, password),
   confirm email if required, sign in.
   Confirm the first-login sync toast route works without errors.
2. Like a cloud song (note which one) and create a playlist containing it.
3. Wait a few seconds (sync push is debounced ~2 s), note the “Synced”
   status in the avatar menu footer.
4. In Browser B, sign in with the same credentials.
5. Confirm: the like is present on the cloud song, and the playlist exists
   with the song inside. No import step needed.

**Expected:** likes/playlists merge across browsers for the same account;
toasts/errors are human-readable (and silent when everything works).

## F2 — Playlist sync (edit propagates both ways)

1. Browser A: rename that playlist and add a second cloud song to it.
2. Browser B (already signed in): click into the playlist, then reload or
   wait for the next automatic pull (focus change or ~5 min; switching
   tabs away/back triggers one immediately).
3. Confirm: new name + both songs present. Repeat in reverse (edit in
   Browser B, check Browser A) — the newer edit wins.
4. Browser B: delete the playlist. Browser A: reload — the playlist is
   gone (tombstone), not resurrected.

**Expected:** last-write-wins by playlist, tombstoned deletes stay deleted.

## F3 — Local import stays device-only

1. In Browser A (signed in as friend), import a small audio file via
   **Import**. It appears in the library as a local song.
2. Check Settings → Sharing: the import is listed under “This device”,
   not “Shared cloud”.
3. In Browser B (same account, signed in): confirm the imported song does
   **not** appear. It must never be uploaded — local files/blobs never
   leave the browser.
4. In Browser B, import the same file: it appears locally there too, and
   would dedupe against the cloud copy by fingerprint if one existed.

**Expected:** imports are per-device IndexedDB only, in every account mode.

## O1 — Owner upload/delete

1. Browser A: Settings → **Owner login**, send yourself a magic link,
   sign in. Confirm owner status is shown in Settings.
2. Upload a small MP3 via **Import** choosing the cloud destination
   (≤ 50 MiB). Confirm progress reaches 100 % and the song appears in
   All Songs with a cloud badge.
3. Browser B (signed out): reload — the song is visible and plays.
  storage path can be fetched anonymously (public bucket by design).
4. Browser A: delete the song from the catalogue. Confirm it disappears
   for Browser B on reload and the storage object is gone
   (Supabase Dashboard → Storage → `music` bucket).
5. Sign out (Settings/avatar menu). Confirm owner controls vanish and
   the signed-out catalogue remains fully browsable.

**Expected:** only the `role=owner` account can write/delete; visitors see
changes immediately; sign-out downgrades cleanly to the visitor experience.

## A1 — Account deletion cascades

1. Browser A: create a throwaway friend account `todelete1`. Like a cloud
   song, create a playlist, send a friend request to `stagingfriend`
   (Browser B), upload an avatar (Profile → choose image).
2. Settings → Account → **Delete account**, confirm.
   (Fallback check: `select delete_my_account();` in the SQL editor while
   signed in as that user produces the same result — the RPC is
   self-only and takes no target parameter.)
3. Supabase Dashboard → SQL Editor:
   - `select count(*) from public.profiles where username = 'todelete1';`
     → 0
   - favorites/playlists/history rows for that user → 0
   - friendships + friend_requests involving the user → 0
   - Storage → `avatars` bucket: no `<uid>/…` objects remain.
4. Browser B: the pending request from `todelete1` is gone; signing in
   with the deleted credentials fails cleanly (humanized error, no crash).

**Expected:** deletion is complete and self-service only — one user can
never delete another's data (anon EXECUTE on every RPC is revoked).

## Social spot-checks (optional, ~3 min)

- `/friends`: search `staging` (≥ 2 chars) → `stagingfriend` appears with
  the correct relationship state; a 1-character query never hits the RPC.
- Send → badge appears on the recipient's avatar; accept → both show in
  each other's Friends list. Cancel an outgoing request → it disappears.
- Open the friend's profile (`/friends/<id>`): public info visible; play
  count visible **only** while friends.

## Sign-off

| Scenario | Result (pass/fail) | Notes |
| --- | --- | --- |
| V1 visitor streaming | | |
| F1 like sync across browsers | | |
| F2 playlist sync + tombstone | | |
| F3 device-only imports | | |
| O1 owner upload/delete | | |
| A1 deletion cascade | | |
| Social spot-checks (optional) | | |

Date: __________  Tester: __________  Staging URL: ____________________
