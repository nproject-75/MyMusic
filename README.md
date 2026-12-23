# MyMusic

[![CI](https://github.com/nproject-75/MyMusic/actions/workflows/ci.yml/badge.svg)](https://github.com/nproject-75/MyMusic/actions/workflows/ci.yml)

A private, offline-first music library that runs entirely in the browser. Import the audio files you
already own, and MyMusic reads their tags, stores the audio in IndexedDB and gives you a polished
player — no accounts, no uploads, no streaming services, no paid APIs.

![MyMusic home screen](docs/screenshots/home.png)

## Highlights

- **Everything stays on the device.** Audio blobs live in IndexedDB, settings in IndexedDB, the play
  queue in `localStorage`. Nothing is uploaded anywhere and there is no backend.
- **Real playback.** HTML5 Audio plus the Web Audio API visualiser, with seek, volume, mute, shuffle,
  repeat one/all, queue reordering and a sleep timer.
- **Apple-Music-inspired glass UI.** Dark-first, light and system themes, collapsible sidebar,
  responsive down to a 390 px phone with a mini player and full-screen "Now Playing" view.
- **Offline PWA.** Installable, with a service worker that precaches the app shell so the library and
  imported songs keep working with no connection.
- **Metadata you can fix.** Automatic title / artist / album / year / genre / duration / artwork
  extraction, manual editing, duplicate detection and corrupt-file handling.

## Feature tour

### Importing music

| Capability | Where |
| --- | --- |
| Multi-file picker and drag & drop (MP3, M4A, M4B, AAC, WAV, OGG, OGA, Opus, FLAC, WebM/WEBA, AIFF) | Import dialog |
| Tag, duration and cover-art extraction (`music-metadata`) | Import dialog |
| Per-file progress, "Added / Skipped / Failed" badges and a summary | Import dialog |
| Duplicate detection by content fingerprint (not just filename) | Import dialog |
| Corrupt or unsupported files are reported, never silently dropped | Import dialog |
| Quota errors surface a message and leave your existing library untouched | Import dialog |
| Manual metadata editing, artwork replacement/removal, embedded lyrics | Song menu → Edit details |

### Playing

- Transport: play/pause, previous/next, seek, volume, mute, shuffle, repeat one/all.
- Queue: play next, add to queue, drag to reorder, clear, jump to any track.
- Keyboard: `Space` play/pause, `←/→` seek 5 s, `Shift+←/→` track skip, `↑/↓` volume, `M` mute,
  `S` shuffle, `R` repeat, `L` like, `Q` queue, `⌘/Ctrl+K` search, `G` then `H/S/A/P/L/R` navigation,
  `?` shortcut list.
- Extras: sleep timer (5–60 min or end of track), visualiser, lyrics panel, OS media-key support via
  the Media Session API.
- The queue, track and position are restored on reload when **Resume last session** is enabled.
- Corrupt or missing audio stops playback with a readable error and a "Skip track" action.

### Organising

- **All Songs** with search, sort (title, artist, album, date added, duration), direction toggle and
  artist / album / liked filters.
- **Albums** and **Artists** grouped from tags, with detail pages.
- **Playlists**: create, rename, describe, add/remove songs, reorder, undo removal, export as JSON or
  M3U8, import JSON, delete.
- **Liked Songs** and **Recently Played** with play counts.
- **Delete** asks for confirmation by default (the prompt can be switched off in Settings) and always
  offers an undo toast; the stored audio blob and artwork are removed with the track, and
  playlists/queue are updated.

### Settings and data safety

- Theme (dark / light / system), collapsed sidebar, resume session, delete confirmation.
- Storage panel showing usage against the browser quota plus a **Request persistence** action.
- **Backup**: export library metadata, playlists, favourites and lyrics as JSON (audio is never
  included) and restore it later by matching fingerprints. Playlists can be exported/imported
  separately.
- Clear listening history, install prompt, offline-ready indicator.

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | React 18 + TypeScript (strict), React Router 6 |
| Styling | Tailwind CSS 3, custom glass/theme tokens, `@fontsource-variable/inter` |
| Icons | `lucide-react` |
| Storage | Dexie 4 / IndexedDB (`tracks`, `files`, `playlists`, `plays`, `settings`) |
| Audio | HTML5 `Audio` element + Web Audio `AnalyserNode` |
| Build | Vite 7, `vite-plugin-pwa` (Workbox, `autoUpdate`) |
| Tests | Vitest 4 + Testing Library + `fake-indexeddb` |

## MyMusic V2 — Phase 1 (database and security, in development)

Phase 1 adds a version-controlled Supabase schema on an isolated branch
without changing the offline-first V1 app above: profiles, groups, tracks
with single-copy private-object ownership, no-copy group sharing with
instant revocation, favorites/listening history, a private audio bucket,
row-level security for every role (admins included — no bypass), and a
reservation-based quota system whose provider-capacity guard keeps every
application limit inside the FREE plan's 1 GiB storage / 50 MiB upload
ceilings. The hosted project has not been linked or deployed to yet.

- Phase 2 adds authentication, a friends system (username search, requests,
  blocks), reservation-based cloud uploads with progress/cancel/retry,
  friends/groups sharing, and signed-URL streaming integrated into the
  existing player — all env-gated so the offline V1 app is unchanged when
  cloud variables are not set. Architecture:
  [`docs/v2/phase2-architecture.md`](docs/v2/phase2-architecture.md)
- Architecture and security model: [`docs/v2/phase1-architecture.md`](docs/v2/phase1-architecture.md)
- Recorded test results: [`docs/v2/phase1-test-results.md`](docs/v2/phase1-test-results.md)
- Migrations: [`supabase/migrations/`](supabase/migrations/)
- Database tests: `tests/database/run.sh` (local PostgreSQL; no remote touched)

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173 (binds 0.0.0.0)
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ (run npm run build first)
npm run typecheck  # tsc -b
npm test           # vitest run
```

Requires Node 20.19+ or 22.12+ (developed on Node 22). `npm ci` installs the exact lockfile.

## Project structure

```
src/
  components/
    layout/     Shell, Sidebar, TopBar, SidePanel, PageHeader, ambient background
    player/     PlayerBar (desktop + mini), NowPlayingOverlay, QueueList, LyricsPanel,
                Visualizer, SleepTimerMenu
    library/    TrackList, TrackMenu, Cards, UploadDialog, EditTrackDialog, PlaylistDialogs,
                SearchOverlay
    ui/         Modal, ConfirmDialog, Toasts, Artwork, Slider, EmptyState, ErrorBoundary, …
  pages/        Home, Library, Songs, Albums, AlbumDetail, Artists, ArtistDetail, Playlists,
                PlaylistDetail, Liked, Recent, Settings, NotFound
  state/        SettingsProvider, UIProvider, LibraryProvider, PlayerProvider
  lib/          db, library (data ops), queue (pure reducer), import, metadata, artwork,
                fingerprint, storage, backup, playerPrefs, objectUrl, routes, utils
  hooks/        useKeyboardShortcuts, useMediaQuery, useStorageInfo, useInstallPrompt, …
tests/          unit + component tests and generated audio fixtures
scripts/        generate-icons.py, make_fixtures.py
```

### Data model

- `tracks` — metadata, artwork thumbnail (compressed JPEG), lyrics, favourite flag, accent colours,
  `fileSize`, `fingerprint`.
- `files` — `{ id, blob }` only, so the library UI never loads megabytes of audio.
- `playlists` — ordered `trackIds`, description, timestamps.
- `plays` — append-only play log used for history and play counts.
- `settings` — a single `{ key: 'app', value }` row.

Audio is played through a single `Audio` element with a ref-counted object URL that is revoked when
the track changes or the app unmounts. The last theme is mirrored to `localStorage` so a reload paints
the right palette before IndexedDB finishes loading.

### Backups

`buildBackup()` writes metadata keyed by fingerprint and relative file name, never audio. `applyBackup()`
matches entries against the songs already in this browser and reattaches playlists, favourites, lyrics
and play counts without deleting anything. A backup that matches nothing produces an explanatory toast
instead of a destructive import.

## Testing

Continuous integration (`.github/workflows/ci.yml`) runs `npm ci`, `npm run typecheck`, `npm test` and
`npm run build` on Node 22 for every pull request to `main` and every push to `main`.

There are two layers of verification:

1. **Automated unit/component tests** — `npm test` runs 61 Vitest tests covering the queue engine,
   utility functions, library operations, import helpers, backup/restore and the app shell.
2. **Real-browser acceptance runs** — during development the production build was exercised in
   headless Chromium against `npm run preview`: importing real (synthesised) audio, verifying IndexedDB
   rows, playing and seeking audio, queue/lyrics/visualiser, playlist CRUD, keyboard shortcuts, theming,
   backup download and restore, service-worker offline playback and mobile layout. Those harnesses are
   not part of this repository, so the reproducible check is `npm test` plus `npm run build`; the
   screenshot in `docs/screenshots/` comes from that process.

Audio fixtures are original sine-wave tones generated by `scripts/make_fixtures.py`; no copyrighted
material is included.

## Browser support and limitations

- Audio format support is whatever the browser can decode: MP3/AAC/WAV/OGG generally work, FLAC/ALAC
  depend on the browser. Unsupported files are reported at import time.
- Storage is bounded by the browser's quota. The settings page shows usage and can request persistent
  storage, but clearing site data always removes the library — export a backup regularly.
- Backups contain metadata only: audio cannot be copied between devices by a website.
- Visualiser and volume ramps require the Web Audio API; playback still works without it.
- The app never fetches audio or metadata from the network.

## License

Personal project. Use only audio you have the right to play.
