import { db } from '../db';
import type { Playlist } from '../../types';
import type { CloudClient } from './types';
import { serviceErrorMessage } from './errors';
import {
  isSyncRef,
  mergeFavorites,
  mergeHistory,
  mergePlaylists,
  playlistNameKey,
  toLocalRef,
  toSyncRef,
  type FavoriteEntry,
  type HistoryEntry,
  type PlaylistEntry,
} from './syncEngine';

/**
 * Offline-first sync — IO layer.
 *
 * Dexie stays the local source of truth. Local mutations (funnelled
 * through lib/library.ts) append to the local journals + dirty queue via
 * the note* functions below; a sync cycle then re-merges FULL local and
 * remote state (queue rows are durable triggers, never payloads to
 * blindly replay) and applies the winners on both sides.
 *
 * INVARIANT: this module only moves refs and metadata (names, timestamps,
 * seconds). It never reads `files` rows, never touches audio/artwork
 * blobs, and never calls storage upload — local audio NEVER leaves the
 * device. The sync test suite proves this with an instrumented client.
 */

// ---------------------------------------------------------------------
// Journal notes — called by library.ts mutation funnels. Local-only,
// fast, and never allowed to throw into the caller's mutation path:
// sync is best-effort, and the next full merge reconciles regardless.
// ---------------------------------------------------------------------

async function enqueue(kind: 'favorite' | 'playlist' | 'history', refKey: string): Promise<void> {
  const rows = await db.syncQueue.toArray();
  if (rows.some((r) => r.kind === kind && r.refKey === refKey)) return;
  await db.syncQueue.add({ kind, refKey, queuedAt: Date.now() });
}

export async function noteFavoriteMutation(ref: string, liked: boolean): Promise<void> {
  try {
    const now = Date.now();
    await db.favoriteSync.put({
      ref,
      likedAt: liked ? now : null,
      deletedAt: liked ? null : now,
    });
    await enqueue('favorite', ref);
  } catch {
    /* journal is best-effort; full merges reconcile */
  }
}

export async function notePlaylistMutation(playlist: Playlist): Promise<void> {
  try {
    const nameKey = playlistNameKey(playlist.name);
    await db.playlistSync.put({
      nameKey,
      name: playlist.name,
      updatedAt: playlist.updatedAt,
      deletedAt: null,
    });
    await enqueue('playlist', nameKey);
  } catch {
    /* best-effort */
  }
}

export async function notePlaylistDeleted(name: string): Promise<void> {
  try {
    const nameKey = playlistNameKey(name);
    const now = Date.now();
    await db.playlistSync.put({ nameKey, name, updatedAt: now, deletedAt: now });
    await enqueue('playlist', nameKey);
  } catch {
    /* best-effort */
  }
}

export async function notePlaylistRenamed(oldName: string, playlist: Playlist): Promise<void> {
  try {
    await notePlaylistDeleted(oldName);
    await notePlaylistMutation(playlist);
  } catch {
    /* best-effort */
  }
}

export async function noteHistoryMutation(trackId: string): Promise<void> {
  try {
    await enqueue('history', trackId);
  } catch {
    /* best-effort */
  }
}

// ---------------------------------------------------------------------
// Sync cycle
// ---------------------------------------------------------------------

export interface SyncCycleResult {
  /** Active likes after merge (toast copy). */
  likes: number;
  /** Active playlists after merge (toast copy). */
  playlists: number;
}

const msOf = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const isoOf = (ms: number): string => new Date(ms > 0 ? ms : Date.now()).toISOString();

function newPlaylistId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `pl-${uuid ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

async function must<T>(query: PromiseLike<{ data: T; error: unknown }>, fallback: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(serviceErrorMessage(error, fallback));
  return data;
}

/**
 * One full merge cycle for the signed-in user: build local entries,
 * fetch remote rows, merge per syncEngine rules, apply winners locally
 * (Dexie) and remotely (0002 tables), garbage-collect expired
 * tombstones, clear the dirty queue. Throws on any remote error so the
 * caller keeps the queue for the next attempt (all applies are
 * idempotent, so partial progress is safe to redo).
 */
export async function runSyncCycle(client: CloudClient, userId: string): Promise<SyncCycleResult> {
  const now = Date.now();

  // --- fingerprint maps (local tracks only; blobs are never read) ---
  const tracks = await db.tracks.toArray();
  const byAddedAt = [...tracks].sort((a, b) => a.addedAt - b.addedAt);
  const fingerprintByLocalRef = new Map<string, string>();
  const localRefByFingerprint = new Map<string, string>();
  for (const track of byAddedAt) {
    if (!track.fingerprint) continue;
    fingerprintByLocalRef.set(track.id, track.fingerprint);
    if (!localRefByFingerprint.has(track.fingerprint)) {
      localRefByFingerprint.set(track.fingerprint, track.id);
    }
  }
  const resolveLocalRef = (syncRef: string): string | null => toLocalRef(syncRef, localRefByFingerprint);
  const resolveSyncRef = (localRef: string): string | null => toSyncRef(localRef, fingerprintByLocalRef);

  // --- local favorites (journal + legacy derivations) ---
  const favoriteSyncRows = await db.favoriteSync.toArray();
  const localFavByRef = new Map<string, { liked: boolean; version: number }>();
  for (const row of favoriteSyncRows) {
    if (row.likedAt != null) localFavByRef.set(row.ref, { liked: true, version: row.likedAt });
    else if (row.deletedAt != null) localFavByRef.set(row.ref, { liked: false, version: row.deletedAt });
  }
  // Legacy likes recorded before journaling existed (version 0: any
  // real tombstone/like event beats them, which is the safe direction).
  for (const row of await db.favorites.toArray()) {
    if (!localFavByRef.has(row.ref)) localFavByRef.set(row.ref, { liked: true, version: 0 });
  }
  for (const track of tracks) {
    if (track.favorite && !localFavByRef.has(track.id)) {
      localFavByRef.set(track.id, { liked: true, version: 0 });
    }
  }
  const localFavBySync = new Map<string, { localRef: string; liked: boolean; version: number }>();
  const localFavoriteEntries: FavoriteEntry[] = [];
  for (const [localRef, state] of localFavByRef) {
    const syncRef = resolveSyncRef(localRef);
    if (!syncRef) continue; // no fingerprint: stays device-local
    localFavBySync.set(syncRef, { localRef, ...state });
    localFavoriteEntries.push({ syncRef, liked: state.liked, version: state.version });
  }

  // --- local playlists (table rows + journal tombstones) ---
  const playlistRows = await db.playlists.toArray();
  const playlistJournal = new Map((await db.playlistSync.toArray()).map((r) => [r.nameKey, r]));
  const localPlaylistRowByKey = new Map<string, Playlist>();
  for (const row of playlistRows) {
    const key = playlistNameKey(row.name);
    const existing = localPlaylistRowByKey.get(key);
    if (!existing || row.updatedAt > existing.updatedAt) localPlaylistRowByKey.set(key, row);
  }
  const localPlaylistEntries: PlaylistEntry[] = [];
  const localPlaylistByKey = new Map<string, PlaylistEntry>();
  const considerLocalPlaylist = (entry: PlaylistEntry) => {
    const existing = localPlaylistByKey.get(entry.nameKey);
    if (!existing || entry.version > existing.version || (entry.version === existing.version && entry.deleted && !existing.deleted)) {
      localPlaylistByKey.set(entry.nameKey, entry);
    }
  };
  for (const row of localPlaylistRowByKey.values()) {
    const key = playlistNameKey(row.name);
    const journal = playlistJournal.get(key);
    const journalDeleted = journal?.deletedAt ?? null;
    const deleted = journalDeleted != null && journalDeleted >= row.updatedAt;
    const entry: PlaylistEntry = {
      nameKey: key,
      name: row.name,
      description: row.description ?? null,
      syncRefs: deleted ? [] : row.trackIds.map((r) => resolveSyncRef(r)).filter((r): r is string => r != null),
      version: deleted ? (journalDeleted as number) : Math.max(row.updatedAt, journal?.updatedAt ?? 0),
      deleted,
    };
    considerLocalPlaylist(entry);
  }
  for (const journal of playlistJournal.values()) {
    if (journal.deletedAt == null) continue;
    if (localPlaylistRowByKey.has(journal.nameKey)) continue; // handled above
    considerLocalPlaylist({
      nameKey: journal.nameKey,
      name: journal.name,
      description: null,
      syncRefs: [],
      version: journal.deletedAt,
      deleted: true,
    });
  }
  localPlaylistEntries.push(...localPlaylistByKey.values());

  // --- local history ---
  const playRows = await db.plays.toArray();
  const localHistoryEntries: HistoryEntry[] = [];
  const playIdsByKey = new Map<string, number[]>();
  for (const play of playRows) {
    const syncRef = resolveSyncRef(play.trackId);
    if (!syncRef || play.id == null) continue;
    localHistoryEntries.push({ syncRef, playedAt: play.playedAt });
    const key = `${syncRef}|${play.playedAt}`;
    playIdsByKey.set(key, [...(playIdsByKey.get(key) ?? []), play.id]);
  }

  // --- remote state (migration 0002 tables; own rows via RLS) ---
  const remoteFavRows = await must<{ track_ref: string; created_at: string; deleted_at: string | null }[]>(
    client.from('user_favorites').select('track_ref, created_at, deleted_at').eq('user_id', userId),
    'Favorites could not be loaded for sync.',
  );
  const remoteFavoriteEntries: FavoriteEntry[] = [];
  const remoteFavByRef = new Map<string, FavoriteEntry>();
  for (const row of remoteFavRows ?? []) {
    if (!isSyncRef(row.track_ref)) continue;
    const entry: FavoriteEntry = {
      syncRef: row.track_ref,
      liked: row.deleted_at == null,
      version: msOf(row.deleted_at ?? row.created_at),
    };
    remoteFavoriteEntries.push(entry);
    remoteFavByRef.set(entry.syncRef, entry);
  }

  const remotePlaylistRows = await must<
    { id: string; name: string; description: string | null; track_refs: string[] | null; updated_at: string; deleted_at: string | null }[]
  >(
    client.from('user_playlists').select('id, name, description, track_refs, updated_at, deleted_at').eq('user_id', userId),
    'Playlists could not be loaded for sync.',
  );
  const remotePlaylistEntries: PlaylistEntry[] = [];
  const remotePlaylistByKey = new Map<string, PlaylistEntry>();
  for (const row of remotePlaylistRows ?? []) {
    const entry: PlaylistEntry = {
      nameKey: playlistNameKey(row.name),
      name: row.name,
      description: row.description ?? null,
      syncRefs: (row.track_refs ?? []).filter(isSyncRef),
      version: msOf(row.deleted_at ?? row.updated_at),
      deleted: row.deleted_at != null,
      remoteId: row.id,
    };
    const existing = remotePlaylistByKey.get(entry.nameKey);
    if (!existing || entry.version > existing.version || (entry.version === existing.version && entry.deleted)) {
      remotePlaylistByKey.set(entry.nameKey, entry);
    }
  }
  remotePlaylistEntries.push(...remotePlaylistByKey.values());

  const remoteHistoryRows = await must<{ track_ref: string; played_at: string }[]>(
    client.from('listening_history').select('track_ref, played_at').eq('user_id', userId).limit(10000),
    'Listening history could not be loaded for sync.',
  );
  const remoteHistoryEntries: HistoryEntry[] = (remoteHistoryRows ?? [])
    .filter((r) => isSyncRef(r.track_ref))
    .map((r) => ({ syncRef: r.track_ref, playedAt: msOf(r.played_at) }));

  // --- merge ---
  const favMerge = mergeFavorites(localFavoriteEntries, remoteFavoriteEntries, now);
  const playlistMerge = mergePlaylists(localPlaylistEntries, remotePlaylistEntries, now);
  const historyMerge = mergeHistory(localHistoryEntries, remoteHistoryEntries);

  // --- favorites: push diffs, apply diffs, GC ---
  for (const entry of favMerge.merged) {
    const remoteNow = remoteFavByRef.get(entry.syncRef);
    if (!remoteNow || remoteNow.liked !== entry.liked || remoteNow.version !== entry.version) {
      const ts = isoOf(entry.version);
      await must(
        client.from('user_favorites').upsert(
          {
            user_id: userId,
            track_ref: entry.syncRef,
            created_at: ts,
            deleted_at: entry.liked ? null : ts,
          },
          { onConflict: 'user_id,track_ref' },
        ),
        'A like could not be synced.',
      );
    }
    const localNow = localFavBySync.get(entry.syncRef);
    const localRef = localNow?.localRef ?? resolveLocalRef(entry.syncRef);
    if (localRef && (!localNow || localNow.liked !== entry.liked || localNow.version !== entry.version)) {
      if (entry.syncRef.startsWith('cloud:')) {
        if (entry.liked) await db.favorites.put({ ref: localRef });
        else await db.favorites.delete(localRef);
      } else if (tracks.some((t) => t.id === localRef)) {
        await db.tracks.update(localRef, { favorite: entry.liked, updatedAt: entry.version });
      }
      await db.favoriteSync.put({
        ref: localRef,
        likedAt: entry.liked ? entry.version : null,
        deletedAt: entry.liked ? null : entry.version,
      });
    }
  }
  for (const syncRef of favMerge.expiredTombstones) {
    await must(
      client.from('user_favorites').delete().eq('user_id', userId).eq('track_ref', syncRef),
      'An expired like tombstone could not be collected.',
    );
    const localRef = resolveLocalRef(syncRef);
    if (localRef) {
      await db.favoriteSync.delete(localRef);
      if (syncRef.startsWith('cloud:')) await db.favorites.delete(localRef);
    }
  }

  // --- playlists: push diffs, apply diffs, GC ---
  const sameRefs = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (const entry of playlistMerge.merged) {
    const remoteNow = remotePlaylistByKey.get(entry.nameKey);
    const remoteDiffers =
      !remoteNow ||
      remoteNow.deleted !== entry.deleted ||
      remoteNow.version !== entry.version ||
      remoteNow.name !== entry.name ||
      remoteNow.description !== entry.description ||
      !sameRefs(remoteNow.syncRefs, entry.syncRefs);
    if (remoteDiffers) {
      const payload = {
        name: entry.name,
        description: entry.description,
        track_refs: entry.syncRefs,
        updated_at: isoOf(entry.version),
        deleted_at: entry.deleted ? isoOf(entry.version) : null,
      };
      if (remoteNow?.remoteId) {
        await must(
          client.from('user_playlists').update(payload).eq('id', remoteNow.remoteId).eq('user_id', userId),
          'A playlist could not be synced.',
        );
      } else {
        await must(
          client.from('user_playlists').insert({ ...payload, user_id: userId }),
          'A playlist could not be synced.',
        );
      }
    }

    const localNow = localPlaylistByKey.get(entry.nameKey);
    const localDiffers =
      !localNow ||
      localNow.deleted !== entry.deleted ||
      localNow.version !== entry.version ||
      localNow.name !== entry.name ||
      localNow.description !== entry.description ||
      !sameRefs(localNow.syncRefs, entry.syncRefs);
    if (localDiffers) {
      const row = localPlaylistRowByKey.get(entry.nameKey);
      if (entry.deleted) {
        if (row) await db.playlists.delete(row.id);
        await db.playlistSync.put({ nameKey: entry.nameKey, name: entry.name, updatedAt: entry.version, deletedAt: entry.version });
      } else {
        const trackIds = entry.syncRefs
          .map((r) => resolveLocalRef(r))
          .filter((r): r is string => r != null);
        const description = entry.description ?? undefined;
        if (row) {
          await db.playlists.update(row.id, {
            name: entry.name,
            description,
            trackIds,
            updatedAt: entry.version,
          });
        } else {
          await db.playlists.add({
            id: newPlaylistId(),
            name: entry.name,
            description,
            trackIds,
            createdAt: entry.version,
            updatedAt: entry.version,
          });
        }
        await db.playlistSync.put({ nameKey: entry.nameKey, name: entry.name, updatedAt: entry.version, deletedAt: null });
      }
    }
  }
  for (const expired of playlistMerge.expiredTombstones) {
    if (expired.remoteId) {
      await must(
        client.from('user_playlists').delete().eq('id', expired.remoteId).eq('user_id', userId),
        'An expired playlist tombstone could not be collected.',
      );
    }
    await db.playlistSync.delete(expired.nameKey);
  }

  // --- history: push new plays, pull missing plays, mark synced ---
  if (historyMerge.toPush.length > 0) {
    const rows = historyMerge.toPush.map((e) => ({
      user_id: userId,
      track_ref: e.syncRef,
      played_at: isoOf(e.playedAt),
      seconds: null,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await must(client.from('listening_history').insert(rows.slice(i, i + 500)), 'History could not be synced.');
    }
  }
  const remoteHistoryKeys = new Set(remoteHistoryEntries.map((e) => `${e.syncRef}|${e.playedAt}`));
  const syncedIds: number[] = [];
  for (const [key, ids] of playIdsByKey) {
    if (remoteHistoryKeys.has(key)) syncedIds.push(...ids);
  }
  for (const e of historyMerge.toPush) {
    syncedIds.push(...(playIdsByKey.get(`${e.syncRef}|${e.playedAt}`) ?? []));
  }
  if (syncedIds.length > 0) {
    await db.plays.bulkUpdate(syncedIds.map((id) => ({ key: id, changes: { synced: true } })));
  }
  for (const e of historyMerge.toPull) {
    const localRef = resolveLocalRef(e.syncRef);
    if (!localRef) continue;
    await db.plays.add({ trackId: localRef, playedAt: e.playedAt, synced: true });
  }

  // --- success: dirty queue is fully reconciled ---
  await db.syncQueue.clear();

  return {
    likes: favMerge.merged.filter((e) => e.liked).length,
    playlists: playlistMerge.merged.filter((e) => !e.deleted).length,
  };
}
