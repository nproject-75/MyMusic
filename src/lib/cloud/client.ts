import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CloudClient } from './types';
import { getSupabaseConfig } from '../runtimeConfig';

/**
 * Cloud (Supabase) client, created only when config is present.
 *
 * Config sources (see src/lib/runtimeConfig.ts): a native-shell injected
 * `window.__MYMUSIC_ENV__` wins per-field over build-time Vite env vars.
 * Resolution happens on every call and the client is rebuilt if the
 * resolved config changes, so runtime injection works even when app JS
 * evaluated before the shell value landed.
 *
 * V1 constraint: with no config the app must behave exactly as before —
 * local library and playback never touch the network. Cloud pages render
 * a "not configured" state instead of failing.
 */

/** Build-time-only flag kept for compatibility; prefer hasSupabaseConfig(). */
export const isCloudConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY,
);

let cached: { url: string; anonKey: string; client: SupabaseClient } | null = null;

export function getSupabase(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;
  if (cached && cached.url === url && cached.anonKey === anonKey) return cached.client;
  const client = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cached = { url, anonKey, client };
  return client;
}

/** Adapt the real Supabase client to the structural CloudClient. */
export function getCloudClient(): CloudClient | null {
  const sb = getSupabase();
  if (!sb) return null;
  const { url, anonKey } = getSupabaseConfig();
  return {
    from: (table: string) => sb.from(table),
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      const result = await sb.rpc(fn, args);
      return { data: result.data as unknown, error: result.error };
    },
    storage: { from: (bucket: string) => sb.storage.from(bucket) },
    functions: {
      invoke: async (fn: string, opts?: { body?: unknown }) => {
        const result = await sb.functions.invoke(fn, opts as Parameters<typeof sb.functions.invoke>[1]);
        return { data: result.data as unknown, error: result.error };
      },
    },
    getAccessToken: async () => {
      const { data } = await sb.auth.getSession();
      return data.session?.access_token ?? null;
    },
    getUserId: async () => {
      const { data } = await sb.auth.getUser();
      return data.user?.id ?? null;
    },
    storageBaseUrl: url as string,
    anonKey: anonKey as string,
  };
  // (url/anonKey above are the currently-resolved runtime-or-build values)
}
