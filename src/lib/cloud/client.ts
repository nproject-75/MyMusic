import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CloudClient } from './types';

/**
 * Cloud (Supabase) client, created only when env vars are present.
 *
 * V1 constraint: with no `.env` values the app must behave exactly as
 * before — local library and playback never touch the network. Cloud
 * pages check `isCloudConfigured()` and render a "not configured" state
 * instead of failing.
 */

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isCloudConfigured = Boolean(url && anonKey);

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isCloudConfigured) return null;
  if (!client) {
    client = createClient(url as string, anonKey as string, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}

/** Adapt the real Supabase client to the structural CloudClient. */
export function getCloudClient(): CloudClient | null {
  const sb = getSupabase();
  if (!sb) return null;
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
}
