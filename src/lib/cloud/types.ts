/** Shared shapes for the Supabase cloud layer (architecture B core +
 *  the optional friend-account foundation from migration 0002). */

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
 * Friend-account profile row (public.profiles, migration
 * 0002_friend_accounts.sql). `avatar_url` stores the OBJECT PATH inside
 * the private `avatars` bucket (e.g. `<uid>/avatar-123.png`), not a URL:
 * display always goes through createSignedUrl (see profileService), so
 * avatars never leak a permanent public link.
 */
export interface FriendProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  /** Profile creation time (friend profile page "joined" line). */
  created_at?: string | null;
}

/**
 * One row of search_users_by_username() (migration 0003): a minimal
 * profile plus the caller's relationship state toward that user.
 * 'blocked' means a block exists in either direction.
 */
export type FriendshipState =
  | 'self'
  | 'friends'
  | 'request_sent'
  | 'request_received'
  | 'blocked'
  | 'none';

export interface UserSearchResult extends FriendProfile {
  is_self: boolean;
  friendship_state: FriendshipState;
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'declined';

/** public.friend_requests row (migration 0002): from_id sent it, to_id
 *  is the only user allowed to respond (RLS + respond_request RPC). */
export interface FriendRequestRow {
  id: string;
  from_id: string;
  to_id: string;
  status: FriendRequestStatus;
  created_at: string;
  responded_at: string | null;
}

/** A friend request joined with the other party's profile. */
export interface FriendRequestWithProfile extends FriendRequestRow {
  counterpart: FriendProfile;
}

/** Outcome of the respond_request() RPC (migration 0002). 'blocked'
 *  means a block existed in either direction: the friendship was
 *  severed and the request declined instead of accepted. */
export type RespondRequestOutcome = 'accepted' | 'declined' | 'blocked';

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
