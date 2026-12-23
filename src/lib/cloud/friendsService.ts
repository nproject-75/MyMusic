import type {
  CloudClient,
  FriendProfile,
  FriendRequestRow,
  FriendRequestWithProfile,
  UserSearchResult,
} from './types';

/**
 * Friends system service. All authorization lives in RLS + RPCs
 * (migration 06); these functions only shape requests/results and turn
 * Postgres errors into readable messages.
 */

export function serviceErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message);
    if (message.includes('duplicate key') || message.includes('one_pending')) {
      return 'There is already a pending request between you.';
    }
    if (message.includes('already friends') || message.includes('are_friends')) {
      return 'You are already friends.';
    }
    return message || fallback;
  }
  return fallback;
}

async function unwrap<T>(query: PromiseLike<{ data: T; error: unknown }>, fallback: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(serviceErrorMessage(error, fallback));
  return data;
}

export async function searchUsers(client: CloudClient, query: string): Promise<UserSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const data = await client.rpc('search_users_by_username', { p_query: q });
  if (data.error) throw new Error(serviceErrorMessage(data.error, 'User search failed.'));
  return (data.data as UserSearchResult[] | null) ?? [];
}

export async function getProfile(client: CloudClient, userId: string): Promise<FriendProfile | null> {
  const data = await unwrap<FriendProfile[]>(
    client.from('profiles').select('id, username, display_name, avatar_path').eq('id', userId).limit(1),
    'Profile could not be loaded.',
  );
  return data?.[0] ?? null;
}

export async function listFriends(client: CloudClient, userId: string): Promise<FriendProfile[]> {
  const edges = await unwrap<{ user_a_id: string; user_b_id: string }[]>(
    client.from('friendships').select('user_a_id, user_b_id').or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`),
    'Friends could not be loaded.',
  );
  const otherIds = (edges ?? []).map((e) => (e.user_a_id === userId ? e.user_b_id : e.user_a_id));
  if (otherIds.length === 0) return [];
  const profiles = await unwrap<FriendProfile[]>(
    client.from('profiles').select('id, username, display_name, avatar_path').in('id', otherIds),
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
  const ids = requests.map((r) => (direction === 'incoming' ? r.sender_id : r.recipient_id));
  const profiles = await unwrap<FriendProfile[]>(
    client.from('profiles').select('id, username, display_name, avatar_path').in('id', ids),
    'Request profiles could not be loaded.',
  );
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
  return requests.map((r) => ({
    ...r,
    counterpart: byId.get(direction === 'incoming' ? r.sender_id : r.recipient_id) ?? {
      id: direction === 'incoming' ? r.sender_id : r.recipient_id,
      username: 'unknown',
      display_name: 'Unknown user',
      avatar_path: null,
    },
  }));
}

export async function listIncomingRequests(client: CloudClient, userId: string): Promise<FriendRequestWithProfile[]> {
  const rows = await unwrap<FriendRequestRow[]>(
    client.from('friend_requests').select('*').eq('recipient_id', userId).eq('status', 'pending').order('created_at', { ascending: false }),
    'Friend requests could not be loaded.',
  );
  return requestsWithCounterparts(client, rows, 'incoming');
}

export async function listOutgoingRequests(client: CloudClient, userId: string): Promise<FriendRequestWithProfile[]> {
  const rows = await unwrap<FriendRequestRow[]>(
    client.from('friend_requests').select('*').eq('sender_id', userId).eq('status', 'pending').order('created_at', { ascending: false }),
    'Sent requests could not be loaded.',
  );
  return requestsWithCounterparts(client, rows, 'outgoing');
}

export async function sendFriendRequest(client: CloudClient, recipientId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client.from('friend_requests').insert({ sender_id: userId, recipient_id: recipientId }),
    'Friend request could not be sent.',
  );
}

export type FriendRequestAction = 'accept' | 'reject' | 'cancel';

export async function respondToFriendRequest(
  client: CloudClient,
  requestId: string,
  action: FriendRequestAction,
): Promise<FriendRequestRow> {
  const { data, error } = await client.rpc('respond_to_friend_request', {
    p_request_id: requestId,
    p_action: action,
  });
  if (error) throw new Error(serviceErrorMessage(error, 'Request could not be updated.'));
  return data as FriendRequestRow;
}

export async function removeFriend(client: CloudClient, otherUserId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  const [a, b] = userId < otherUserId ? [userId, otherUserId] : [otherUserId, userId];
  await unwrap(
    client.from('friendships').delete().eq('user_a_id', a).eq('user_b_id', b),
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
    client.from('profiles').select('id, username, display_name, avatar_path').in('id', ids),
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
