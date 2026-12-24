import Dexie, { type Table } from 'dexie';
import type { AppSettings, AudioFileRow, PlayRecord, Playlist, Track } from '../types';
import { DEFAULT_AUDIO_CACHE_CAP_MB } from './cacheLimits';
import { normalizeTrackRef } from './trackRef';

export const DB_NAME = 'mymusic';

/**
 * IndexedDB schema.
 *
 * `tracks` holds metadata + a compressed artwork thumbnail (small).
 * `files` holds the actual audio blobs, isolated so the library UI
 * never has to load megabytes of audio into memory.
 */
/** A liked cloud track ref (`cloud:<uuid>`), kept device-locally. */
export interface FavoriteRefRow {
  ref: string;
}

/**
 * Sync journal for likes ( offline-first sync, Dexie v4). One row per
 * TrackRef ever liked/unliked on this device, with the decisive event
 * time. `likedAt` XOR `deletedAt` is set. Kept 90 days past deletion
 * (tombstone horizon), then garbage-collected.
 */
export interface FavoriteSyncRow {
  ref: string;
  likedAt: number | null;
  deletedAt: number | null;
}

/** Sync journal for playlists (Dexie v4): latest known state per
 *  playlist nameKey — including tombstones for locally deleted or
 *  renamed-away playlists, which the playlists table cannot remember. */
export interface PlaylistSyncRow {
  nameKey: string;
  name: string;
  updatedAt: number;
  deletedAt: number | null;
}

/** Pending-sync dirty keys (Dexie v4). Presence means "this entity
 *  changed locally since the last successful cycle"; a cycle always
 *  re-merges from full local+remote state, so this table is a durable
 *  trigger + pending-count source, never a payload replay log. */
export interface SyncQueueRow {
  id?: number;
  kind: 'favorite' | 'playlist' | 'history';
  refKey: string;
  queuedAt: number;
}

/**
 * A cloud song downloaded for offline playback (Phase 7). The audio bytes
 * live in the Cache API under `cacheKey`; this row is the accounting
 * record for size + LRU eviction.
 */
export interface OfflineTrackRow {
  /** TrackRef (`cloud:<uuid>`). */
  ref: string;
  /** Cache API key the audio Response is stored under (the public URL). */
  cacheKey: string;
  sizeBytes: number;
  title: string;
  addedAt: number;
  lastUsedAt: number;
}

export class MyMusicDB extends Dexie {
  tracks!: Table<Track, string>;
  files!: Table<AudioFileRow, string>;
  playlists!: Table<Playlist, string>;
  plays!: Table<PlayRecord, number>;
  settings!: Table<{ key: string; value: unknown }, string>;
  /** Likes for cloud tracks, which have no local track row to flag. Local
   *  likes stay on the track row's `favorite` flag (migrated with its id). */
  favorites!: Table<FavoriteRefRow, string>;
  /** Cloud songs downloaded into the audio cache for offline playback. */
  offlineTracks!: Table<OfflineTrackRow, string>;
  /** Like/unlike journal with event times (sync). */
  favoriteSync!: Table<FavoriteSyncRow, string>;
  /** Playlist nameKey journal incl. tombstones (sync). */
  playlistSync!: Table<PlaylistSyncRow, string>;
  /** Dirty-key queue for pending sync pushes (sync). */
  syncQueue!: Table<SyncQueueRow, number>;

  constructor(name = DB_NAME) {
    super(name);
    this.version(1).stores({
      tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
      files: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      plays: '++id, trackId, playedAt',
      settings: 'key',
    });
    // Phase 4 (unified library): every stored track id becomes a TrackRef.
    // Local ids gain the `local:` prefix in tracks/files (primary keys),
    // playlists and play history; `cloud:` refs pass through untouched.
    // Likes ride along on their track rows; the new `favorites` table
    // holds likes for cloud tracks that have no local row.
    this.version(2)
      .stores({
        tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
        files: 'id',
        playlists: 'id, name, createdAt, updatedAt',
        plays: '++id, trackId, playedAt',
        settings: 'key',
        favorites: 'ref',
      })
      .upgrade(async (tx) => {
        const tracks = (await tx.table('tracks').toArray()) as Track[];
        const renames = new Map<string, string>();
        for (const track of tracks) {
          const next = normalizeTrackRef(track.id);
          if (next !== track.id) renames.set(track.id, next);
        }
        if (renames.size > 0) {
          await tx.table('tracks').bulkDelete([...renames.keys()]);
          await tx
            .table('tracks')
            .bulkPut(tracks.map((track) => (renames.has(track.id) ? { ...track, id: renames.get(track.id) as string } : track)));
          const files = (await tx.table('files').toArray()) as AudioFileRow[];
          await tx.table('files').bulkDelete(files.filter((file) => renames.has(file.id)).map((file) => file.id));
          await tx
            .table('files')
            .bulkPut(files.map((file) => (renames.has(file.id) ? { id: renames.get(file.id) as string, blob: file.blob } : file)));
        }
        const playlists = (await tx.table('playlists').toArray()) as Playlist[];
        if (playlists.length > 0) {
          await tx
            .table('playlists')
            .bulkPut(playlists.map((playlist) => ({ ...playlist, trackIds: playlist.trackIds.map(normalizeTrackRef) })));
        }
        const plays = (await tx.table('plays').toArray()) as PlayRecord[];
        if (plays.length > 0) {
          await tx.table('plays').bulkPut(plays.map((play) => ({ ...play, trackId: normalizeTrackRef(play.trackId) })));
        }
      });
    // Phase 7 (smart offline caching): device-downloaded cloud songs are
    // accounted in `offlineTracks`; the audio bytes live in the Cache API.
    this.version(3).stores({
      tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
      files: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      plays: '++id, trackId, playedAt',
      settings: 'key',
      favorites: 'ref',
      offlineTracks: 'ref, addedAt, lastUsedAt',
    });
    // Offline-first sync (logged-in users): like/playlist journals with
    // event times + tombstones, and a durable dirty-key queue. Existing
    // tables are unchanged (no upgrade needed: legacy likes without a
    // journal row merge at version 0 and reconcile on first sync).
    this.version(4).stores({
      tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
      files: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      plays: '++id, trackId, playedAt',
      settings: 'key',
      favorites: 'ref',
      offlineTracks: 'ref, addedAt, lastUsedAt',
      favoriteSync: 'ref',
      playlistSync: 'nameKey',
      syncQueue: '++id, queuedAt',
    });
  }
}

export const db = new MyMusicDB();

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  sidebarCollapsed: false,
  resumeOnStart: true,
  confirmBeforeDelete: true,
  offlineAudioCapMb: DEFAULT_AUDIO_CACHE_CAP_MB,
};

let settingsCache: AppSettings | null = null;

export async function loadSettings(): Promise<AppSettings> {
  if (settingsCache) return settingsCache;
  const row = await db.settings.get('app');
  settingsCache = { ...DEFAULT_SETTINGS, ...((row?.value as Partial<AppSettings>) ?? {}) };
  return settingsCache;
}

/**
 * Make sure the settings row exists. Without it `useLiveQuery` never resolves
 * from `undefined`, so consumers would wait forever for "settings ready".
 */
export async function ensureSettings(): Promise<AppSettings> {
  const row = await db.settings.get('app');
  if (!row) {
    const defaults = { ...DEFAULT_SETTINGS, ...(settingsCache ?? {}) };
    settingsCache = defaults;
    await db.settings.put({ key: 'app', value: defaults });
    return defaults;
  }
  return loadSettings();
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await loadSettings();
  const next = { ...current, ...patch };
  settingsCache = next;
  await db.settings.put({ key: 'app', value: next });
  return next;
}

/** Test helper: wipe every table and reopen the connection. */
export async function resetDatabase(): Promise<void> {
  settingsCache = null;
  await db.delete();
  await db.open();
}

/** Rough estimate of how much audio we already store. */
export async function getStoredAudioBytes(): Promise<number> {
  let total = 0;
  await db.files.each((file) => {
    total += file.blob.size;
  });
  return total;
}
