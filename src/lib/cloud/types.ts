/** Shared shapes for the Supabase cloud layer (architecture B). */

/**
 * Owner-public catalogue row (public.cloud_tracks, migration 0001_init.sql).
 * Readable by anon visitors; only the owner-role JWT may write (RLS).
 */
export interface PublicCloudTrackRow {
  id: string;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  genre: string | null;
  /** Duration in seconds. */
  duration: number;
  fingerprint: string | null;
  file_size: number;
  storage_path: string;
  artwork_path: string | null;
  created_at: string;
}

/**
 * Minimal structural client used by cloud services. The real Supabase
 * client is adapted to this shape in client.ts; tests inject fakes with
 * the same surface. Query-builder calls return thenables, hence `any`
 * at the boundary — row shapes are re-checked against the types above.
 */
export interface CloudClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  storage: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (bucket: string) => any;
  };
  functions: {
    invoke: (
      fn: string,
      opts?: { body?: unknown },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  getAccessToken: () => Promise<string | null>;
  getUserId: () => Promise<string | null>;
  /** Project URL + anon key, for the raw XHR uploader (progress/abort). */
  storageBaseUrl: string;
  anonKey: string;
}
