# MyMusic V2 — staging verification checklist (gate for merging PR #3)

> **PR #3 must not be merged until every item below is checked.** This
> checklist maps `docs/v2/phase2-architecture.md` §7 to verifiable steps
> for a **separate staging Supabase project**. Never run it against the
> production project. Placeholders only — never commit real keys/tokens.

## ⚡ Quickstart — the 2 commands (CachyOS/Linux, staging)

```bash
# 1) Bootstrap the staging project (link + migrations 01–08 + function
#    deploy + ALLOWED_ORIGINS + .env.local). Idempotent; add --dry-run
#    to preview. Needs: supabase CLI installed + logged in.
BOOTSTRAP_CONFIRM_STAGING=1 \
SUPABASE_PROJECT_REF=<staging-ref> \
STAGING_ANON_KEY=<staging-anon-key> \
WEB_ORIGIN=https://<your-app-origin> \
  ./scripts/bootstrap-staging.sh

# 2) Launch the AppImage in Cloud V2 mode (or: open app -> Settings ->
#    paste the same two values under "Supabase project (this device)").
MYMUSIC_SUPABASE_URL="https://<staging-ref>.supabase.co" \
MYMUSIC_SUPABASE_ANON_KEY="<staging-anon-key>" \
  ./MyMusic*.AppImage
```

Then confirm the sidebar badge says **Cloud V2 Mode** and work through
M1–M10 below. Fresh V2-baked artifacts: see "Fresh V2 test build" in
`docs/v2/packaging.md` (repo Variables or dispatch inputs).

Helper artifacts:

- `scripts/bootstrap-staging.sh` — one-command staging bootstrap above.
- `scripts/staging/verify.sql` — read-only queries for the SQL Editor
  (or `psql <staging-url>`), each with its expected result inline.
- `scripts/verify-staging.sh` — local pre-flight (migration files present,
  `.env.local` vars set, Edge Function reachability **if** you export
  `STAGING_URL`/`STAGING_ANON_KEY`/`ALLOWED_ORIGIN`).

## A. §7 deployment steps (verify in order)

- [ ] **A1** New *staging* project created (separate ref from production);
      URL + anon key noted from Settings → API. Service-role key nowhere
      in the repo, chat, or frontend env.
- [ ] **A2** `supabase/config.toml` still `project_id = "mymusic-v2"`, no
      hosted `project_ref`; link (if CLI) targets the **staging** ref only.
- [ ] **A3** Migrations **01–08** applied in filename order with zero
      errors (CLI `db push` or SQL Editor, one file at a time).
- [ ] **A4** `verify.sql` §1: buckets `music` (private, 52428800) and
      `avatars` (private, 2097152) correct.
- [ ] **A5** `verify.sql` §2: policy count = **45**; RLS enabled on all
      public + storage objects tables.
- [ ] **A6** `verify.sql` §3: `app_config` = personal `209715200`,
      max file `52428800`, provider limit `1073741824` (FREE values).
- [ ] **A7** `verify.sql` §4: `authenticated` has **no** EXECUTE on
      `expire_stale_reservations()` (S6), **has** EXECUTE on
      `delete_my_account()`, `reserve_storage`, `release_reservation`.
- [ ] **A8** Auth: Email provider on, **Confirm email ON**; Site URL +
      Redirect URLs include dev (`http://localhost:5173/**`) and prod
      app origin. Confirmation email actually arrives (M1).
- [ ] **A9** `playback-url` deployed; secrets present (platform-injected
      `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY`) plus
      your `ALLOWED_ORIGINS=https://<your-app-origin>` (+ native shell
      origins are built into the function — see packaging doc).
- [ ] **A10** `.env.local` (git-ignored) has only `VITE_SUPABASE_URL` +
      `VITE_SUPABASE_ANON_KEY` (staging values); app **rebuilt** after
      setting them (Vite bakes env at build time).
- [ ] **A11** `./scripts/verify-staging.sh` passes locally.
- [ ] **A12** Optional curl smoke (§7 step 10): valid token+trackId → 200
      `expiresIn: 60`; no token → 401; revoked track → 403.

## B. Manual two-account script M1–M10 (all manual — hosted behaviour)

Accounts **A** and **B** in separate browsers/incognito. Record date +
tester initials per row; attach failure notes/screenshots to PR #3.

- [ ] **M1 Signup/username** — A: `aria_music` confirm → profile shows it.
      B claiming `aria_music` → generated fallback visible (known B3 UX).
- [ ] **M2 RLS spot-check** — stranger B opens A's friend profile URL →
      unavailable (validates S12 on hosted).
- [ ] **M3 Upload path** — small MP3 uploads end-to-end (validates S10
      `metadata.size` + S11 XHR headers on hosted Storage).
- [ ] **M4 Cancel/retry/orphans** — cancel mid-upload (quota unchanged),
      retry succeeds; planted orphan found + deleted by cleanup scan.
- [ ] **M5 Quota/size** — >50 MB file rejected pre-upload with the
      configured-limit message (validates B5 against staging config).
- [ ] **M6 Streaming** — B plays shared song past 60s (refresh keeps
      position), seeks, queue/shuffle/repeat across local+cloud.
- [ ] **M7 Revocation** — revoke while B plays: finishes ≤60s, replay
      fails "no longer available"; A unaffected.
- [ ] **M8 Friends lifecycle** — request/reject/re-request/accept/block
      (access + search cut immediately)/unblock (not re-friended).
- [ ] **M9 Avatars** — ≤2 MiB image works; oversize rejected; bucket private.
- [ ] **M10 V1 offline regression** — env removed/domain blocked: local
      library, import, queue, playlists intact; no Cloud nav section.

## C. New flows (password reset / account deletion)

- [ ] **C1** Login → "Forgot password?" → reset email arrives → link lands
      on `/update-password` → new password set → sign in with it works.
- [ ] **C2** Profile → danger zone: type `DELETE` → account + profile +
      tracks/shares gone; A appears nowhere in B's friends/search;
      B's shares *from* A stop playing. (Storage byte reaping is a
      documented follow-up — DB rows/quotas are consistent immediately.)
- [ ] **C3** Wrong confirmation text does not delete; Escaping/cancelling
      leaves the account intact.

## D. Sign-off

- [ ] All A/B/C boxes pass, or failures are filed AND fixed before merge.
- [ ] Tester/date: ____________  Staging ref last-4: _______

Only then: merge PR #3, repeat A–C against production with fresh eyes.

## E. Copy-paste commands (CLI path — fill placeholders, staging only)

```bash
# E1. Link ONLY the staging project (check config.toml has no ref after)
supabase link --project-ref <staging-ref>

# E2. Apply migrations 01–08 in filename order
supabase db push
# (SQL Editor alternative: open each supabase/migrations/202612231200*.sql
#  file in order, paste whole file, Run, confirm no errors, next file.)

# E3. Edge Function: deploy + set the WEB origin allowlist secret.
#     Native shell origins (tauri.localhost, capacitor://localhost,
#     https://localhost) are built into the function — do NOT add them here.
supabase functions deploy playback-url
supabase secrets set ALLOWED_ORIGINS="https://<your-app-origin>"
supabase secrets list   # names only — confirms presence, never values

# E4. Verify SQL (needs the staging Postgres connection string from
#     Dashboard -> Project Settings -> Database; or paste the file into
#     the SQL Editor instead):
psql "<staging-connection-string>" -f scripts/staging/verify.sql
#     Expect: 2 private buckets, 45 policies, FREE app_config values,
#     authenticated_can_expire_directly = false.

# E5. Local pre-flight + live function probe (anon key is public-by-design;
#     do not export the service-role key anywhere):
export STAGING_URL="https://<staging-ref>.supabase.co"
export STAGING_ANON_KEY="<staging-anon-key>"
export ALLOWED_ORIGIN="https://<your-app-origin>"
./scripts/verify-staging.sh
```

**Auth redirect URLs** (Dashboard → Authentication → URL Configuration;
Site URL = `https://<your-app-origin>`), add all that apply:

```text
http://localhost:5173/**
https://<your-app-origin>/**
https://tauri.localhost/update-password
http://tauri.localhost/update-password
capacitor://localhost/update-password
https://localhost/update-password
```

## F. Launching the Linux AppImage in Cloud V2 mode (CachyOS verified path)

The CI AppImage is built **without** repo Variables by default, so it
boots in Offline V1 mode. Point it at staging at launch time — no
rebuild needed (Tauri `lib.rs` injects `MYMUSIC_SUPABASE_*` env into
`window.__MYMUSIC_ENV__`; the app re-resolves and switches to V2):

```bash
chmod +x ./MyMusic*.AppImage        # once, after download
MYMUSIC_SUPABASE_URL="https://<staging-ref>.supabase.co" \
MYMUSIC_SUPABASE_ANON_KEY="<staging-anon-key>" \
  ./MyMusic*.AppImage
```

Or via the wrapper script (reads `.env.local` `VITE_SUPABASE_*` values
if the `MYMUSIC_*` vars are unset; key is never printed):

```bash
./scripts/run-appimage-v2.sh ~/Downloads/MyMusic_x64.AppImage
```

**Verify V2 activated:** sidebar badge must read **Cloud V2 Mode**
(Settings → cloud card shows the exact config source). If it still says
Offline V1 Fallback, the card names the missing piece — URL and/or anon
key. The login screen then appears under the Cloud nav section.

Optional desktop launcher (`~/.local/share/applications/mymusic-v2.desktop`,
edit the two values + path):

```ini
[Desktop Entry]
Type=Application
Name=MyMusic (Cloud V2)
Exec=env MYMUSIC_SUPABASE_URL=https://<staging-ref>.supabase.co MYMUSIC_SUPABASE_ANON_KEY=<staging-anon-key> /home/<you>/Downloads/MyMusic_x64.AppImage
Icon=multimedia-audio-player
Categories=AudioVideo;Player;
Terminal=false
```
