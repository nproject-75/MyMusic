# Changelog

All notable changes to MyMusic are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Dashboard-safe staging bootstrap** — storage DDL split out of
  `0001_init.sql` / `0002_friend_accounts.sql` into guarded
  `0001_storage.sql` / `0002_storage.sql` (attempt
  `set local role supabase_storage_admin` inside a DO block; on
  insufficient privilege a NOTICE prints the exact Storage-UI fallback
  instead of aborting with 42501). Policy semantics unchanged; all
  migrations idempotent. `scripts/staging/bootstrap.sql` applies
  0001+0002+0003 in one paste, `scripts/staging/verify.sql` proves the
  result row by row. Staging `verify.sql` validates storage policies
  semantically (prefix + command + roles + normalized USING/WITH CHECK),
  so policies created through the Storage UI (which appends a unique
  suffix to names) verify correctly.
- **Friend accounts (optional, `0002_friend_accounts.sql`)** — email +
  password sign-up with username profiles, own-rows sync tables
  (favorites/playlists with tombstones, listening history), friendships,
  friend requests, blocks, a private `avatars` bucket, and self-only
  `delete_my_account()`. Owner detection stays fail-closed on
  `app_metadata.role = 'owner'` (magic link from Settings); anonymous
  visitors keep the exact same experience as before — login is never a
  wall.
- **Offline-first sync (Dexie-first, blobs never leave the device)** —
  likes/playlists/history merge across a friend's devices via canonical
  TrackRefs (`cloud:<uuid>` / `local:<fingerprint>`), 90-day tombstone GC,
  debounced push, focus/5-minute pull, per-device pause, and a first-login
  merge toast. Imported files always stay in device IndexedDB.
- **Friends as a social layer (`0003_friend_social.sql`)** — debounced
  username search RPC (2-char minimum enforced server-side), send/cancel/
  accept/decline requests with optimistic UI and rollback, block/unblock,
  public friend profiles at `/friends/:id` showing a friends-only total
  play count, and an incoming-requests badge on the avatar menu. The cloud
  library remains public — no private sharing.
- **Release hardening** — section-level `ErrorBoundary`s around the
  account/sync UI (a crashing section never white-screens the shell),
  humanized Supabase errors across every auth/social surface, and static
  security-invariant tests asserting anon isolation across 0002/0003,
  private avatars, RPC execute revocations, and anon-key-only client
  config (behavioural RLS proofs remain in the PostgreSQL suite).
- Release-ready repository: rewritten README (hybrid architecture diagram,
  owner-vs-friend feature table, screenshot placeholders, Live Demo badge),
  step-by-step `docs/SETUP.md` incl. Vercel/Netlify deployment, `.env.example`,
  MIT `LICENSE`, `CONTRIBUTING.md`, and this changelog.
- CI now also runs the behavioural PostgreSQL RLS proof
  (`tests/database/test_cloud_rls.py`) as its own job — no credentials needed.

### Changed
- Extended unit coverage: Dexie v2→v3 migration (offlineTracks), merge
  offline-flag propagation, playback-resolver downloaded-audio branch
  (upload rollback was already covered).

## [1.0.0] — Hybrid cloud release

The local-first player gains an optional owner-public cloud catalogue,
unified behind one library.

### Added
- **Owner-public cloud catalogue** on Supabase (`0001_init.sql`):
  `public.cloud_tracks` readable by anon, writable only with
  `app_metadata.role = 'owner'`; public-read `music` storage bucket with
  50 MiB cap and owner-only writes. Owner sign-in via email magic link
  from Settings; visitors never see a login prompt.
- **Owner cloud uploads** with metadata/artwork extraction, fingerprint
  duplicate checks, XHR progress, and rollback cleanup of orphaned
  objects; owner-only deletes (row first, then storage).
- **Unified library** behind canonical TrackRefs (`local:<id>` /
  `cloud:<uuid>`), deduped by fingerprint — local copies win and keep
  working offline. Source filters, badges, and per-device likes/playlists
  for cloud songs.
- **`resolvePlayableUrl` playback resolver** — ref-counted IndexedDB blob
  URLs for local/deduped songs, signed/public URLs with one
  invalidate-and-retry for cloud, source-aware buffering indicator.
- **Friend-side local UX** — "saved on this device only" import microcopy,
  Sharing split in Settings ("This device" vs read-only "Shared cloud"),
  and a one-tap *Share this app* message.
- **Smart offline caching** — custom service worker (`injectManifest`,
  `autoUpdate` preserved): precached app shell, cloud artwork
  stale-while-revalidate under a ~100 MB cap, and per-track
  "Make available offline" downloads into the Cache API under a
  configurable (default 500 MB) LRU cap with progress UI and
  "Offline ready" badges. Uncached cloud songs dim while offline.
- **Hardening pass** — behavioural RLS proof (anon/non-owner denials
  verified against real PostgreSQL), human-readable Supabase error
  mapping (quota/paused/permission/network), pre-flight upload
  validation, section-level error boundaries, debounced search, deduped
  cloud refreshes with a manual refresh action, and accessibility fixes
  (menu keyboard navigation, focus states, aria labels).
- **Native shells** — Tauri 2 desktop and Capacitor 8 Android scaffolding
  with packaging CI.

### Notes
- With no Supabase configuration the app remains a complete, fully
  offline local player; the anon key is public by design and RLS is the
  security boundary (never ship a service-role key in client code).
