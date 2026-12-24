# MyMusic V2 — cross-platform packaging plan (implemented scaffold)

One frontend (`dist/` from `npm run build`) wrapped three ways. The web
PWA build remains the primary target; shells add no app logic.

| Target | Wrapper | Config | Produces |
| --- | --- | --- | --- |
| Windows + Linux desktop | **Tauri 2** (`src-tauri/`, CLI 2.13) | `src-tauri/tauri.conf.json`, `Cargo.toml`, `capabilities/default.json` | `.msi` + NSIS `.exe` (Windows), `.AppImage`+`.deb`+`.rpm` (Linux) |
| Android | **Capacitor 8** (`android/`, committed platform) | `capacitor.config.json` (`appId: app.mymusic.mobile`, `androidScheme: https`) | debug `.apk` (sideloadable; release signing = TODO below) |
| iOS / Tauri mobile | *not scaffolded* | — | Fallback path: the Tauri shell is mobile-ready (`crate-type` includes `staticlib`/`cdylib`, `mobile_entry_point` attr in `lib.rs`), so `tauri android init`/`tauri ios init` can be added later without restructuring. Capacitor iOS would be `npx cap add ios` (needs macOS + Xcode). |

## Building

- **CI (preferred):** Actions → *Desktop & Android build* → Run workflow
  (or push a `v*` tag). Jobs: Tauri on `windows-latest` + `ubuntu-22.04`,
  Capacitor on `ubuntu-latest` (**JDK 21** — Capacitor 8's Android
  library targets Java 21 bytecode; JDK 17 fails `assembleDebug` —
  Android SDK 36 —
  `platforms;android-36`, `build-tools;36.0.0`, matching
  `android/variables.gradle`). Artifacts upload per job.
  *Status note:* first real dispatch (run 51398249456, diagnostic tag):
  **Tauri Windows + Linux builds and artifact uploads passed**;
  Android failed at *Assemble debug APK* because the workflow pinned
  JDK 17 while Capacitor 8 targets Java 21 — fixed to JDK 21
  (see the workflow comment). Local checks here: Tauri icons generated
  from `public/icons/icon-512.png`, `cap sync` succeeded, configs parse.
- **Fresh V2-baked test build (recommended way to get a cloud-ready
  artifact):** set repo **Variables** once (Settings → Secrets and
  variables → Actions → Variables: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` = *staging* values), then Actions →
  *Desktop & Android build* → Run workflow (branch
  `arena/b65dac41-mymusic`); optionally pass `supabase_url` /
  `supabase_anon_key` dispatch inputs for a one-off override (inputs win
  over Variables for that run only). Pushing a `v*` tag builds with the
  Variables. Download artifacts from the run page; the AppImage then
  boots straight into Cloud V2 Mode (badge in sidebar/Settings confirms
  the source). With neither input nor Variable set, builds intentionally
  produce Offline V1 artifacts — launch those with `MYMUSIC_SUPABASE_*`
  env (see staging checklist §F) or enter values in Settings.
- **Local desktop:** `npm run tauri dev` / `npm run tauri build`
  (needs Rust + platform WebKitGTK/WebView2 deps).
- **Local Android:** `npm run cap:sync`, then open `android/` in Android
  Studio or `./gradlew assembleDebug`.

## Supabase config injection (build-time first, runtime override)

Resolution lives in `src/lib/runtimeConfig.ts` (per-field, runtime wins):

1. **Build-time `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`** — baked
   into `dist/` by Vite. CI sets them from repository **Variables**
   (`vars.VITE_SUPABASE_URL`, `vars.VITE_SUPABASE_ANON_KEY`); unset ⇒
   artifacts build in offline V1 mode. The anon key is public by
   design; RLS is the boundary. **Never** put a service-role key in CI
   variables for client builds.
2. **Runtime `window.__MYMUSIC_ENV__`** — `{supabaseUrl, supabaseAnonKey}`;
   Tauri's `lib.rs` injects it from `MYMUSIC_SUPABASE_URL` /
   `MYMUSIC_SUPABASE_ANON_KEY` process env when present, so a packaged
   desktop build can be repointed (e.g. staging) without recompiling.
   Capacitor builds use build-time values (no pre-load injection hook in
   the minimal scaffold).

## Origins & the `playback-url` Edge Function (fail-closed intact)

Webview origins differ per shell; the function allows, in order:
localhost dev (`http(s)://localhost[:port]`, `127.0.0.1`), built-in
native origins (`http(s)://tauri.localhost`, `tauri://localhost`,
`capacitor://localhost`, `https://localhost` — Capacitor Android's
`androidScheme: https`), and the `ALLOWED_ORIGINS` secret for deployed
web origins. Everything else gets **no** `Access-Control-Allow-Origin`
header. Browsers cannot spoof these Origin values, and CORS is not
authorization anyway: JWT + RLS visibility re-check still gate every
mint. Auth redirect URLs for reset emails must additionally allowlist
the shell origins you ship (Supabase dashboard → URL Configuration) —
e.g. `https://tauri.localhost/update-password`,
`capacitor://localhost/update-password` — or password-reset links will
be rejected for native users (tracked in the staging checklist spirit;
verify in M1-style testing once artifacts exist).

## Release TODO (not in this scaffold)

- Android **release signing**: provide keystore secrets
  (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_PASSWORD`) and switch `assembleDebug` → `assembleRelease`
  + bundle (`bundleRelease` → `.aab` for Play). Debug APKs are
  sideload-only.
- Desktop code signing (Windows Authenticode / macOS notarization if a
  macOS target is ever added) — unsigned builds work but trigger OS
  warnings.
- Store listings, auto-update (Tauri updater plugin) — deliberately not
  wired; shells grant only `core:default` capability today.
- The PWA service worker registers inside Tauri/Capacitor webviews too;
  if update behaviour ever misbehaves on native, scope `VitePWA` to web
  builds via a `MYMUSIC_NATIVE` build flag.
