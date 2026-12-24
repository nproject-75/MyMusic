import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { MyMusicDB } from '../src/lib/db';
import { makeTrack } from './helpers';

const DB_NAME = 'mymusic-trackref-migration-test';
const CLOUD_UUID = '22222222-2222-4222-8222-222222222222';

/**
 * Phase 4 Dexie migration: a v1 database (plain Dexie ids everywhere)
 * must open under the v2 schema with every stored id rewritten onto the
 * TrackRef scheme — tracks, audio files, playlist membership and play
 * history — while likes (favorite flags) survive the rename.
 */
async function seedLegacyDatabase(): Promise<void> {
  const legacy = new Dexie(DB_NAME);
  legacy.version(1).stores({
    tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
    files: 'id',
    playlists: 'id, name, createdAt, updatedAt',
    plays: '++id, trackId, playedAt',
    settings: 'key',
  });
  await legacy.open();
  await legacy.table('tracks').bulkPut([
    makeTrack({ id: 'trk_aaa', title: 'Aurora', fingerprint: 'fp-a', favorite: true, playCount: 7 }),
    makeTrack({ id: 'local:trk_bbb', title: 'Harbour', fingerprint: 'fp-b' }),
    makeTrack({ id: 'trk_ccc', title: 'Paper Planes', fingerprint: 'fp-c' }),
  ]);
  await legacy.table('files').bulkPut([{ id: 'trk_aaa', blob: new Blob(['audio-a']) }]);
  await legacy.table('playlists').bulkPut([
    {
      id: 'pl_1',
      name: 'Favourites mix',
      trackIds: ['trk_aaa', `cloud:${CLOUD_UUID}`, 'local:trk_bbb', 'trk_ccc'],
      createdAt: 1,
      updatedAt: 2,
    },
  ]);
  await legacy.table('plays').bulkPut([
    { trackId: 'trk_aaa', playedAt: 10 },
    { trackId: `cloud:${CLOUD_UUID}`, playedAt: 20 },
    { trackId: 'local:trk_bbb', playedAt: 30 },
  ]);
  await legacy.close();
}

afterEach(async () => {
  await Dexie.delete(DB_NAME).catch(() => undefined);
});

describe('Dexie v1 -> v2 TrackRef migration', () => {
  it('rewrites track and file ids to local: refs, preserving likes and stats', async () => {
    await seedLegacyDatabase();
    const db = new MyMusicDB(DB_NAME);
    await db.open();

    const tracks = await db.tracks.toArray();
    expect(tracks.map((track) => track.id).sort()).toEqual(['local:trk_aaa', 'local:trk_bbb', 'local:trk_ccc']);

    const aurora = tracks.find((track) => track.id === 'local:trk_aaa');
    expect(aurora?.favorite).toBe(true);
    expect(aurora?.playCount).toBe(7);

    const file = await db.files.get('local:trk_aaa');
    expect(file?.blob.size).toBeGreaterThan(0);
    expect(await db.files.get('trk_aaa')).toBeUndefined();

    await db.close();
  });

  it('rewrites playlist membership and play history, preserving cloud refs', async () => {
    await seedLegacyDatabase();
    const db = new MyMusicDB(DB_NAME);
    await db.open();

    const playlist = await db.playlists.get('pl_1');
    expect(playlist?.trackIds).toEqual(['local:trk_aaa', `cloud:${CLOUD_UUID}`, 'local:trk_bbb', 'local:trk_ccc']);

    const plays = await db.plays.orderBy('playedAt').toArray();
    expect(plays.map((play) => play.trackId)).toEqual(['local:trk_aaa', `cloud:${CLOUD_UUID}`, 'local:trk_bbb']);

    // The cloud-likes table exists and starts empty (local likes migrated as flags).
    expect(await db.favorites.count()).toBe(0);

    await db.close();
  });

  it('is a no-op for already-migrated databases reopened at v2', async () => {
    await seedLegacyDatabase();
    const first = new MyMusicDB(DB_NAME);
    await first.open();
    await first.close();

    const second = new MyMusicDB(DB_NAME);
    await second.open();
    const tracks = await second.tracks.toArray();
    expect(tracks.map((track) => track.id).sort()).toEqual(['local:trk_aaa', 'local:trk_bbb', 'local:trk_ccc']);
    expect((await second.playlists.get('pl_1'))?.trackIds).toEqual([
      'local:trk_aaa',
      `cloud:${CLOUD_UUID}`,
      'local:trk_bbb',
      'local:trk_ccc',
    ]);
    await second.close();
  });
});

/**
 * Phase 7 Dexie v2 -> v3: the `offlineTracks` accounting table is added
 * for device-downloaded cloud songs. Existing v2 data (tracks with
 * local: refs, playlists, cloud likes) must survive untouched.
 */
async function seedV2Database(): Promise<void> {
  const v2 = new Dexie(DB_NAME);
  v2.version(2).stores({
    tracks: 'id, fingerprint, album, artist, albumArtist, addedAt, lastPlayedAt, playCount, title',
    files: 'id',
    playlists: 'id, name, createdAt, updatedAt',
    plays: '++id, trackId, playedAt',
    settings: 'key',
    favorites: 'ref',
  });
  await v2.open();
  await v2.table('tracks').bulkPut([
    makeTrack({ id: 'local:trk_aaa', title: 'Aurora', fingerprint: 'fp-a', favorite: true }),
  ]);
  await v2.table('files').bulkPut([{ id: 'local:trk_aaa', blob: new Blob(['audio-a']) }]);
  await v2.table('playlists').bulkPut([
    { id: 'pl_1', name: 'Mix', trackIds: ['local:trk_aaa', `cloud:${CLOUD_UUID}`], createdAt: 1, updatedAt: 2 },
  ]);
  await v2.table('favorites').bulkPut([{ ref: `cloud:${CLOUD_UUID}`, addedAt: 5 }]);
  await v2.close();
}

describe('Dexie v2 -> v3 offline-cache migration', () => {
  it('adds offlineTracks without touching existing v2 data', async () => {
    await seedV2Database();
    const db = new MyMusicDB(DB_NAME);
    await db.open();

    const tracks = await db.tracks.toArray();
    expect(tracks.map((track) => track.id)).toEqual(['local:trk_aaa']);
    expect(tracks[0]?.favorite).toBe(true);
    expect((await db.files.get('local:trk_aaa'))?.blob.size).toBeGreaterThan(0);
    expect((await db.playlists.get('pl_1'))?.trackIds).toEqual(['local:trk_aaa', `cloud:${CLOUD_UUID}`]);
    expect(await db.favorites.get(`cloud:${CLOUD_UUID}`)).toBeTruthy();

    // The new table exists and is usable for download accounting.
    expect(await db.offlineTracks.count()).toBe(0);
    await db.offlineTracks.put({
      ref: `cloud:${CLOUD_UUID}`,
      cacheKey: 'https://proj.supabase.co/storage/v1/object/public/music/x.mp3',
      sizeBytes: 1234,
      title: 'Downloaded',
      addedAt: 10,
      lastUsedAt: 10,
    });
    expect((await db.offlineTracks.get(`cloud:${CLOUD_UUID}`))?.sizeBytes).toBe(1234);

    await db.close();
  });
});
