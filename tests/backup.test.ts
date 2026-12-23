import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyBackup,
  buildBackup,
  buildM3U,
  buildPlaylistExport,
  importPlaylists,
  isBackupFile,
  parsePlaylistExport,
} from '../src/lib/backup';
import { db, resetDatabase, DEFAULT_SETTINGS } from '../src/lib/db';
import { importFiles } from '../src/lib/import';
import { createPlaylist, toggleFavorite, updateTrack } from '../src/lib/library';
import type { BackupFile } from '../src/types';
import { fixture } from './helpers';

beforeEach(async () => {
  await resetDatabase();
});

describe('library backups', () => {
  it('exports metadata without audio or artwork blobs', async () => {
    await importFiles([fixture('aurora.mp3'), fixture('paper-planes.mp3')]);
    const tracks = await db.tracks.toArray();
    const playlist = await createPlaylist('Mix', [tracks[0].id]);
    const backup = buildBackup(tracks, [playlist], DEFAULT_SETTINGS);
    const json = JSON.stringify(backup);

    expect(json).not.toContain('Blob');
    expect(backup.tracks).toHaveLength(2);
    expect((backup.tracks[0] as unknown as Record<string, unknown>).artwork).toBeUndefined();
    expect(backup.tracks[0].fingerprint).toBeTruthy();
    expect(backup.playlists).toHaveLength(1);
    expect(backup.settings?.theme).toBe('dark');
    expect(isBackupFile(JSON.parse(json))).toBe(true);
  });

  it('restores metadata onto matching tracks and rebuilds playlists', async () => {
    await importFiles([fixture('aurora.mp3'), fixture('paper-planes.mp3')]);
    const [aurora, planes] = await db.tracks.toArray();
    await updateTrack(aurora.id, { title: 'Aurora (Deluxe)' });
    await toggleFavorite(aurora.id);

    const backup: BackupFile = {
      app: 'mymusic',
      version: 1,
      exportedAt: Date.now(),
      tracks: [
        {
          ...aurora,
          title: 'Aurora Restored',
          favorite: true,
          lyrics: 'Restored lyrics',
          playCount: 7,
        },
        { ...planes, title: 'Paper Planes Restored', favorite: true },
      ],
      playlists: [
        {
          id: 'remote-playlist',
          name: 'Restored mix',
          trackIds: [aurora.id, planes.id],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      settings: { theme: 'light' },
    };

    // Simulate a fresh browser where only the audio was re-imported.
    await db.playlists.clear();
    await db.tracks.update(aurora.id, { title: 'Aurora', favorite: false, lyrics: undefined });

    const result = await applyBackup(backup);
    expect(result.matched).toBe(2);
    expect(result.missing).toBe(0);
    expect(result.playlistsCreated).toBe(1);
    expect(result.settingsRestored).toBe(true);

    const restored = await db.tracks.get(aurora.id);
    expect(restored?.title).toBe('Aurora Restored');
    expect(restored?.favorite).toBe(true);
    expect(restored?.lyrics).toBe('Restored lyrics');
    expect(restored?.playCount).toBe(7);

    const playlists = await db.playlists.toArray();
    expect(playlists[0].name).toBe('Restored mix');
    expect(playlists[0].trackIds).toHaveLength(2);
    expect((await db.settings.get('app'))?.value).toMatchObject({ theme: 'light' });
  });

  it('reports unmatched tracks instead of failing', async () => {
    await importFiles([fixture('aurora.mp3')]);
    const [aurora] = await db.tracks.toArray();
    const backup: BackupFile = {
      app: 'mymusic',
      version: 1,
      exportedAt: Date.now(),
      tracks: [{ ...aurora, id: 'ghost', fingerprint: 'unknown', fileName: 'ghost.mp3', fileSize: 1, title: 'Ghost' }],
      playlists: [],
    };
    const result = await applyBackup(backup);
    expect(result.matched).toBe(0);
    expect(result.missing).toBe(1);
  });

  it('never un-likes a song that was liked after the backup was taken', async () => {
    await importFiles([fixture('aurora.mp3')]);
    const [aurora] = await db.tracks.toArray();
    const backup: BackupFile = {
      app: 'mymusic',
      version: 1,
      exportedAt: Date.now(),
      tracks: [{ ...aurora, favorite: false }],
      playlists: [],
    };

    await toggleFavorite(aurora.id); // liked after the export
    expect((await db.tracks.get(aurora.id))?.favorite).toBe(true);

    await applyBackup(backup);
    expect((await db.tracks.get(aurora.id))?.favorite).toBe(true);
  });

  it('validates backup files', () => {
    expect(isBackupFile(null)).toBe(false);
    expect(isBackupFile({ app: 'other', tracks: [], playlists: [] })).toBe(false);
    expect(isBackupFile({ app: 'mymusic', tracks: [], playlists: [] })).toBe(true);
  });
});

describe('playlist export and import', () => {
  it('exports JSON and matches songs by fingerprint on import', async () => {
    await importFiles([fixture('aurora.mp3'), fixture('paper-planes.mp3')]);
    const tracks = await db.tracks.toArray();
    const playlist = await createPlaylist('Road trip', [tracks[0].id, tracks[1].id]);
    const exported = buildPlaylistExport([playlist], tracks);
    const json = JSON.stringify(exported);

    await db.playlists.clear();
    const parsed = await parsePlaylistExport(new File([json], 'playlists.json', { type: 'application/json' }));
    const result = await importPlaylists(parsed);

    expect(result.playlistsCreated).toBe(1);
    expect(result.tracksMatched).toBe(2);
    expect(result.tracksMissing).toBe(0);
    const [restored] = await db.playlists.toArray();
    expect(restored.name).toBe('Road trip');
    expect(restored.trackIds.sort()).toEqual(tracks.map((track) => track.id).sort());
  });

  it('rejects files that are not MyMusic playlist exports', async () => {
    await expect(parsePlaylistExport(new File(['{"hello":1}'], 'x.json'))).rejects.toThrow(/not exported from MyMusic|Unrecognised/i);
    await expect(parsePlaylistExport(new File(['not json'], 'x.json'))).rejects.toThrow(/valid JSON/i);
  });

  it('builds an M3U8 listing filenames and durations', async () => {
    await importFiles([fixture('aurora.mp3')]);
    const tracks = await db.tracks.toArray();
    const playlist = await createPlaylist('M3U test', [tracks[0].id]);
    const m3u = buildM3U(playlist, tracks);
    expect(m3u.startsWith('#EXTM3U')).toBe(true);
    expect(m3u).toContain('#PLAYLIST:M3U test');
    expect(m3u).toContain('Nova Sky - Aurora');
    expect(m3u).toContain('aurora.mp3');
  });
});
