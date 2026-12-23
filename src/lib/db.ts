import Dexie, { type Table } from 'dexie';
import type { AppSettings, AudioFileRow, PlayRecord, Playlist, Track } from '../types';

export const DB_NAME = 'mymusic';

/**
 * IndexedDB schema.
 *
 * `tracks` holds metadata + a compressed artwork thumbnail (small).
 * `files` holds the actual audio blobs, isolated so the library UI
 * never has to load megabytes of audio into memory.
 */
export class MyMusicDB extends Dexie {
  tracks!: Table<Track, string>;
  files!: Table<AudioFileRow, string>;
  playlists!: Table<Playlist, string>;
  plays!: Table<PlayRecord, number>;
  settings!: Table<{ key: string; value: unknown }, string>;

  constructor(name = DB_NAME) {
    super(name);
    this.version(1).stores({
      tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
      files: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      plays: '++id, trackId, playedAt',
      settings: 'key',
    });
  }
}

export const db = new MyMusicDB();

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  sidebarCollapsed: false,
  resumeOnStart: true,
  confirmBeforeDelete: true,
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
