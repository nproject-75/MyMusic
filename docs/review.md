# MyMusic V1 — Pre-PR Code Review

**Review date:** 2026-12-23
**Branch:** `arena/09cfafd9-mymusic` (base `11aba5d` on `main`)
**Scope:** every file that the pull request would add or change, plus the dependency tree, the build and test output, and the README against the code.
**Method:** read-only inspection, dependency audit, a clean type-check/test/build run, and a re-run of the headless-browser acceptance suites against the freshly built production bundle. No application code was modified during this review.

---

## 1. Verdict

**The change set is safe to submit as a GitHub Pull Request.** It contains no secrets, no network calls, no injection sinks, no deletions of existing tracked files, and no destructive migration. It builds, type-checks and passes all 60 tests on a clean run.

Four items are worth fixing, none of them blockers:

1. Backup restore can clear a favourite flag that was set after the backup was taken (`Boolean(remote.favorite)`).
2. `G`-prefixed navigation shortcuts also fire the single-key action (`G`+`S` toggles shuffle, `G`+`R` cycles repeat, `G`+`L` likes the current track).
3. `vite` / `vitest` carry critical dev-server advisories; do not run `npm run dev` on an untrusted network until they are upgraded.
4. The README's Testing section describes headless-browser scripts and screenshots that are **not** in the repository, so the claim is not reproducible by a reviewer.

Recommended handling: open the PR now, land items 1 and 2 as a small follow-up commit (both are one-line changes), and track the dependency upgrades (3) as a separate task because they are semver-major.

---

## 2. Change inventory

| Item | Result |
| --- | --- |
| Files in the PR | 101 entries (1 modified, 100 added) |
| Deletions | **None** — `git diff --diff-filter=D` is empty |
| Modified tracked file | `README.md` only, and it is a full rewrite of a one-line stub (`# MyMusic`), not a removal of existing content |
| Total size | ≈ 2.2 MB; largest items are `docs/screenshots/home.png` (860 KB) and `package-lock.json` (288 KB) |
| Generated / local artifacts | `dist/`, `node_modules/`, `.screenshots*/` are all correctly git-ignored and appear nowhere in `git status` |
| Unrelated changes | None found — every file maps to the app, its tests, its fixtures, or its docs |

No accidental deletion and no drive-by edit outside the feature.

---

## 3. Build and tests (fresh run, this review)

| Check | Command | Result |
| --- | --- | --- |
| Type-check | `npx tsc -b` | Clean, exit 0 |
| Unit/component tests | `npx vitest run` | **60 / 60 passed** in 6 files (4.5 s) |
| Production build | `npm run build` | OK in 5.2 s; PWA precache **39 entries / 1082 KiB**; `dist/sw.js` generated |
| Acceptance, main suite | `e2e.mjs` against `vite preview` | **52 / 52**, zero console errors |
| Acceptance, data & playlists | `e2e2.mjs` | **28 / 28**, zero console errors |
| Acceptance, keyboard | `keys.mjs` | **17 / 17**, zero console errors |
| Accessibility sweep | 10 routes | All buttons/links named, 0 `<img>` without `alt` |

Earlier runs of `timer.mjs` (4/4), `polish.mjs` (6/6) and `edge.mjs` (4/4) also passed; the three suites above were repeated against the freshly built bundle for this review.

One non-blocking build warning: the app ships as a single **605 KB** JS chunk (179 KB gzip) and Vite warns about the 500 KB threshold. Code-splitting `music-metadata` behind a dynamic `import()` in `src/lib/import.ts` would remove the warning and cut first paint cost.

---

## 4. Dependency and lockfile review

- 22 direct dependencies (7 runtime, 15 dev) — a lean, mainstream, offline-friendly set: Dexie, React, React Router, `music-metadata`, Tailwind, Vite, Vitest. No analytics, no telemetry, no CDN, no cloud SDK.
- `package-lock.json`: `lockfileVersion` 3, 553 packages, consistent with `package.json` (`npm ls --depth=0` is clean).
- `private: true`, version `1.0.0`, `type: module`. No `postinstall` hooks.
- `npm audit` totals **13 advisories (3 critical, 2 high, 8 moderate)**; `npm audit --omit=dev` narrows the runtime surface to **4 (2 high, 2 moderate)**.

| Package | Sev. | Exposure here | Fix |
| --- | --- | --- | --- |
| `vite` 5.4.21, `vitest` 2.1.9, `esbuild`, `tinypool`, `vite-node`, `@vitest/mocker`, `glob`, `minimatch`, `workbox-build` | 3 critical / several high (all dev-time) | Only reachable by whoever runs `npm run dev` / `npm test`. Because `vite.config.ts` binds `0.0.0.0`, a dev server on a shared LAN or café Wi-Fi is exposed to the path-traversal and dev-server RCE advisories. The shipped `dist/` bundle is unaffected. | Major bump (`vite` 7/8, `vitest` 4/5) as a dedicated follow-up |
| `music-metadata` 10.9.1 → `file-type` | High + moderate (ASF/MP4/EBML/APE DoS, ASF infinite loop) | **Runtime and reachable**: the import dialog parses files the user picks, and `isProbablyAudio()` trusts the extension, so a renamed hostile file reaches the parser. Worst case is a hung tab (no data loss, no code execution) since parsing runs on the main thread. | `music-metadata` 13 (semver-major) — worth scheduling, and moving `parseBlob` into a Web Worker would bound the blast radius |
| `react-router` / `react-router-dom` 6.30.6 | High (open redirect, ReDoS) | **Not exploitable in this app**: there is no `redirect()`, no SSR/`deserializeErrors`, every route is static, and all navigation targets are built from ids in `src/lib/routes.ts`. | `react-router-dom` 7 (breaking) — safe to defer |

Lockfile is reproducible and contains no `http:` registry URLs, no git dependencies, and no tarball URLs outside the npm registry.

---

## 5. Secrets and privacy

- No `.env`, `.env.*`, `*.pem`, `*.key`, credential, or config-with-token file exists anywhere in the tree (tracked or untracked).
- Keyword sweep (`api_key`, `secret`, `password`, `bearer`, `service_role`, `supabase`, `firebase`, `AWS`, `ghp_`, `sk-`, `xox`) over `src/`, `tests/`, `scripts/`, `index.html`, configs, `package.json`, `README.md` → **zero hits**.
- No `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, or `sendBeacon` anywhere in `src/`. The only absolute URL in the codebase is a `data:` SVG in `src/index.css`. `index.html` references only local scripts, icons and the manifest.
- The offline acceptance test (load the app with the network disabled, then play a song from IndexedDB) confirms the claim empirically.
- `localStorage` is used for exactly two non-sensitive keys: `mymusic.player.v1` (queue/position) and `mymusic.theme.v1` (pre-paint palette).
- The Python helper scripts are deterministic generators (tones, icons) with no network or credential access, and the audio fixtures are synthesised sine waves — no third-party audio ships in the repo.

**No secret, key, token, or credential would be exposed by this PR.**

---

## 6. Security review

| Area | Finding |
| --- | --- |
| XSS sinks | None. No `dangerouslySetInnerHTML`, `.innerHTML`, `eval`, `new Function`, `document.write`, or `javascript:` URLs. All rendering goes through JSX text nodes, which React escapes. |
| External navigation | No `<a target="_blank">`, no external links, no `window.open`. |
| Redirects / path injection | Route building in `src/lib/routes.ts` only uses `encodeKey`/`albumIdOf` over internal ids; no user-controlled string ever becomes a URL. Restored settings are type-validated (`theme`, `resumeOnStart`, `sidebarCollapsed`) before being written. |
| Untrusted input | Audio/metadata parsing is the only untrusted-input surface, and it is confined to `music-metadata` (see dependency table). Files are decode-verified before being stored; failures become per-file error rows, never rows in the library. |
| Persistence | Blobs live in IndexedDB on the same origin. There is no cross-origin data exposure, no postMessage listener, no service-worker message channel. |
| CSP | No Content-Security-Policy. Optional hardening for a fully local app: a `<meta>` CSP allowing `'self'`, `data:` and `blob:` — note it must permit the inline theme pre-paint script in `index.html`. |
| Error containment | `ErrorBoundary` catches render errors, says the library is still stored, and offers a reload — no "blank white screen" path. |

No serious security risk was found in the application code.

---

## 7. Data-loss review

| Scenario | Verdict |
| --- | --- |
| Import a file that fails mid-write | Safe — the blob and the track row are written in one Dexie transaction, so a quota/parse failure leaves **no** orphan rows. Quota errors get a specific message; the pre-existing library is untouched. |
| Delete a track | Deletes track + audio blob + play rows + playlist references in one transaction, behind a confirm dialog (unless the user turns confirmation off), with an undo toast that restores all four. Deleting the *last* track is also handled. |
| Clear listening history | Clears `plays` and play counts only; songs, playlists and lyrics are untouched, and it is behind its own confirm dialog. |
| Restore a backup | Metadata-only; merges into tracks matched by fingerprint (fallback: file name + size); unmatched entries are reported, playlists are merged (never truncated), and nothing is ever deleted. **One caveat below.** |
| Crafted / malformed backup | `isBackupFile()` only checks `app`, `tracks[]`, `playlists[]`; a structurally valid but hostile file can throw partway through (`trackIds` not an array) *after* some metadata rows were already written. The error is caught and shown as a toast; audio is never touched. Low impact, but a single `db.transaction` around `applyBackup` plus a stricter validator would make it atomic. |
| Storage eviction | `navigator.storage.estimate/persist` are feature-detected and behind try/catch; the Settings page shows usage and can request persistence; the README states clearly that clearing site data removes the library. |
| Database migrations | Schema version 1 only, with no upgrade hooks — no migration risk in this PR. |

### Finding DL-1 — restore can clear favourites set after the backup *(low–medium)*

`src/lib/backup.ts`:

```ts
favorite: Boolean(remote.favorite),
```

A restore applies the backup's like state verbatim, so a track liked *after* the backup was exported is silently un-liked by restoring an older file. The README promises a restore "reattaches … favourites … without deleting anything", which this slightly contradicts, and the Settings copy gives no warning.

Suggested one-line change (keeps restore additive, matching every other merge rule):

```ts
favorite: Boolean(remote.favorite) || local.favorite,
```

---

## 8. Bug found during review

### BUG-1 — `G`-prefixed shortcuts also trigger the single-key action *(low, verified in the browser)*

`src/hooks/useKeyboardShortcuts.ts` registers two independent `keydown` listeners: one for single keys (`S` shuffle, `R` repeat, `L` like) and one for the `G` prefix. A `keydown` for `s` therefore runs *both* — the shuffle toggle **and** the navigation to `/songs`.

Verified against the built app:

```
G then S  -> /songs   | shuffle  false -> true      (navigated *and* toggled)
G then R  -> /recent  | repeat   "Repeat off" -> "Repeat all"
G then L  -> /liked   | Liked page: 0 rows -> 1 row (Aurora liked)
```

`G`+`H`/`A`/`P` are unaffected. No data loss (the like is reversible and only hits the current track), but it is an unintended side effect that a reviewer will notice. One-line guard in the single-key listener, before the `switch`:

```ts
if (Date.now() - gPressedAtRef.current < 1200) return; // a G-prefixed command is in flight
```

(The existing suites did not catch it because `keys.mjs` presses `s`/`r` without a preceding `g`.)

---

## 9. README accuracy

Checked every factual claim against the code:

| Claim | Status |
| --- | --- |
| "60 Vitest tests" | ✅ exactly 60, 6 files |
| React 18 · React Router 6 · Tailwind 3 · Dexie 4 · Vite 5 · Vitest | ✅ matches `package.json` |
| Dev server on `http://localhost:5173`, binds `0.0.0.0` | ✅ `dev: "vite --host 0.0.0.0"` |
| Data model (tracks / files / playlists / plays / settings) | ✅ matches `src/lib/db.ts` |
| Queue in `localStorage`, settings in IndexedDB, theme mirrored for pre-paint | ✅ matches `playerPrefs.ts`, `db.ts`, `index.html` |
| Keyboard shortcuts (`Space`, arrows, `M`, `S`, `R`, `L`, `Q`, `⌘K`, `G`+`H/S/A/P/L/R`, `?`) | ✅ mapping matches; `G`+`S/R/L` use the bug above |
| Delete confirms + undo, backup excludes audio, fingerprint matching, cannot copy audio between devices | ✅ |
| Profile screenshot `docs/screenshots/home.png` | ✅ exists, renders |
| Node 18+ | ✅ satisfied by Vite 5 |
| **Import formats** `MP3, M4A, AAC, WAV, OGG, OGA, Opus, FLAC` | ⚠️ **understated** — `SUPPORTED_EXTENSIONS` also accepts `m4b, weba, webm, aif, aiff` |
| **"Delete always asks for confirmation"** | ⚠️ **inaccurate** — the Settings toggle (`confirmBeforeDelete`, on by default) can turn it off, and the same README advertises that toggle |
| **"headless Chromium scripts exercise the production build … every page is captured as a screenshot"** | ⚠️ **not reproducible** — those harnesses live outside the repo and the screenshot folders are git-ignored. Either commit the harness (plus `puppeteer-core` as a dev dependency) or reword to "verified manually in headless Chromium during development" |
| `npm run preview` | ⚠️ nit — it serves the existing `dist/`, so it fails on a fresh clone until `npm run build` has run; say so |

Everything else is accurate to the code.

---

## 10. Repository hygiene and suggestions (non-blocking)

- `.gitignore` covers `node_modules`, `dist`, `dist-ssr`, `*.local`, `coverage`, `.vite`, `*.tsbuildinfo`, `.screenshots*/`, `.DS_Store`. Consider adding `.env*` and `*.log` as a cheap belt-and-braces guard.
- No `LICENSE` file; the README's "Personal project" note is fine, but a public repo without a licence is all-rights-reserved by default. Deliberate choice — just flagging it.
- No CI workflow. A 10-line GitHub Actions job (`npm ci`, `npm run typecheck`, `npm test`, `npm run build`) would lock in the results above.
- `docs/screenshots/home.png` is 860 KB; re-encoding to ~200 KB WebP/PNG would keep the README fast.
- There is no "erase everything" control; clearing the library means deleting songs one by one (plus "Clear history"). Not a defect, but a natural next feature.
- `void update({...})` calls on the Settings page would surface an unhandled rejection if `db.settings.put` ever failed (e.g. quota); wrapping in `.catch()` with a toast would be tidier.
- 36 MB of ignored `.screenshots*` folders from the acceptance runs are sitting in the working tree. They are correctly git-ignored; delete them whenever you want the workspace smaller.

---

## 11. Findings summary

| ID | Severity | Area | Item | Suggested action |
| --- | --- | --- | --- | --- |
| DL-1 | Low–Medium | Data | Restore clears likes made after the backup | `\|\| local.favorite` |
| BUG-1 | Low | UX | `G`+`S/R/L` fire the single-key action too | Early return while prefix armed |
| DEP-1 | Medium (dev-only) | Deps | `vite`/`vitest` critical dev-server advisories + `0.0.0.0` bind | Upgrade vite 7/8 + vitest 4/5; don't expose dev server |
| DEP-2 | Medium (runtime) | Deps | `music-metadata`/`file-type` parser DoS on hostile imports | Upgrade to `music-metadata` 13; consider a Worker |
| DEP-3 | Low | Deps | `react-router` redirect/ReDoS advisories | Defer; not exploitable here (upgrade to v7 later) |
| DOC-1 | Low | Docs | README format list understates supported types | List `m4b/weba/webm/aif/aiff` |
| DOC-2 | Low | Docs | "Delete always asks" contradicted by the setting | Reword |
| DOC-3 | Low | Docs | Testing section describes scripts not in the repo | Commit them or reword |
| RB-1 | Low | Robustness | `applyBackup` isn't atomic; validator is shallow | Wrap in one transaction, validate shapes |
| NIT-1 | Nit | Perf | 605 KB single chunk (>500 KB warning) | Dynamic-import `music-metadata` |
| NIT-2 | Nit | Hygiene | No CI, no LICENSE, 860 KB screenshot, `.env*` not ignored | Optional polish |

---

## 12. PR readiness checklist

- [x] No accidental deletions or unrelated modifications
- [x] Lockfile matches `package.json`; dependencies minimal and reputable
- [x] No secrets, keys, tokens, or environment files
- [x] No network calls, no telemetry, no third-party assets
- [x] No XSS sinks, no unsafe redirects, no `eval`
- [x] Delete/undo, import rollback and quota handling are transactional
- [x] Type-check, 60 tests, production build and 97 browser checks all pass on a fresh run
- [x] README documents the app accurately apart from the three wording nits above
- [ ] DL-1 and BUG-1 (recommended before merge, not before opening the PR)
- [x] **Ready to open a pull request — do not merge until DL-1/BUG-1 are addressed and CI or a maintainer re-runs the suite**

This file (`docs/review.md`) is itself untracked; drop it from the commit if you prefer the PR to contain only the app.

---

## Follow-up (post-review fixes applied)

Everything below was applied after the review above, with the full check suite re-run afterwards.

| ID | Status | What changed |
| --- | --- | --- |
| DL-1 | **Fixed** | `src/lib/backup.ts` now merges favourites additively (`Boolean(remote.favorite) \|\| Boolean(local.favorite)`), so restoring an older backup never un-likes a song. Covered by a new regression test in `tests/backup.test.ts`. |
| BUG-1 | **Fixed** | `src/hooks/useKeyboardShortcuts.ts` ignores single-key shortcuts while a `G` prefix is armed. Verified in the browser: `G`+`S` no longer toggles shuffle, `G`+`R` no longer cycles repeat, `G`+`L` no longer likes the current song, while plain `S`/`R`/`L` still work. |
| DOC-1 | **Fixed** | README import-format list now matches `SUPPORTED_EXTENSIONS` (M4B, WebM/WEBA, AIFF added). |
| DOC-2 | **Fixed** | README delete bullet now says confirmation is on by default and can be switched off in Settings. |
| DOC-3 | **Fixed** | README testing section now states the browser harnesses are not part of the repository and points at `npm test` + `npm run build` as the reproducible checks. |
| DOC-4 | **Fixed** | `npm run preview` documented as needing a prior build; Node requirement updated to 20.19+/22.12+; tech-stack table and test count updated. |
| DEP-1 | **Fixed** | `vite` 5.4.21 → **7.3.8**, `@vitejs/plugin-react` 4 → **5.2.0**, `vite-plugin-pwa` 0.21.2 → **1.3.0**, `vitest` 2.1.9 → **4.1.12**. No patched 5.x/2.x exists (the advisories cover every Vite ≤ 6.4.5 and Vitest ≤ 4.1.10), so the patched *majors* were the minimum fix. This removes the critical Vite and Vitest advisories plus `esbuild`, `tinypool`, `vite-node` and `@vitest/mocker`. |
| DEP-2 | **Fixed** | `music-metadata` 10 → **11.16.1** (the lowest patched release; advisories cover ≤ 11.15.0). Import, tag parsing, artwork and duration tests plus the browser import flows all pass. |
| DEP-3 | **Deferred (accepted)** | `react-router` 6.30.6 remains. The advisories need `redirect()`/SSR/`<Link to>` user-controlled paths; this app has none, routes are static and built from ids. Upgrading to v7 is a major with no exploit to close here. |
| DEP-4 | **Accepted (build-time only)** | `workbox-build` → `glob` 11 → `minimatch` 10 remain flagged (moderate). There is no patched `workbox-build`: `vite-plugin-pwa` 1.x requires Workbox ≥ 7.4, and the patched `glob` (13.0.7+) is outside the range Workbox is built against. These run only when generating the service worker, over patterns defined in `vite.config.ts` — no attacker input reaches them. Revisit when Workbox ships a compatible release. |
| RB-1 | **Deferred** | `applyBackup` still writes metadata outside a single transaction and `isBackupFile` is shallow. Audio is never touched and errors surface as a toast, so this stays a low-priority robustness item. |
| NIT-1 | **Deferred** | The single JS chunk is still ~607 kB (184 kB gzip); `music-metadata` 11 already splits its ASF/MP4 parsers into separate chunks. Code-splitting the rest is a perf task, not a correctness one. |
| NIT-2 | **Partially fixed** | `.gitignore` now also covers `.env`, `.env.*` and `*.log`. CI, licence and screenshot compression remain optional follow-ups. |

### Final audit state

| | Before | After |
| --- | --- | --- |
| Total advisories | 13 | **6** |
| Critical | 3 | **0** |
| High | 2 | **1** (react-router, not exploitable here) |
| Moderate | 8 | **5** (react-router-dom + the build-only Workbox/glob/minimatch chain) |
| Runtime (`--omit=dev`) | 4 (2 high, 2 moderate) | **2** (react-router, react-router-dom) |
