import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, DEFAULT_SETTINGS, ensureSettings, loadSettings, resetDatabase, saveSettings } from '../src/lib/db';
import {
  addTracksToPlaylist,
  albumIdOf,
  albumKeyOf,
  clearHistory,
  createPlaylist,
  deleteTrack,
  getAudioFile,
  groupAlbums,
  groupArtists,
  recentlyPlayedTracks,
  recordPlay,
  removeTrackFromPlaylist,
  reorderPlaylistTracks,
  restoreTrack,
  searchTracks,
  setLyrics,
  sortTracks,
  toggleFavorite,
  updatePlaylist,
  updateTrack,
} from '../src/lib/library';
import { makeTrack } from './helpers';

async function seed(track = makeTrack(), blob = new Blob(['audio-bytes'], { type: 'audio/mpeg' })) {
  await db.tracks.add(track);
  await db.files.add({ id: track.id, blob });
  return track;
}

beforeEach(async () => {
  await resetDatabase();
});

describe('track metadata', () => {
  it('updates editable fields and timestamps', async () => {
    const track = await seed();
    await updateTrack(track.id, { title: 'Renamed', album: 'New Album', year: 2020 });
    const updated = await db.tracks.get(track.id);
    expect(updated?.title).toBe('Renamed');
    expect(updated?.album).toBe('New Album');
    expect(updated?.year).toBe(2020);
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(track.updatedAt);
  });

  it('toggles favourites both ways', async () => {
    const track = await seed();
    expect(await toggleFavorite(track.id)).toBe(true);
    expect((await db.tracks.get(track.id))?.favorite).toBe(true);
    expect(await toggleFavorite(track.id)).toBe(false);
    expect((await db.tracks.get(track.id))?.favorite).toBe(false);
  });

  it('stores and clears lyrics', async () => {
    const track = await seed();
    await setLyrics(track.id, '  First line\nSecond line  ');
    expect((await db.tracks.get(track.id))?.lyrics).toBe('First line\nSecond line');
    await setLyrics(track.id, '   ');
    expect((await db.tracks.get(track.id))?.lyrics).toBeUndefined();
  });

  it('returns the stored audio blob', async () => {
    const track = await seed(makeTrack(), new Blob(['hello-file']));
    const blob = await getAudioFile(track.id);
    expect(blob?.size).toBe('hello-file'.length);
  });
});

describe('playlists', () => {
  it('creates, renames and reorders', async () => {
    const a = await seed();
    const b = await seed();
    const c = await seed();
    const playlist = await createPlaylist(' Road trip ', [a.id, b.id]);
    expect(playlist.name).toBe('Road trip');

    await addTracksToPlaylist(playlist.id, [b.id, c.id]);
    let stored = await db.playlists.get(playlist.id);
    expect(stored?.trackIds).toEqual([a.id, b.id, c.id]);

    // Duplicates are ignored and reported as zero additions.
    expect(await addTracksToPlaylist(playlist.id, [c.id])).toBe(0);

    await reorderPlaylistTracks(playlist.id, 2, 0);
    stored = await db.playlists.get(playlist.id);
    expect(stored?.trackIds).toEqual([c.id, a.id, b.id]);

    await updatePlaylist(playlist.id, { name: 'Night drive', description: 'Slow ones' });
    stored = await db.playlists.get(playlist.id);
    expect(stored?.name).toBe('Night drive');
    expect(stored?.description).toBe('Slow ones');
  });

  it('removes tracks without touching the library', async () => {
    const a = await seed();
    const playlist = await createPlaylist('Mix', [a.id]);
    await removeTrackFromPlaylist(playlist.id, a.id);
    expect((await db.playlists.get(playlist.id))?.trackIds).toEqual([]);
    expect(await db.tracks.get(a.id)).toBeTruthy();
  });
});

describe('deleting and restoring', () => {
  it('removes the audio, playlist references and play history, then restores them', async () => {
    const track = await seed();
    const other = await seed();
    const playlist = await createPlaylist('Keepers', [track.id, other.id]);
    await recordPlay(track.id);

    const snapshot = await deleteTrack(track.id);
    expect(snapshot?.track.id).toBe(track.id);
    expect(snapshot?.playlistIds).toEqual([playlist.id]);
    expect(await db.tracks.get(track.id)).toBeUndefined();
    expect(await db.files.get(track.id)).toBeUndefined();
    expect((await db.playlists.get(playlist.id))?.trackIds).toEqual([other.id]);
    expect(await db.plays.count()).toBe(0);

    await restoreTrack(snapshot!);
    expect(await db.tracks.get(track.id)).toBeTruthy();
    expect(await db.files.get(track.id)).toBeTruthy();
    expect((await db.playlists.get(playlist.id))?.trackIds).toContain(track.id);
  });
});

describe('play history', () => {
  it('increments play counts and orders history newest first', async () => {
    const a = await seed();
    const b = await seed();
    await recordPlay(a.id);
    await recordPlay(b.id);
    await recordPlay(a.id);

    const tracks = await db.tracks.toArray();
    expect(tracks.find((track) => track.id === a.id)?.playCount).toBe(2);
    expect(tracks.find((track) => track.id === b.id)?.playCount).toBe(1);

    const plays = await db.plays.orderBy('playedAt').toArray();
    expect(plays).toHaveLength(3);
    const recent = recentlyPlayedTracks(tracks, plays);
    expect(recent.map((entry) => entry.track.id)).toEqual([a.id, b.id]);
  });

  it('breaks playedAt ties deterministically using the newest play record id', async () => {
    const a = await seed();
    const b = await seed();
    const base = 1_700_000_000_000;

    // a was played, then b and a again in the same millisecond: a's newest
    // play (highest id) must win the tie, keeping a ahead of b.
    await db.plays.bulkAdd([
      { trackId: a.id, playedAt: base },
      { trackId: b.id, playedAt: base + 1 },
      { trackId: a.id, playedAt: base + 1 },
    ]);

    const plays = await db.plays.toArray();
    expect(plays).toHaveLength(3);
    expect(plays[0].id).toBeLessThan(plays[1].id!);
    expect(plays[1].id).toBeLessThan(plays[2].id!);
    expect(plays[1].playedAt).toBe(plays[2].playedAt);

    const recent = recentlyPlayedTracks(await db.tracks.toArray(), plays);
    expect(recent.map((entry) => entry.track.id)).toEqual([a.id, b.id]);
  });

  it('keeps play counts stable when the clock does not advance', async () => {
    const a = await seed();
    const b = await seed();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await recordPlay(a.id);
      await recordPlay(b.id);
      await recordPlay(a.id);
    } finally {
      clock.mockRestore();
    }

    const tracks = await db.tracks.toArray();
    expect(tracks.find((track) => track.id === a.id)?.playCount).toBe(2);
    expect(tracks.find((track) => track.id === b.id)?.playCount).toBe(1);
    expect(tracks.every((track) => track.lastPlayedAt === now)).toBe(true);

    const recent = recentlyPlayedTracks(tracks, await db.plays.toArray());
    expect(recent.map((entry) => entry.track.id)).toEqual([a.id, b.id]);
  });

  it('clears history and resets counts', async () => {
    const track = await seed();
    await recordPlay(track.id);
    await clearHistory();
    expect(await db.plays.count()).toBe(0);
    expect((await db.tracks.get(track.id))?.playCount).toBe(0);
    expect((await db.tracks.get(track.id))?.lastPlayedAt).toBeUndefined();
  });
});

describe('album and artist grouping', () => {
  it('groups by album artist and orders disc/track numbers', async () => {
    const t1 = makeTrack({ album: 'Northern Lights', artist: 'Nova Sky', albumArtist: 'Nova Sky', trackNo: 2, duration: 100 });
    const t2 = makeTrack({ album: 'Northern Lights', artist: 'Nova Sky', albumArtist: 'Nova Sky', trackNo: 1, duration: 200 });
    const t3 = makeTrack({ album: 'Slow Mornings', artist: 'The Quiet Hours', albumArtist: 'The Quiet Hours', duration: 50 });
    const albums = groupAlbums([t1, t2, t3]);
    expect(albums).toHaveLength(2);
    const northern = albums.find((album) => album.title === 'Northern Lights');
    expect(northern?.artist).toBe('Nova Sky');
    expect(northern?.tracks.map((track) => track.trackNo)).toEqual([1, 2]);
    expect(northern?.duration).toBe(300);
    expect(northern?.id).toBe(albumIdOf(albumKeyOf(t1)));

    const artists = groupArtists([t1, t2, t3], albums);
    expect(artists).toHaveLength(2);
    const nova = artists.find((artist) => artist.name === 'Nova Sky');
    expect(nova?.tracks).toHaveLength(2);
    expect(nova?.albums).toHaveLength(1);
    expect(nova?.duration).toBe(300);
  });

  it('falls back to Unknown Album/Artist', async () => {
    const track = makeTrack({ album: '', artist: '', albumArtist: '' });
    const [album] = groupAlbums([track]);
    expect(album.title).toBe('Unknown Album');
    expect(album.artist).toBe('Unknown Artist');
  });
});

describe('search and sort', () => {
  const tracks = [
    makeTrack({ title: 'Aurora', artist: 'Nova Sky', album: 'Northern Lights', duration: 300, addedAt: 300 }),
    makeTrack({ title: 'Paper Planes', artist: 'The Quiet Hours', album: 'Slow Mornings', duration: 100, addedAt: 100 }),
    makeTrack({ title: 'Harbour Lights', artist: 'Nova Sky', album: 'Northern Lights', duration: 200, addedAt: 200 }),
  ];

  it('matches across title, artist and album with AND terms', () => {
    expect(searchTracks(tracks, 'aurora')).toHaveLength(1);
    expect(searchTracks(tracks, 'nova')).toHaveLength(2);
    expect(searchTracks(tracks, 'nova lights')).toHaveLength(2);
    expect(searchTracks(tracks, 'quiet planes')).toHaveLength(1);
    expect(searchTracks(tracks, '   ')).toHaveLength(3);
    expect(searchTracks(tracks, 'zzz')).toHaveLength(0);
  });

  it('sorts by title, duration and date with direction', () => {
    expect(sortTracks(tracks, 'title', 'asc').map((track) => track.title)).toEqual(['Aurora', 'Harbour Lights', 'Paper Planes']);
    expect(sortTracks(tracks, 'duration', 'desc')[0].duration).toBe(300);
    expect(sortTracks(tracks, 'addedAt', 'asc')[0].title).toBe('Paper Planes');
    expect(sortTracks(tracks, 'artist', 'asc')[0].artist).toBe('Nova Sky');
  });
});

describe('settings row', () => {
  it('seeds defaults so settings consumers become ready', async () => {
    expect(await db.settings.get('app')).toBeUndefined();
    const seeded = await ensureSettings();
    expect(seeded).toEqual(DEFAULT_SETTINGS);
    expect((await db.settings.get('app'))?.value).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps existing values when seeding again', async () => {
    await saveSettings({ theme: 'light', resumeOnStart: false });
    await ensureSettings();
    const settings = await loadSettings();
    expect(settings.theme).toBe('light');
    expect(settings.resumeOnStart).toBe(false);
  });
});
