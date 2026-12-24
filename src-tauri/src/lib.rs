use tauri::Manager;

/// MyMusic desktop shell (Tauri 2).
///
/// The frontend is the same Vite/PWA build as web. Supabase config is
/// resolved in the web app by `src/lib/runtimeConfig.ts`:
///
///   1. Build-time (primary in CI/packaged builds): `VITE_SUPABASE_URL` /
///      `VITE_SUPABASE_ANON_KEY` environment variables present while
///      `npm run build` executes (GitHub repo *Variables* in CI).
///   2. Runtime override (this file): if the process environment has
///      `MYMUSIC_SUPABASE_URL` + `MYMUSIC_SUPABASE_ANON_KEY`, inject
///      `window.__MYMUSIC_ENV__` into the webview so a packaged build can
///      be pointed at staging/production without recompiling. The web
///      app resolves config lazily and rebuilds its client when these
///      values land, so this does not need to beat the first script.
///
/// The anon key is public by design (RLS is the boundary); the
/// service-role key is never read or injected here.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if let (Ok(url), Ok(anon_key)) = (
                std::env::var("MYMUSIC_SUPABASE_URL"),
                std::env::var("MYMUSIC_SUPABASE_ANON_KEY"),
            ) {
                if !url.trim().is_empty() && !anon_key.trim().is_empty() {
                    if let Some(window) = app.get_webview_window("main") {
                        let payload = serde_json::json!({
                            "supabaseUrl": url,
                            "supabaseAnonKey": anon_key,
                        });
                        // Also dispatch an event: this setup() eval can land
                        // AFTER the frontend bundle first evaluated, and the
                        // web app listens for 'mymusic:env-ready' to re-resolve
                        // config and switch from Offline V1 to Cloud V2 without
                        // a restart. (src/main.rs is only the entry point.)
                        let script = format!(
                            "window.__MYMUSIC_ENV__ = {payload}; \
                             window.dispatchEvent(new Event('mymusic:env-ready'));"
                        );
                        let _ = window.eval(&script);
                    }
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MyMusic");
}
