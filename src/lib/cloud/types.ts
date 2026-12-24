/** Shared shapes for the Supabase cloud layer (Phase 2). */

export interface CloudTrackRow {
  id: string;
  owner_id: string;
  title: string;
  artist: string;
  album: string;
  album_artist?: string;
  duration_seconds: number;
  mime_type: string;
  file_name: string;
  file_size_bytes: number;
  fingerprint: string | null;
  storage_path: string;
  year: number | null;
  genre: string | null;
  lyrics: string | null;
  accent: string | null;
  accent_alt: string | null;
  friend_visibility: 'private' | 'all_friends';
  created_at: string;
  updated_at?: string;
}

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

export interface SharedTrackRow extends CloudTrackRow {
  owner_username: string | null;
  owner_display_name: string | null;
  via: 'selected_friend' | 'all_friends' | 'group';
  via_label: string | null;
}

export interface FriendProfile {
  id: string;
  username: string;
  display_name: string;
  avatar_path: string | null;
}

export interface UserSearchResult extends FriendProfile {
  is_self: boolean;
  friendship_state: 'self' | 'friends' | 'request_sent' | 'request_received' | 'none';
}

export interface FriendRequestRow {
  id: string;
  sender_id: string;
  recipient_id: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  created_at: string;
  responded_at: string | null;
}

export interface FriendRequestWithProfile extends FriendRequestRow {
  counterpart: FriendProfile;
}

export interface ReservationRow {
  id: string;
  user_id: string;
  track_id: string;
  size_bytes: number;
  status: 'held' | 'committed' | 'released' | 'expired';
  expires_at: string;
}

export interface AppConfigRow {
  provider_storage_limit_bytes: number;
  provider_max_file_bytes: number;
  provider_headroom_bytes: number;
  provider_reserved_bytes: number;
  provider_used_bytes: number;
  max_file_bytes: number;
  personal_quota_bytes: number;
  shared_quota_bytes: number;
  reservation_ttl_minutes: number;
}

export interface QuotaCounterRow {
  user_id: string;
  reserved_bytes: number;
  used_bytes: number;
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
