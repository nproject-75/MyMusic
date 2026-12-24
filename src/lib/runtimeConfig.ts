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
 * Resolution is per-field: runtime (native shell) wins, then the
 * user-saved Settings config on this device (localStorage), then the
 * build-time value. With no source the app runs in
 * fully-offline V1 mode (`hasSupabaseConfig() === false`), exactly as
 * before. The service-role key is never read here — it must never ship
 * in any client build.
 */

export interface SupabaseConfig {
  url: string | null;
  anonKey: string | null;
  source: 'window' | 'local' | 'build' | 'mixed' | 'none';
}

/** localStorage key for the user-entered config from Settings (this device only). */
export const LOCAL_CONFIG_KEY = 'mymusic-supabase-config';

interface RuntimeEnvShape {
  supabaseUrl?: unknown;
  supabaseAnonKey?: unknown;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Pure precedence logic (unit-tested): runtime > local (Settings) > build, per field. */
export function resolveSupabaseConfig(
  runtime: RuntimeEnvShape | undefined,
  build: { url?: unknown; anonKey?: unknown },
  local?: RuntimeEnvShape | undefined,
): SupabaseConfig {
  const runtimeUrl = asNonEmptyString(runtime?.supabaseUrl);
  const runtimeAnonKey = asNonEmptyString(runtime?.supabaseAnonKey);
  const localUrl = asNonEmptyString(local?.supabaseUrl);
  const localAnonKey = asNonEmptyString(local?.supabaseAnonKey);
  const buildUrl = asNonEmptyString(build.url);
  const buildAnonKey = asNonEmptyString(build.anonKey);
  const url = runtimeUrl ?? localUrl ?? buildUrl;
  const anonKey = runtimeAnonKey ?? localAnonKey ?? buildAnonKey;
  const sourceOf = (value: string | null, r: string | null, l: string | null): string | null =>
    value === null ? null : r !== null && value === r ? 'window' : l !== null && value === l ? 'local' : 'build';
  const urlSource = sourceOf(url, runtimeUrl, localUrl);
  const keySource = sourceOf(anonKey, runtimeAnonKey, localAnonKey);
  const source: SupabaseConfig['source'] =
    urlSource !== null && urlSource === keySource
      ? (urlSource as SupabaseConfig['source'])
      : url !== null && anonKey !== null
        ? 'mixed'
        : ((urlSource ?? keySource ?? 'none') as SupabaseConfig['source']);
  return { url, anonKey, source };
}

/** User-saved config from Settings (localStorage on this device; never synced/hardcoded). */
export function readLocalConfig(): RuntimeEnvShape | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { url?: unknown; anonKey?: unknown; supabaseUrl?: unknown; supabaseAnonKey?: unknown };
    return { supabaseUrl: parsed.supabaseUrl ?? parsed.url, supabaseAnonKey: parsed.supabaseAnonKey ?? parsed.anonKey };
  } catch {
    return undefined;
  }
}

export function saveLocalConfig(url: string, anonKey: string): void {
  try {
    localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify({ url: url.trim(), anonKey: anonKey.trim() }));
  } catch {
    /* storage unavailable (private mode): caller shows its own failure note */
    throw new Error('This device could not save the config locally (storage unavailable).');
  }
}

export function clearLocalConfig(): void {
  try {
    localStorage.removeItem(LOCAL_CONFIG_KEY);
  } catch {
    /* ignore */
  }
}

export function hasLocalConfig(): boolean {
  const local = readLocalConfig();
  return Boolean(asNonEmptyString(local?.supabaseUrl) && asNonEmptyString(local?.supabaseAnonKey));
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
  return resolveSupabaseConfig(
    runtime,
    {
      url: import.meta.env.VITE_SUPABASE_URL as string | undefined,
      anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
    },
    readLocalConfig(),
  );
}

export function hasSupabaseConfig(): boolean {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url && anonKey);
}

export interface ConfigDiagnostic {
  mode: 'cloud-v2' | 'offline-v1';
  source: SupabaseConfig['source'];
  urlPresent: boolean;
  anonKeyPresent: boolean;
  /** Human-readable exact reason, shown in the UI status badge/settings. */
  reason: string;
}

/** Pure diagnostic derivation (unit-tested): mode + exact missing-piece reason. */
export function describeConfig(config: SupabaseConfig): ConfigDiagnostic {
  const urlPresent = Boolean(config.url);
  const anonKeyPresent = Boolean(config.anonKey);
  if (urlPresent && anonKeyPresent) {
    const reason =
      config.source === 'window'
        ? 'Supabase config injected at runtime by the native shell (window.__MYMUSIC_ENV__).'
        : config.source === 'local'
          ? 'Supabase config saved in Settings on this device (local storage).'
          : config.source === 'build'
          ? 'Supabase config baked in at build time (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).'
          : config.source === 'mixed'
            ? 'Supabase config mixed: runtime-injected and build-time values combined.'
            : 'Supabase config present.';
    return { mode: 'cloud-v2', source: config.source, urlPresent, anonKeyPresent, reason };
  }
  const missing: string[] = [];
  if (!urlPresent) missing.push('Supabase URL missing — set MYMUSIC_SUPABASE_URL (runtime) or VITE_SUPABASE_URL (build-time)');
  if (!anonKeyPresent) missing.push('Supabase anon key missing — set MYMUSIC_SUPABASE_ANON_KEY (runtime) or VITE_SUPABASE_ANON_KEY (build-time)');
  return { mode: 'offline-v1', source: config.source, urlPresent, anonKeyPresent, reason: missing.join('; ') };
}

export function getConfigDiagnostic(): ConfigDiagnostic {
  return describeConfig(getSupabaseConfig());
}
