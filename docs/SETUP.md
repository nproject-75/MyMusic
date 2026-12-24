# MyMusic cloud setup (owner-public library)

This sets up the hybrid cloud model:

- **You (the owner)** log in with an email magic link (Settings → Owner login)
  and are the only account allowed to write.
- **Visitors need no account.** They can read/stream the public catalogue.
- A visitor's own imported songs always stay in that device's IndexedDB.
- **Optional friend accounts:** visitors may also sign up (email + password)
  to sync their own likes/playlists/history across devices and use the
  social layer (usernames, friend requests, profiles). Friend data lives in
  own-rows tables under RLS — the public catalogue model is unchanged, and
  signing up is never required to listen.
- With no Supabase config at all, the app is fully local/offline (V1).

> Security model in one line: the anon key is public by design and Row
> Level Security is the boundary — `cloud_tracks` is readable by everyone,
> writable only when your JWT has `app_metadata.role = 'owner'`. Never put
> a service-role key in the app, `.env.local`, or GitHub (except as a
> server-side secret outside client code).

## 1. Create the Supabase project

1. Supabase Dashboard → **New project** (a separate staging project is
   recommended; the free plan is fine).
2. Wait until the project finishes provisioning, then open it.

## 2. Run the schema (one paste)

The schema ships as five idempotent files in `supabase/migrations/`, and
everything can be applied in **one paste**:

- **Easiest (recommended):** paste the whole of
  [`scripts/staging/bootstrap.sql`](../scripts/staging/bootstrap.sql) into
  **SQL Editor → New query → Run**. It applies, in order:

  1. `0001_init.sql` — `public.cloud_tracks` catalogue (public-read,
     owner-role writes), its RLS policies and indexes.
  2. `0001_storage.sql` — the public `music` bucket (50 MiB cap, audio
     MIME allowlist) + its 4 `storage.objects` policies.
  3. `0002_friend_accounts.sql` — friend-account tables (profiles,
     `user_favorites`, `user_playlists`, `listening_history`,
     `friendships`, `friend_requests`, `blocks`), the profile trigger,
     `respond_request` / `delete_my_account()` RPCs. Anon has no grants
     or policies on any of these.
  4. `0002_storage.sql` — the **private** `avatars` bucket + its 4
     policies (authenticated read; writes only under your `<uid>/…`
     prefix).
  5. `0003_friend_social.sql` — `search_users_by_username`,
     `cancel_friend_request`, `friend_play_count` RPCs (EXECUTE revoked
     from anon/public).

- **Or apply the five files individually, in the same order.** Each file
  is safe to re-run — including after a failed or partial earlier apply
  (`create table if not exists`, `drop policy if exists` before every
  `create policy`, bucket upserts, `create or replace function`).

> **Storage gotcha (why the split?):** `storage.buckets` /
> `storage.objects` are owned by `supabase_storage_admin`. The SQL
> Editor runs as `postgres`, which cannot `CREATE POLICY` on
> `storage.objects` (error 42501). The two `*_storage.sql` files
> therefore run their DDL inside a guarded DO block that attempts
> `set local role supabase_storage_admin` first. If your role cannot
> switch, the block raises a **NOTICE** with the exact fallback steps
> and the rest of the migration still applies — nothing aborts.

**Storage-UI fallback (only if a storage NOTICE appears):**

1. **Storage → New bucket** → `music`: **Public bucket ON**, file size
   limit `52428800` (50 MiB), allowed MIME types `audio/mpeg, audio/mp4,
   audio/x-m4a, audio/aac, audio/wav, audio/x-wav, audio/ogg,
   audio/opus, audio/flac, audio/x-flac, audio/webm, audio/aiff,
   audio/x-aiff`.
2. **Storage → Policies** (`storage.objects`) → add `music_public_read`
   (SELECT, to anon + authenticated, `bucket_id = 'music'`) and
   `music_owner_insert` / `music_owner_update` / `music_owner_delete`
   (authenticated, `app_metadata.role = 'owner'` gates — exact
   expressions in `0001_storage.sql`).
3. **Storage → New bucket** → `avatars`: **Public bucket OFF**.
4. Add `avatars_select_authenticated` (SELECT, authenticated,
   `bucket_id = 'avatars'`) and `avatars_insert_own_prefix` /
   `avatars_update_own_prefix` / `avatars_delete_own_prefix`
   (authenticated, own-`<uid>/` prefix — exact expressions in
   `0002_storage.sql`).

**Verify (always do this):** paste
[`scripts/staging/verify.sql`](../scripts/staging/verify.sql) into the
SQL Editor. Every row must say `ok` — it checks tables, RLS switches,
policy counts, bucket flags/limits, and anon-denial privileges. Fix any
`FAIL` row via the steps above and re-run verify (and bootstrap — it is
idempotent). Note: the Storage UI appends a unique suffix to policy names
(e.g. `music_public_read 1q2q05_0`); `verify.sql` matches storage policies
semantically — name prefix + command + roles + normalized expression — so
suffixed names pass as long as the definitions are right.

Do not apply the legacy private-sharing migrations (`20261223*.sql`) to
the same project: they were removed from this branch, are archived on
`archive/v2-friends-system` (see [docs/v2/salvage-map.md](v2/salvage-map.md)),
and define a conflicting private-bucket model.

## 3. Make yourself the owner

1. **Authentication → Users → Add user**: enter your email (and a password
   if asked) and confirm. This creates your auth user.
2. Open that user and set its **App metadata** to:

   ```json
   { "role": "owner" }
   ```

   (`app_metadata` can only be changed from the Dashboard/service side —
   users cannot set it themselves, which is what makes the RLS check safe.)

   SQL alternative (run in the SQL Editor):

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
     || '{"role":"owner"}'::jsonb
   where email = 'you@example.com';
   ```

3. **Sign out and back in** afterwards (magic link below) so your session
   JWT picks up the new `app_metadata.role` claim. Until then the app
   correctly treats you as a non-owner.

## 4. Point the app at the project

Get these two values from **Settings → API** in your project:

- **Project URL** — `https://<project-ref>.supabase.co`
- **anon public key**

Never use the `service_role` key here.

Either paste them into **MyMusic → Settings → “Supabase project (this
device)”**, or create `.env.local` from `.env.example` and restart
`npm run dev`:

```bash
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-public-key>
```

## 5. Owner login in the app

1. In MyMusic go to **Settings → Owner login** (deliberately discreet —
   visitors never see login prompts anywhere in the main UI).
2. Enter the owner email and click **Send magic link**.
3. Open the email link; you land back in Settings with owner status shown.
   Use **Log out** there to end the owner session.

Add your app origins under **Authentication → URL Configuration** redirect
URLs so magic links work everywhere, e.g.:

```text
http://localhost:5173/**
https://<your-deployed-origin>/**
https://tauri.localhost/**
capacitor://localhost/**
```

## 6. Verify

- Visitors (signed out) see the cloud songs merged into the unified
  **All Songs** list (look for the cloud badge) once rows exist — no
  account or prompt. The **Cloud** source filter isolates them.
- Anonymous read check (optional, from a terminal):

  ```bash
  curl "$VITE_SUPABASE_URL/rest/v1/cloud_tracks?select=id,title,created_at&order=created_at.desc" \
    -H "apikey: $VITE_SUPABASE_ANON_KEY" \
    -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY"
  ```

  An empty project returns `[]` (success), not an error.
- The bucket is public-read and the catalogue is public by design: only
  put songs here that you are happy for anyone with the link to stream.
  Object paths are unguessable UUIDs, but they are listed on purpose via
  the public catalogue — do not store private songs in this bucket.
- Schema check: run `scripts/staging/verify.sql` (§2) — all rows `ok`.
- Friend smoke check: sign up at `/signup` with a username, like a cloud
  song, then sign in from a second browser profile — the like should
  appear (sync). Full manual script: [docs/STAGING.md](STAGING.md).

## 7. Environment variables

| Variable | Required | Where it comes from |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | only for cloud mode | Project URL (Settings → API), e.g. `https://<ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | only for cloud mode | **anon public** key (Settings → API) — never the service-role key |
| — | — | Owner detection has **no env fallback**: only the server-set JWT claim `app_metadata.role = 'owner'` counts (fail-closed; `user_metadata` never grants owner). RLS remains the real boundary. |

Resolution order per field (highest first): runtime injection
(`window.__MYMUSIC_ENV__`, used by the Tauri shell) → values saved under
MyMusic → Settings → “Supabase project (this device)” → build-time
`VITE_SUPABASE_*` env vars. Both URL **and** anon key are required for
cloud mode; with either missing the app simply runs fully local.

Free-plan notes: the project gates the free tier well for a personal
catalogue, but inactive projects pause — a paused project surfaces as a
readable “cloud unavailable or paused” message in the app, never a crash.
Keep the 50 MiB per-file cap in mind (enforced client-side and by the
bucket).

## 8. Deploy to Vercel

1. Push the repo to GitHub and import it in
   [Vercel](https://vercel.com/new) (framework preset: **Vite**).
2. Build settings auto-detect, but confirm: **Build Command**
   `npm run build`, **Output Directory** `dist`, **Install Command**
   `npm ci`.
3. Add the env vars from §7 under **Settings → Environment Variables**
   (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) for Production
   (and Preview if wanted).
4. In Supabase → **Authentication → URL Configuration**, add your Vercel
   origin (e.g. `https://your-app.vercel.app/**`) to the redirect URLs
   so owner magic links land back in the app.
5. Deploy. The SPA needs no rewrite rules: `vite-plugin-pwa`’s service
   worker serves the precached shell for navigations (offline included).
   If you ever serve `dist/` without the SW, add a catch-all rewrite to
   `/index.html` yourself.

> **Note (this repo's deployment):** a stray duplicate Vercel project named
> `mymusic` may exist under a different team/workspace. It is not linked to
> this repository and can be safely deleted. The canonical project is
> **`my-music`** (git-linked to this repo, production branch `main`) — it is
> the one serving the live app.

### Custom domain (optional)

Serving the app from your own domain instead of `*.vercel.app` touches
two places — Vercel (DNS) and Supabase (Auth). No rebuild is needed and
the env vars from §7 do not change.

1. In Vercel, open the **`my-music`** project → **Settings → Domains →
   Add**, enter your domain (e.g. `music.example.com` or `example.com`)
   and assign it to production (`main`).
2. Add the DNS record Vercel shows you, at your registrar/DNS host:
   - subdomain such as `music.example.com`: `CNAME` → `cname.vercel-dns.com`
   - apex domain such as `example.com`: `A` → `76.76.21.21`

   Wait until Vercel reports the domain as verified/valid (DNS
   propagation can take minutes to a few hours).
3. In the **production** Supabase project → **Authentication → URL
   Configuration**:
   - **Site URL**: `https://<your-domain>`
   - **Redirect URLs**: add `https://<your-domain>/**` (keep the existing
     `*.vercel.app/**` entries, and `http://localhost:5173/**` for local dev)
4. Done — owner magic links and friend sign-ups now land on the custom
   domain. The `*.vercel.app` production URL keeps working as well,
   since it stays assigned to the same Vercel project.

## 9. Deploy to Netlify

1. Import the repo in [Netlify](https://app.netlify.com/start)
   (**Add new site → Import an existing project**).
2. Build settings: **Build command** `npm run build`,
   **Publish directory** `dist`.
3. Add the env vars from §7 under **Site configuration → Environment
   variables**.
4. Add a `public/_redirects` file with a single line so deep links and
   reloads serve the SPA shell:

   ```text
   /*    /index.html   200
   ```

   (With the service worker active this is only a fallback for first
   loads and non-SW clients.)
5. Add your Netlify origin (`https://your-site.netlify.app/**`) to the
   Supabase redirect URLs (§8.4), then deploy.

## 10. Troubleshooting

- **“Cloud library couldn’t be loaded” banner** — project paused,
  wrong URL/key, or offline. The local (device) library keeps working;
  check §7 values and the project status in the Supabase Dashboard.
- **Owner controls never appear** — you are not signed in as the owner,
  or your JWT predates the `app_metadata` change. Sign out/in again
  (step 3.3). Owner detection is fail-closed on that JWT claim only —
  no env var or email match grants it.
- **Magic link opens the site but owner login doesn’t complete** — the
  origin is missing from Authentication → URL Configuration redirect
  URLs (§5 / §8.4).
- **Uploads denied** — expected for non-owners by design (RLS). For the
  owner, confirm `app_metadata.role = 'owner'` on the auth user and that
  the session is fresh.
- **Friend sign-up / password reset emails never arrive, or land on a
  blank page** — check **Authentication → Providers → Email** (confirmations
  on/off as intended) and that your origin is in the redirect URLs (§5);
  reset links must land on `/update-password`.
- **42501 “must be owner of table objects” while applying SQL** — the
  storage layer needs `supabase_storage_admin` (see §2). Re-run via
  `bootstrap.sql` (its guarded DO blocks handle this or print the exact
  Storage-UI steps), finish those steps in **Storage → Policies**, then
  confirm with `verify.sql`. The table/RPC layers are unaffected.
- **Signed in but likes don't sync** — sync is pausable per device:
  Settings → Account, or the avatar menu footer. Also confirm the project
  isn't paused (§7) and that 0002 was applied (friends tables exist).
