# Changelog

All notable changes to MyMusic are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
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
