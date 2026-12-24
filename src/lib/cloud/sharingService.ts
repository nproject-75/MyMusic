import type {
  AppConfigRow,
  CloudClient,
  CloudTrackRow,
  PublicCloudTrackRow,
  QuotaCounterRow,
  SharedTrackRow,
} from './types';
import { serviceErrorMessage } from './friendsService';

/**
 * Track ownership + sharing service. Owners manage their tracks;
 * friends/group members only ever *read* through the same RLS predicates
 * the database enforces (can_read_track).
 */

async function unwrap<T>(query: PromiseLike<{ data: T; error: unknown }>, fallback: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(serviceErrorMessage(error, fallback));
  return data;
}

export async function listMyTracks(client: CloudClient, userId: string): Promise<CloudTrackRow[]> {
  const data = await unwrap<CloudTrackRow[]>(
    client.from('tracks').select('*').eq('owner_id', userId).order('created_at', { ascending: false }),
    'Your uploaded songs could not be loaded.',
  );
  return data ?? [];
}

/**
 * The owner-public catalogue (public.cloud_tracks). Works with the anon
 * key and no session: RLS allows SELECT for everyone, so visitors load the
 * cloud library read-only and never see a login prompt.
 */
export async function listPublicCloudTracks(client: CloudClient): Promise<PublicCloudTrackRow[]> {
  const data = await unwrap<PublicCloudTrackRow[]>(
    client
      .from('cloud_tracks')
      .select('id, title, artist, album, year, genre, duration, fingerprint, file_size, storage_path, artwork_path, created_at')
      .order('created_at', { ascending: false }),
    'The cloud library could not be loaded.',
  );
  return data ?? [];
}

export async function listSharedWithMe(client: CloudClient): Promise<SharedTrackRow[]> {
  const { data, error } = await client.rpc('list_shared_with_me');
  if (error) throw new Error(serviceErrorMessage(error, 'Shared songs could not be loaded.'));
  return (data as SharedTrackRow[] | null) ?? [];
}

export async function setFriendVisibility(
  client: CloudClient,
  trackId: string,
  mode: 'private' | 'all_friends',
): Promise<void> {
  await unwrap(
    client.from('tracks').update({ friend_visibility: mode }).eq('id', trackId),
    'Sharing setting could not be saved.',
  );
}

export async function listFriendShares(client: CloudClient, trackId: string): Promise<string[]> {
  const data = await unwrap<{ user_id: string }[]>(
    client.from('friend_song_access').select('user_id').eq('track_id', trackId),
    'Friend shares could not be loaded.',
  );
  return (data ?? []).map((r) => r.user_id);
}

export async function shareWithFriend(client: CloudClient, trackId: string, friendId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client
      .from('friend_song_access')
      .insert({ track_id: trackId, user_id: friendId, shared_by: userId }),
    'Song could not be shared with this friend.',
  );
}

export async function unshareFriend(client: CloudClient, trackId: string, friendId: string): Promise<void> {
  await unwrap(
    client.from('friend_song_access').delete().eq('track_id', trackId).eq('user_id', friendId),
    'Share could not be removed.',
  );
}

export interface GroupShareRow {
  group_id: string;
  track_id: string;
}

export async function listGroupShares(client: CloudClient, trackId: string): Promise<string[]> {
  const data = await unwrap<GroupShareRow[]>(
    client.from('group_song_access').select('group_id, track_id').eq('track_id', trackId),
    'Group shares could not be loaded.',
  );
  return (data ?? []).map((r) => r.group_id);
}

export interface MyGroup {
  id: string;
  name: string;
  owner_id: string;
}

export async function listMyGroups(client: CloudClient, userId: string): Promise<MyGroup[]> {
  const memberships = await unwrap<{ group_id: string }[]>(
    client.from('group_members').select('group_id').eq('user_id', userId),
    'Groups could not be loaded.',
  );
  const ids = (memberships ?? []).map((m) => m.group_id);
  if (ids.length === 0) return [];
  const groups = await unwrap<MyGroup[]>(
    client.from('groups').select('id, name, owner_id').in('id', ids).order('created_at', { ascending: true }),
    'Groups could not be loaded.',
  );
  return groups ?? [];
}

export async function shareToGroup(client: CloudClient, trackId: string, groupId: string): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  await unwrap(
    client.from('group_song_access').insert({ track_id: trackId, group_id: groupId, shared_by: userId }),
    'Song could not be shared with this group.',
  );
}

export async function unshareGroup(client: CloudClient, trackId: string, groupId: string): Promise<void> {
  await unwrap(
    client.from('group_song_access').delete().eq('track_id', trackId).eq('group_id', groupId),
    'Group share could not be removed.',
  );
}

/** Owner-only delete: the track row first (quota trigger frees bytes),
 *  then the storage object best-effort (orphans are listed/cleanable in
 *  My Uploads). Friends cannot reach this path for others' tracks —
 *  RLS restricts DELETE on tracks to the owner. */
export async function deleteMyTrack(client: CloudClient, track: CloudTrackRow): Promise<void> {
  await unwrap(client.from('tracks').delete().eq('id', track.id), 'Song could not be deleted.');
  await client.storage.from('music').remove([track.storage_path]);
}

/** Lists objects under the owner's prefix that have no track row (failed
 *  finalizations), for the My Uploads orphan cleanup. */
export async function listOrphanObjects(
  client: CloudClient,
  userId: string,
  tracks: CloudTrackRow[],
): Promise<string[]> {
  const { data, error } = await client.storage.from('music').list(userId, { limit: 1000 });
  if (error) throw new Error(serviceErrorMessage(error, 'Storage listing failed.'));
  const known = new Set(tracks.map((t) => t.storage_path));
  return (data ?? [])
    .map((item: { name: string }) => `${userId}/${item.name}`)
    .filter((path: string) => !known.has(path));
}

export async function removeObjects(client: CloudClient, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await client.storage.from('music').remove(paths);
}

export async function getQuotaSummary(
  client: CloudClient,
  userId: string,
): Promise<{ config: AppConfigRow | null; counter: QuotaCounterRow | null }> {
  const config = await unwrap<AppConfigRow[]>(
    client.from('app_config').select('*').eq('id', true).limit(1),
    'Quota settings could not be loaded.',
  );
  const counter = await unwrap<QuotaCounterRow[]>(
    client.from('quota_counters').select('*').eq('user_id', userId).limit(1),
    'Quota usage could not be loaded.',
  );
  return { config: config?.[0] ?? null, counter: counter?.[0] ?? null };
}

/** Append a play to the owner's history view (own row only, RLS-enforced). */
export async function logCloudPlay(
  client: CloudClient,
  trackId: string,
  durationPlayedSeconds: number,
): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) return;
  const { error } = await client.from('listening_history').insert({
    user_id: userId,
    track_id: trackId,
    duration_played_seconds: Math.max(0, Math.round(durationPlayedSeconds)),
  });
  if (error) {
    // History logging must never break playback.
    console.warn('[mymusic] cloud play history insert failed', error);
  }
}

export async function setCloudFavorite(
  client: CloudClient,
  trackId: string,
  favorite: boolean,
): Promise<void> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in.');
  if (favorite) {
    await unwrap(
      client.from('favorites').insert({ user_id: userId, track_id: trackId }),
      'Could not save this favorite.',
    );
  } else {
    await unwrap(
      client.from('favorites').delete().eq('user_id', userId).eq('track_id', trackId),
      'Could not remove this favorite.',
    );
  }
}

export async function listMyFavoriteTrackIds(client: CloudClient, userId: string): Promise<Set<string>> {
  const data = await unwrap<{ track_id: string }[]>(
    client.from('favorites').select('track_id').eq('user_id', userId),
    'Favorites could not be loaded.',
  );
  return new Set((data ?? []).map((r) => r.track_id));
}
