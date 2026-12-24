# MyMusic

[![CI](https://github.com/nproject-75/MyMusic/actions/workflows/ci.yml/badge.svg)](https://github.com/nproject-75/MyMusic/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-my--music--virid.vercel.app-8b5cf6)](https://my-music-virid.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A private, offline-first music library with an optional shared cloud catalogue. Import the
audio files you own and MyMusic reads their tags, stores them on your device and gives you a
polished player — no accounts needed to browse or listen. If the owner connects a Supabase
project, their uploads become a **public, read-only catalogue** that friends can stream
(and optionally download for offline listening) straight from the browser. With no cloud
configured at all, MyMusic is a fully local app.

![MyMusic home screen](docs/screenshots/home.webp)

## Screenshots

Real captures of the app running with a mixed library — public cloud tracks and on-device imports side by side, each row/card carrying its source badge (cloud or device):

| All Songs — unified cloud + device library, source filter chips | Now Playing overlay with live visualizer |
| --- | --- |
| ![All Songs with All, Cloud and On this device filter chips and per-row source badges](docs/screenshots/songs.webp) | ![Now Playing overlay with animated visualizer bars and the Up next queue](docs/screenshots/now-playing.webp) |
| Settings — Cloud V2 Mode, owner login & connection test | Mobile (390px) with mini player |
| ![Settings showing the Cloud V2 Mode badge, the Supabase project form with a passing Test connection result, and the owner magic-link login](docs/screenshots/settings.webp) | ![Mobile All Songs layout with filter chips and the mini player bar](docs/screenshots/mobile.webp) |
| Albums grid | Home in light theme |
| ![Albums grid with cloud and device source badges on the cards](docs/screenshots/albums.webp) | ![Home screen in the light theme](docs/screenshots/home-light.webp) |

## How it works (hybrid architecture)

```
┌────────────────────────────────────────────────────────────────────────┐
│  Browser / PWA  (React 18 + TypeScript + Vite)                          │
│                                                                        │
│   ┌──────────────────────────────┐   ┌───────────────────────────────┐ │
│   │  Local library (per device)  │   │  Unified library (TrackRefs)  │ │
│   │  IndexedDB (Dexie):          │   │  local:<id>  ·  cloud:<uuid>  │ │
│   │   tracks · files · playlists │◄──┤  deduped by fingerprint,      │ │
│   │   plays · favorites · likes  │   │  local blob wins when present │ │
│   └──────────────┬───────────────┘   └──────────────┬────────────────┘ │
│                  │                                  │                  │
│         ┌────────▼─────────┐               ┌────────▼────────────────┐ │
│         │ Playback resolver │               │ CloudProvider (state)   │ │
│         │ local blob → obj. │               │ public catalogue rows,  │ │
│         │ URL · cloud → URL │               │ owner session, refresh  │ │
│         └──────────────────┘               └────────┬────────────────┘ │
│                                                     │ anon key only    │
│   Service worker: precache app shell (autoUpdate)  │ (RLS is the guard)│
│   + artwork stale-while-revalidate (~100 MB cap)   │                   │
└────────────────────────────────────────────────────┼───────────────────┘
                                                     │ HTTPS (PostgREST + Storage)
                                        ┌────────────▼───────────────────┐
                                        │  Supabase (optional, owner's)  │
                                        │  public.cloud_tracks  (RLS:   │
                                        │    anon SELECT; writes need    │
                                        │    app_metadata.role='owner')  │
                                        │  storage bucket "music"        │
                                        │    (public read, 50 MiB cap,   │
                                        │     owner-only writes)         │
                                        └────────────────────────────────┘

Offline downloads: "Make available offline" → Cache API (audio, LRU-capped
in Settings, default 500 MB) + Dexie accounting table. Cached cloud songs
play with no network; uncached ones are dimmed while offline.
```

**One library, two sources.** Every song has a canonical *TrackRef* id —
`local:<dexieId>` for files stored on the device, `cloud:<uuid>` for catalogue
entries. The All Songs page merges both, deduping by content fingerprint: if
you also have an uploaded song locally, it plays from your own copy and works
offline. Likes, playlists and play history start on each device
(IndexedDB); visitors keep them there, while signed-in friend accounts can
optionally sync them to their own private rows — friends never write to the
owner's catalogue or to each other's data.

**Security model in one line:** the Supabase *anon* key is public by design;
Row Level Security is the boundary. Anon can read the catalogue and stream,
but every catalogue write (table rows and storage objects) requires a JWT
carrying `app_metadata.role = 'owner'`, which only the project owner can
grant from the Dashboard. Friend-account data (profiles, likes, playlists,
history, friendships) is own-rows-only under RLS, avatars live in a private
bucket, and account deletion is self-service only. No service-role key ever
ships in client code. See
[docs/SETUP.md](docs/SETUP.md).

## Who can do what

Three modes, one app — **login is never required to listen**:

| Capability | Visitor (signed out) | Friend account (signed in) | Owner (signed in) |
| --- | --- | --- | --- |
| Browse / stream the shared cloud catalogue | ✅ no account or prompt | ✅ | ✅ |
| Import songs to **this device** (IndexedDB) | ✅ private to their browser | ✅ private to their browser | ✅ |
| Play local songs offline | ✅ | ✅ | ✅ |
| Like cloud songs, build playlists, queue them | ✅ on this device only | ✅ **syncs across their devices** (optional, can be paused) | ✅ syncs like a friend |
| Download cloud songs for offline listening | ✅ per-device cache, Settings cap | ✅ | ✅ |
| Find friends, send/cancel requests, see a friend's total play count | ❌ (hidden) | ✅ | ✅ |
| Upload songs to the shared cloud catalogue | ❌ hidden in UI, rejected by RLS | ❌ hidden in UI, rejected by RLS | ✅ |
| Delete cloud songs for everyone | ❌ | ❌ | ✅ |
| Delete own account (cascades all friend data) | — | ✅ self-service | ✅ self-service |

The cloud library stays **public** either way — friendship adds social
signals (profiles, requests, play counts), never private sharing.

## Highlights

- **Local-first, cloud-optional.** Without any Supabase config the app is a
  complete offline player; with it, one owner's uploads become everyone's
  shared library.
- **Real playback for mixed queues.** A single resolver serves local blobs
  and cloud streams (with signed-URL retry); shuffle, repeat, seek, queue,
  sleep timer, visualiser, lyrics and Media Session keys work identically
  for both sources. Large on-screen "Buffering…" appears during cloud starts.
- **Smart offline caching.** App shell precached (PWA, `autoUpdate`),
  cloud artwork stale-while-revalidate under a ~100 MB cap, per-track
  "Make available offline" downloads under a configurable (default 500 MB)
  LRU-capped limit. Offline, cached cloud songs and all local songs play;
  the rest are visibly dimmed.
- **Apple-Music-inspired glass UI.** Dark/light/system themes, collapsible
  sidebar, responsive down to a 390 px phone, mini player + full-screen
  Now Playing, keyboard shortcuts (`Space`, `←/→`, `⌘K`, `G` then `H/S/A/P/L/R`, …).
- **Metadata you can fix.** Automatic tag/duration/artwork extraction,
  fingerprint duplicate detection, manual editing, corrupt-file handling.
- **Hardened cloud layer.** Section-level error boundaries (a cloud outage
  never white-screens the app), human-readable errors for quota/paused/
  permission failures, debounced search, deduped refreshes, and an RLS
  matrix proven against a real local PostgreSQL in CI.

## Quick start

```bash
npm ci
npm run dev        # http://localhost:5173 — fully local mode, no setup needed
```

```bash
npm run typecheck  # strict TypeScript (app + node + service worker)
npm test           # vitest — all Supabase access is mocked, no credentials needed
npm run build      # production build (injectManifest service worker + precache)
```

To connect the shared cloud catalogue, follow
**[docs/SETUP.md](docs/SETUP.md)** (create a Supabase project, apply one SQL
file, make yourself owner, add two env vars — then optionally deploy to
Vercel/Netlify).

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | React 18 + TypeScript (strict), React Router 6 |
| Styling | Tailwind CSS 3, custom glass/theme tokens |
| Icons | `lucide-react` |
| Local storage | Dexie 4 / IndexedDB (tracks, files, playlists, plays, favorites, settings, offlineTracks) |
| Cloud (optional) | Supabase: PostgREST + Storage, anon key + RLS (`app_metadata.role = 'owner'`) |
| Audio | HTML5 `Audio` element + Web Audio `AnalyserNode` |
| PWA | Vite 7 + `vite-plugin-pwa` (Workbox `injectManifest`, `autoUpdate`) |
| Native shells | Tauri 2 (desktop) and Capacitor 8 (Android) scaffolding in-repo |

## Project structure

```
src/
  components/   UI (player, library, cloud, layout, ui primitives)
  hooks/        useOnlineStatus, useDebouncedValue, keyboard shortcuts…
  lib/
    cloud/      Supabase client, catalogue/upload services, error mapping
    playbackResolver.ts · offlineCache.ts · cacheLimits.ts · trackRef.ts
    db.ts       Dexie schema (v4: sync journals) + settings store
  pages/        Home, Songs, Albums, Artists, Playlists, Settings, …
  state/        Settings, UI, Auth, Cloud, Library, Player providers
supabase/migrations/   0001_init.sql = owner-public catalogue + RLS
                       0001_storage.sql = public music bucket (guarded)
                       0002_friend_accounts.sql = profiles, own-rows sync
                       tables, friendships, RPCs
                       0002_storage.sql = private avatars bucket (guarded)
                       0003_friend_social.sql = username search, cancel
                       request, friend play-count RPCs
scripts/staging/       bootstrap.sql = all five migrations, one paste;
                       verify.sql = read-only ok/FAIL checks
tests/                 vitest unit/UI suites (Supabase mocked) +
                       tests/database/ local-PostgreSQL RLS proofs
docs/SETUP.md          step-by-step cloud + deploy guide
```

## Documentation

- **[docs/SETUP.md](docs/SETUP.md)** — Supabase setup (project, SQL, owner
  role, env vars) and Vercel/Netlify deployment.
- **[docs/STAGING.md](docs/STAGING.md)** — manual staging-test script
  (visitor / friend / owner / account-deletion scenarios V1–A1).
- [CONTRIBUTING.md](CONTRIBUTING.md) — dev workflow, test conventions, PR guide.
- [CHANGELOG.md](CHANGELOG.md) — release history.

## License

[MIT](LICENSE)
