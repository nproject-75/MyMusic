# MyMusic cloud setup (owner-public library)

This sets up the hybrid cloud model:

- **You (the owner)** log in with an email magic link (Settings → Owner login)
  and are the only account allowed to write.
- **Visitors need no account.** They can read/stream the public catalogue.
- A visitor's own imported songs always stay in that device's IndexedDB.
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

## 2. Run the schema (SQL editor)

1. Open **SQL Editor → New query**.
2. Paste the whole of [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql)
   and click **Run**. It is safe to re-run.
3. The script creates:
   - table `public.cloud_tracks`
     (`id, title, artist, album, year, genre, duration, fingerprint,
     file_size, storage_path, artwork_path, created_at`),
   - public-read RLS on it (writes need `app_metadata.role = 'owner'`),
   - a **public-read** Storage bucket `music` with a 50 MiB per-file cap
     and audio-only MIME types; write/delete are owner-role only.

This is the only migration the public-catalogue model uses — the legacy
private-sharing migrations (`20261223*.sql`) were removed from this branch
and are archived on `archive/v2-friends-system` (see
[docs/v2/salvage-map.md](v2/salvage-map.md)). Do not apply them to the same
project: they define a conflicting private-bucket model.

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
