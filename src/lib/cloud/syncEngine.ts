/**
 * Offline-first sync — PURE merge engine (no Dexie, no network).
 *
 * "Sync refs" are the cross-device identities stored in the 0002 tables:
 *   - `cloud:<uuid>`        — public catalogue track (same everywhere)
 *   - `local:<fingerprint>` — a device-local file, identified by content
 *                             fingerprint so the same file imported on
 *                             another device matches.
 * Local TrackRefs (`local:<dexieId>`) are translated to sync refs at the
 * IO boundary (syncLocal.ts); everything here works in sync-ref space.
 *
 * Merge rules (per spec): favorites union with last-write-wins (a newer
 * tombstone beats an older like and vice versa); playlists merge by name
 * with newer updated_at winning; history is an append-only union.
 * Tombstones expire after 90 days.
 */

export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const SYNC_REF_PATTERN = /^(cloud:|local:)[^\s]+$/;

export function isSyncRef(value: unknown): value is string {
  return typeof value === 'string' && SYNC_REF_PATTERN.test(value);
}

/** Playlist identity for sync: trimmed, lower-cased name. */
export function playlistNameKey(name: string): string {
  return name.trim().toLowerCase();
}

// ---------------------------------------------------------------------
// Ref translation (local TrackRef <-> sync ref)
// ---------------------------------------------------------------------

/**
 * Local TrackRef -> sync ref. Cloud refs pass through; local refs need a
 * known fingerprint (tracks imported by this app always have one). Rows
 * without a fingerprint cannot match across devices and are skipped by
 * the caller (they stay device-local, never uploaded half-identifiable).
 */
export function toSyncRef(
  localRef: string,
  fingerprintByLocalRef: ReadonlyMap<string, string>,
): string | null {
  if (localRef.startsWith('cloud:')) return localRef;
  if (!localRef.startsWith('local:')) return null;
  const fingerprint = fingerprintByLocalRef.get(localRef);
  return fingerprint ? `local:${fingerprint}` : null;
}

/** Sync ref -> local TrackRef on this device, or null when this device
 *  has no matching track (e.g. a liked file not imported here yet — a
 *  later pull after import resolves it, nothing is lost server-side). */
export function toLocalRef(
  syncRef: string,
  localRefByFingerprint: ReadonlyMap<string, string>,
): string | null {
  if (syncRef.startsWith('cloud:')) return syncRef;
  if (!syncRef.startsWith('local:')) return null;
  return localRefByFingerprint.get(syncRef.slice('local:'.length)) ?? null;
}

// ---------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------

export interface FavoriteEntry {
  syncRef: string;
  liked: boolean;
  /** Epoch ms of the decisive event (like time, or tombstone time). */
  version: number;
}

export interface FavoriteMergeResult {
  merged: FavoriteEntry[];
  /** Sync refs whose tombstone is older than the 90-day horizon: the
   *  winner is dropped and both sides should garbage-collect the row. */
  expiredTombstones: string[];
}

function pickFavoriteWinner(a: FavoriteEntry, b: FavoriteEntry): FavoriteEntry {
  if (a.version !== b.version) return a.version > b.version ? a : b;
  // Tie: tombstone wins (never resurrect a like on ambiguity).
  return a.liked === b.liked ? a : a.liked ? b : a;
}

export function mergeFavorites(
  local: FavoriteEntry[],
  remote: FavoriteEntry[],
  now: number,
): FavoriteMergeResult {
  const byRef = new Map<string, FavoriteEntry>();
  const consider = (entry: FavoriteEntry) => {
    const existing = byRef.get(entry.syncRef);
    byRef.set(entry.syncRef, existing ? pickFavoriteWinner(existing, entry) : entry);
  };
  local.forEach(consider);
  remote.forEach(consider);

  const merged: FavoriteEntry[] = [];
  const expiredTombstones: string[] = [];
  for (const entry of byRef.values()) {
    if (!entry.liked && entry.version > 0 && now - entry.version > TOMBSTONE_TTL_MS) {
      expiredTombstones.push(entry.syncRef);
    } else {
      merged.push(entry);
    }
  }
  return { merged, expiredTombstones };
}

// ---------------------------------------------------------------------
// Playlists (merged by name; newer version wins; tombstone = deleted)
// ---------------------------------------------------------------------

export interface PlaylistEntry {
  nameKey: string;
  name: string;
  description: string | null;
  /** Sync refs, in playlist order. */
  syncRefs: string[];
  /** Epoch ms: updated_at for alive rows, deletion time for tombstones. */
  version: number;
  deleted: boolean;
  /** Server row id when this entry came from (or was pushed to) Supabase. */
  remoteId?: string;
}

export interface PlaylistMergeResult {
  merged: PlaylistEntry[];
  expiredTombstones: { nameKey: string; remoteId?: string }[];
}

function pickPlaylistWinner(a: PlaylistEntry, b: PlaylistEntry): PlaylistEntry {
  if (a.version !== b.version) return a.version > b.version ? a : b;
  // Tie: tombstone wins; otherwise keep either (identical version).
  if (a.deleted !== b.deleted) return a.deleted ? a : b;
  return a;
}

export function mergePlaylists(
  local: PlaylistEntry[],
  remote: PlaylistEntry[],
  now: number,
): PlaylistMergeResult {
  const byKey = new Map<string, PlaylistEntry>();
  const consider = (entry: PlaylistEntry) => {
    const existing = byKey.get(entry.nameKey);
    byKey.set(entry.nameKey, existing ? pickPlaylistWinner(existing, entry) : entry);
  };
  local.forEach(consider);
  remote.forEach(consider);

  const merged: PlaylistEntry[] = [];
  const expiredTombstones: { nameKey: string; remoteId?: string }[] = [];
  for (const entry of byKey.values()) {
    if (entry.deleted && entry.version > 0 && now - entry.version > TOMBSTONE_TTL_MS) {
      expiredTombstones.push({ nameKey: entry.nameKey, remoteId: entry.remoteId });
    } else {
      merged.push(entry);
    }
  }
  return { merged, expiredTombstones };
}

// ---------------------------------------------------------------------
// Listening history (append-only union, deduped by ref + playedAt)
// ---------------------------------------------------------------------

export interface HistoryEntry {
  syncRef: string;
  /** Epoch ms the play happened. */
  playedAt: number;
}

export function historyKey(entry: HistoryEntry): string {
  return `${entry.syncRef}|${entry.playedAt}`;
}

export function mergeHistory(
  local: HistoryEntry[],
  remote: HistoryEntry[],
): { toPush: HistoryEntry[]; toPull: HistoryEntry[] } {
  const localKeys = new Map<string, HistoryEntry>();
  for (const e of local) if (!localKeys.has(historyKey(e))) localKeys.set(historyKey(e), e);
  const remoteKeys = new Map<string, HistoryEntry>();
  for (const e of remote) if (!remoteKeys.has(historyKey(e))) remoteKeys.set(historyKey(e), e);

  const toPush = [...localKeys.values()].filter((e) => !remoteKeys.has(historyKey(e)));
  const toPull = [...remoteKeys.values()].filter((e) => !localKeys.has(historyKey(e)));
  return { toPush, toPull };
}
