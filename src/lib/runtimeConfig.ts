/**
 * Supabase connection config resolution — one place, two sources:
 *
 *   1. **Runtime** — `window.__MYMUSIC_ENV__ = { supabaseUrl, supabaseAnonKey }`,
 *      injected by the native shell before app JS runs:
 *      - Tauri 2: a WebviewWindow initialization script (see
 *        docs/v2/packaging.md) populated from the process environment.
 *      - Capacitor: a pre-load script via the app's server config/plugin
 *        hook, or simply the build-time values (below).
 *   2. **Build-time** — Vite `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`,
 *      baked in at `npm run build`. This is the web/PWA path and the
 *      default for desktop/mobile CI builds (the anon key is public by
 *      design and RLS is the security boundary).
 *
 * Resolution is per-field: a runtime value wins when present, otherwise
 * the build-time value is used. With neither source the app runs in
 * fully-offline V1 mode (`hasSupabaseConfig() === false`), exactly as
 * before. The service-role key is never read here — it must never ship
 * in any client build.
 */

export interface SupabaseConfig {
  url: string | null;
  anonKey: string | null;
  source: 'window' | 'build' | 'mixed' | 'none';
}

interface RuntimeEnvShape {
  supabaseUrl?: unknown;
  supabaseAnonKey?: unknown;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Pure precedence logic (unit-tested): runtime > build, per field. */
export function resolveSupabaseConfig(
  runtime: RuntimeEnvShape | undefined,
  build: { url?: unknown; anonKey?: unknown },
): SupabaseConfig {
  const runtimeUrl = asNonEmptyString(runtime?.supabaseUrl);
  const runtimeAnonKey = asNonEmptyString(runtime?.supabaseAnonKey);
  const buildUrl = asNonEmptyString(build.url);
  const buildAnonKey = asNonEmptyString(build.anonKey);
  const url = runtimeUrl ?? buildUrl;
  const anonKey = runtimeAnonKey ?? buildAnonKey;
  const fromRuntime = runtimeUrl !== null || runtimeAnonKey !== null;
  const fromBuild = buildUrl !== null || buildAnonKey !== null;
  const source: SupabaseConfig['source'] =
    fromRuntime && fromBuild
      ? runtimeUrl && runtimeAnonKey
        ? 'window'
        : 'mixed'
      : fromRuntime
        ? 'window'
        : fromBuild
          ? 'build'
          : 'none';
  return { url, anonKey, source };
}

declare global {
  interface Window {
    __MYMUSIC_ENV__?: RuntimeEnvShape;
  }
}

/** Current effective config (runtime injection wins over build-time). */
export function getSupabaseConfig(): SupabaseConfig {
  const runtime =
    typeof globalThis !== 'undefined'
      ? (globalThis as { __MYMUSIC_ENV__?: RuntimeEnvShape }).__MYMUSIC_ENV__
      : undefined;
  return resolveSupabaseConfig(runtime, {
    url: import.meta.env.VITE_SUPABASE_URL as string | undefined,
    anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  });
}

export function hasSupabaseConfig(): boolean {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url && anonKey);
}
