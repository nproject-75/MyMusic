import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './cloud/client';
import type { Database } from './database.types';

/**
 * Typed Supabase client for the hybrid cloud foundation.
 *
 * Configuration is resolved by src/lib/runtimeConfig.ts. Its build-time
 * sources are VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY; native shells
 * may instead inject MYMUSIC_SUPABASE_URL / MYMUSIC_SUPABASE_ANON_KEY at
 * runtime, and Settings can save values on this device. The anon key is
 * public by design — never put a service-role key in this client.
 *
 * When no complete configuration is available, getSupabaseClient() and
 * `supabase` are null. Callers must treat null as local/offline mode; the
 * local library never depends on this client being present.
 */
export function getSupabaseClient(): SupabaseClient<Database> | null {
  try {
    return getSupabase() as SupabaseClient<Database> | null;
  } catch {
    // A malformed URL must not crash the local app or spam the console.
    return null;
  }
}

/** Import-time client snapshot. Prefer getSupabaseClient() in new code. */
export const supabase: SupabaseClient<Database> | null = getSupabaseClient();

/** True when the import-time snapshot found a complete Supabase config. */
export const isCloudEnabled: boolean = supabase !== null;
