# MyMusic cloud setup (owner-public library)

This sets up the simple Phase 2 model:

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

Do not also apply the legacy `20261223*.sql` private-sharing migrations to
this project — this file is the standalone model for it.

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

- Visitors (signed out) see the read-only **Cloud library** section on the
  All Songs page once rows exist — no account or prompt.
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
