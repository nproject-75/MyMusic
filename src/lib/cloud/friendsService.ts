import type {
  CloudClient,
  FriendProfile,
  FriendRequestRow,
  FriendRequestWithProfile,
  RespondRequestOutcome,
  UserSearchResult,
} from './types';
import { serviceErrorMessage as genericServiceErrorMessage } from './errors';

/**
 * Friends system service, adapted to migration 0002_friend_accounts.sql.
 * Authorization lives in RLS + the respond_request RPC; these functions
 * only shape requests/results and turn Postgres errors into readable
 * messages. Schema notes vs the archived architecture-A service:
 * friendships are canonical (user_id < friend_id), requests run
 * from_id -> to_id, and responding goes through respond_request()
 * which returns 'accepted' | 'declined' | 'blocked'.
 */

const PROFILE_COLUMNS = 'id, username, display_name, avatar_url, created_at';

function serviceErrorMessage(error: unknown, fallback: string): string {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message ?? '')
      : '';
  if (message.includes('duplicate key') || message.includes('one_pending')) {
    return 'There is already a pending request between you.';
  }
  if (message.includes('only the recipient')) {
    return 'Only the person who received the request can respond to it.';
  }
  if (message.includes('only the sender')) {
    return 'Only the person who sent the request can cancel it.';
  }
  if (message.includes('visible to friends only')) {
    return 'Play counts are visible to friends only.';
  }
  if (message.includes('already handled')) {
    return 'This request has already been handled.';
  }
  if (message.includes('violates check constraint') && message.includes('friend_requests_not_self')) {
    return 'You cannot send a friend request to yourself.';
  }
  return genericServiceErrorMessage(error, fallback);
}

async function unwrap<T>(query: PromiseLike<{ data: T; error: unknown }>, fallback: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(serviceErrorMessage(error, fallback));
  return data;
}

/** Username search via the search_users_by_username RPC (migration
 *  0003, ported from architecture A): min 2 chars enforced client- and
 *  server-side; each result carries is_self + friendship_state so the
 *  UI renders the right action without extra round-trips. */
export async function searchUsers(client: CloudClient, query: string): Promise<UserSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const { data, error } = await client.rpc('search_users_by_username', { p_query: q });
  if (error) throw new Error(serviceErrorMessage(error, 'User search failed.'));
  return (data as UserSearchResult[] | null) ?? [];
}

/** Cancel a request the caller SENT (migration 0003 RPC, sender-only,
 *  pending-only). Marks it declined server-side. */
export async function cancelFriendRequest(client: CloudClient, requestId: string): Promise<void> {
  const { error } = await client.rpc('cancel_friend_request', { p_request_id: requestId });
  if (error) throw new Error(serviceErrorMessage(error, 'Request could not be cancelled.'));
}

/** Total play count for a friend profile (migration 0003 RPC). The RPC
 *  raises for non-friends — callers treat that as "count not shown". */
export async function getFriendPlayCount(client: CloudClient, userId: string): Promise<number> {
  const { data, error } = await client.rpc('friend_play_count', { p_user_id: userId });
  if (error) throw new Error(serviceErrorMessage(error, 'Play count could not be loaded.'));
  const n = Number(data);
  return Number.isFinite(n) ? n : 0;
}

/** Ids of users who have blocked the caller (for friend-profile state). */
export async function listReceivedBlocks(client: CloudClient, userId: string): Promise<string[]> {
  const rows = await unwrap<{ blocker_id: string }[]>(
    client.from('blocks').select('blocker_id').eq('blocked_id', userId),
    'Block list could not be loaded.',
  );
  return (rows ?? []).map((r) => r.blocker_id);
}

export async function getProfile(client: CloudClient, userId: string): Promise<FriendProfile | null> {
  const data = await unwrap<FriendProfile[]>(
    client.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).limit(1),
    'Profile could not be loaded.',
  );
  return data?.[0] ?? null;
}

export async function listFriends(client: CloudClient, userId: string): Promise<FriendProfile[]> {
  const edges = await unwrap<{ user_id: string; friend_id: string }[]>(
    client.from('friendships').select('user_id, friend_id').or(`user_id.eq.${userId},friend_id.eq.${userId}`),
    'Friends could not be loaded.',
  );
  const otherIds = (edges ?? []).map((e) => (e.user_id === userId ? e.friend_id : e.user_id));
  if (otherIds.length === 0) return [];
  const profiles = await unwrap<FriendProfile[]>(
    client.from('profiles').select(PROFILE_COLUMNS).in('id', otherIds),
    'Friend profiles could not be loaded.',
  );
  return profiles ?? [];
}

async function requestsWithCounterparts(
  client: CloudClient,
  rows: FriendRequestRow[] | null,
  direction: 'incoming' | 'outgoing',
): Promise<FriendRequestWithProfile[]> {
  const requests = rows ?? [];
  if (requests.length === 0) return [];
  const counterpartId = (r: FriendRequestRow) => (direction === 'incoming' ? r.from_id : r.to_id);
  const profiles = await unwrap<FriendProfile[]>(
    client.from('profiles').select(PROFILE_COLUMNS).in('id', requests.map(counterpartId)),
    'Request profiles could not be loaded.',
  );
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
  return requests.map((r) => ({
    ...r,
    counterpart: byId.get(counterpartId(r)) ?? {
      id: counterpartId(r),
      username: 'unknown',
      display_name: 'Unknown user',
      avatar_url: null,
    },
  }));
}

export async function listIncomingRequests(client: CloudClient, userId: string): Promise<FriendRequestWithProfile[]> {
  const rows = await unwrap<FriendRequestRow[]>(
    client.from('friend_requests').select('*').eq('to_id', userId).eq('status', 'pending').order('created_at', { ascending: false }),
    'Friend requests could not be loaded.',
  );
  return requestsWithCounterparts(client, rows, 'incoming');
}

export async function listOutgoingRequests(client: CloudClient, userId: string): Promise<FriendRequestWithProfile[]> {
  const rows = await unwrap<FriendRequestRow[]>(
    client.from('friend_requests').select('*').eq('from_id', userId).eq('status', 'pending').order('created_at', { ascending: false }),
    'Sent requests could not be loaded.',
  );
  return requestsWithCounterparts(client, rows, 'outgoing');
}

export async function sendFriendRequest(client: CloudClient, recipientId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client.from('friend_requests').insert({ from_id: userId, to_id: recipientId }),
    'Friend request could not be sent.',
  );
}

/** Accept or decline a request the caller received, via the atomic
 *  respond_request RPC (migration 0002). Returns the RPC outcome —
 *  'blocked' means a block existed in either direction, so the
 *  friendship was severed and the request declined instead. */
export async function respondToFriendRequest(
  client: CloudClient,
  requestId: string,
  accept: boolean,
): Promise<RespondRequestOutcome> {
  const { data, error } = await client.rpc('respond_request', {
    p_request_id: requestId,
    p_accept: accept,
  });
  if (error) throw new Error(serviceErrorMessage(error, 'Request could not be updated.'));
  return (data as RespondRequestOutcome) ?? 'declined';
}

export async function removeFriend(client: CloudClient, otherUserId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  const [lo, hi] = userId < otherUserId ? [userId, otherUserId] : [otherUserId, userId];
  await unwrap(
    client.from('friendships').delete().eq('user_id', lo).eq('friend_id', hi),
    'Friend could not be removed.',
  );
}

export async function listBlocked(client: CloudClient, userId: string): Promise<FriendProfile[]> {
  const rows = await unwrap<{ blocked_id: string }[]>(
    client.from('blocks').select('blocked_id').eq('blocker_id', userId),
    'Blocked list could not be loaded.',
  );
  const ids = (rows ?? []).map((r) => r.blocked_id);
  if (ids.length === 0) return [];
  const profiles = await unwrap<FriendProfile[]>(
    client.from('profiles').select(PROFILE_COLUMNS).in('id', ids),
    'Blocked profiles could not be loaded.',
  );
  return profiles ?? [];
}

export async function blockUser(client: CloudClient, blockedId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client.from('blocks').insert({ blocker_id: userId, blocked_id: blockedId }),
    'User could not be blocked.',
  );
}

export async function unblockUser(client: CloudClient, blockedId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client.from('blocks').delete().eq('blocker_id', userId).eq('blocked_id', blockedId),
    'User could not be unblocked.',
  );
}
