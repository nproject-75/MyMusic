import type { AlbumGroup, ArtistGroup, PlayRecord, Playlist, Track } from '../types';
import { db } from './db';
import {
  noteFavoriteMutation,
  noteHistoryMutation,
  notePlaylistDeleted,
  notePlaylistMutation,
  notePlaylistRenamed,
} from './cloud/syncLocal';
import { hasCloudCopy, sourceOf } from './trackRef';
import { encodeKey, uid } from './utils';

/* ------------------------------------------------------------------ */
/* Track operations                                                   */
/* ------------------------------------------------------------------ */

export type TrackEditableFields = Pick<
  Track,
  'title' | 'artist' | 'album' | 'albumArtist' | 'trackNo' | 'discNo' | 'year' | 'genre' | 'lyrics' | 'artwork' | 'accent' | 'accentAlt'
>;

export async function updateTrack(id: string, patch: Partial<TrackEditableFields>): Promise<void> {
  const current = await db.tracks.get(id);
  if (!current) throw new Error('Track not found');
  const cleanPatch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) cleanPatch[key] = value;
  }
  await db.tracks.update(id, { ...cleanPatch, updatedAt: Date.now() } as Partial<Track>);
}

export async function updateArtwork(
  id: string,
  artwork: Blob | null,
  accent?: string,
  accentAlt?: string,
): Promise<void> {
  await db.tracks.update(id, {
    artwork: artwork ?? undefined,
    accent,
    accentAlt,
    updatedAt: Date.now(),
  });
}

export async function setLyrics(id: string, lyrics: string): Promise<void> {
  const trimmed = lyrics.trim();
  await db.tracks.update(id, { lyrics: trimmed ? trimmed : undefined, updatedAt: Date.now() });
}

export async function toggleFavorite(id: string): Promise<boolean> {
  const track = await db.tracks.get(id);
  if (!track) throw new Error('Track not found');
  const favorite = !track.favorite;
  await db.tracks.update(id, { favorite, updatedAt: Date.now() });
  await noteFavoriteMutation(id, favorite);
  return favorite;
}

/**
 * Persist or clear a like for a track with no local row (cloud tracks).
 * Local likes stay on the track row's `favorite` flag; this table is the
 * overflow store keyed by TrackRef (`cloud:<uuid>`).
 */
export async function setFavoriteRef(ref: string, favorite: boolean): Promise<void> {
  if (favorite) {
    await db.favorites.put({ ref });
  } else {
    await db.favorites.delete(ref);
  }
  await noteFavoriteMutation(ref, favorite);
}

export async function getAudioFile(id: string): Promise<Blob | undefined> {
  const row = await db.files.get(id);
  return row?.blob;
}

/** Records a listen and prunes history so the DB stays small. */
export async function recordPlay(id: string): Promise<void> {
  const track = await db.tracks.get(id);
  if (!track) return;
  const now = Date.now();
  await db.transaction('rw', db.tracks, db.plays, async () => {
    await db.tracks.update(id, { playCount: (track.playCount ?? 0) + 1, lastPlayedAt: now });
    await db.plays.add({ trackId: id, playedAt: now });
  });
  await noteHistoryMutation(id);
  await pruneHistory();
}

async function pruneHistory(limit = 1000): Promise<void> {
  const count = await db.plays.count();
  if (count <= limit) return;
  const excess = count - limit;
  const oldest = await db.plays.orderBy('id').limit(excess).toArray();
  const ids = oldest.map((row) => row.id).filter((value): value is number => typeof value === 'number');
  if (ids.length) await db.plays.bulkDelete(ids);
}

export async function clearHistory(): Promise<void> {
  await db.plays.clear();
  await db.tracks.toCollection().modify({ lastPlayedAt: undefined, playCount: 0 });
}

export interface DeletedTrackSnapshot {
  track: Track;
  file?: Blob;
  playlistIds: string[];
}

/**
 * Deletes a track and its audio blob. Returns a snapshot so the UI can offer
 * a real (and reversible) undo instead of silently destroying music.
 */
export async function deleteTrack(id: string): Promise<DeletedTrackSnapshot | null> {
  const track = await db.tracks.get(id);
  if (!track) return null;
  const file = (await db.files.get(id))?.blob;
  const playlists = await db.playlists.toArray();
  const playlistIds = playlists.filter((playlist) => playlist.trackIds.includes(id)).map((playlist) => playlist.id);

  await db.transaction('rw', db.tracks, db.files, db.plays, db.playlists, async () => {
    await db.tracks.delete(id);
    await db.files.delete(id);
    const plays = await db.plays.where('trackId').equals(id).toArray();
    const playIds = plays.map((row) => row.id).filter((value): value is number => typeof value === 'number');
    if (playIds.length) await db.plays.bulkDelete(playIds);
    for (const playlistId of playlistIds) {
      const playlist = await db.playlists.get(playlistId);
      if (!playlist) continue;
      await db.playlists.update(playlistId, {
        trackIds: playlist.trackIds.filter((trackId) => trackId !== id),
        updatedAt: Date.now(),
      });
    }
  });

  for (const playlistId of playlistIds) {
    const playlist = await db.playlists.get(playlistId);
    if (playlist) await notePlaylistMutation(playlist);
  }

  return { track, file, playlistIds };
}

export async function restoreTrack(snapshot: DeletedTrackSnapshot): Promise<void> {
  const { track, file, playlistIds } = snapshot;
  await db.transaction('rw', db.tracks, db.files, db.playlists, async () => {
    await db.tracks.put(track);
    if (file) await db.files.put({ id: track.id, blob: file });
    for (const playlistId of playlistIds) {
      const playlist = await db.playlists.get(playlistId);
      if (!playlist) continue;
      if (!playlist.trackIds.includes(track.id)) {
        await db.playlists.update(playlistId, {
          trackIds: [...playlist.trackIds, track.id],
          updatedAt: Date.now(),
        });
      }
    }
  });
  for (const playlistId of playlistIds) {
    const playlist = await db.playlists.get(playlistId);
    if (playlist) await notePlaylistMutation(playlist);
  }
}

/* ------------------------------------------------------------------ */
/* Playlists                                                          */
/* ------------------------------------------------------------------ */

export async function createPlaylist(name: string, trackIds: string[] = []): Promise<Playlist> {
  const trimmed = name.trim() || 'New Playlist';
  const now = Date.now();
  const playlist: Playlist = {
    id: uid('pl'),
    name: trimmed,
    trackIds: [...new Set(trackIds)],
    createdAt: now,
    updatedAt: now,
  };
  await db.playlists.add(playlist);
  await notePlaylistMutation(playlist);
  return playlist;
}

export async function updatePlaylist(id: string, patch: Partial<Pick<Playlist, 'name' | 'description' | 'trackIds'>>): Promise<void> {
  const current = await db.playlists.get(id);
  if (!current) throw new Error('Playlist not found');
  const next: Partial<Playlist> = { updatedAt: Date.now() };
  if (patch.name !== undefined) next.name = patch.name.trim() || current.name;
  if (patch.description !== undefined) next.description = patch.description.trim() || undefined;
  if (patch.trackIds !== undefined) next.trackIds = [...new Set(patch.trackIds)];
  await db.playlists.update(id, next);
  const updated = await db.playlists.get(id);
  if (updated) {
    if (updated.name !== current.name) await notePlaylistRenamed(current.name, updated);
    else await notePlaylistMutation(updated);
  }
}

export async function deletePlaylist(id: string): Promise<void> {
  const existing = await db.playlists.get(id);
  await db.playlists.delete(id);
  if (existing) await notePlaylistDeleted(existing.name);
}

export async function addTracksToPlaylist(playlistId: string, trackIds: string[]): Promise<number> {
  const playlist = await db.playlists.get(playlistId);
  if (!playlist) throw new Error('Playlist not found');
  const additions = trackIds.filter((id) => !playlist.trackIds.includes(id));
  if (additions.length === 0) return 0;
  await db.playlists.update(playlistId, {
    trackIds: [...playlist.trackIds, ...additions],
    updatedAt: Date.now(),
  });
  const updated = await db.playlists.get(playlistId);
  if (updated) await notePlaylistMutation(updated);
  return additions.length;
}

export async function removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
  const playlist = await db.playlists.get(playlistId);
  if (!playlist) return;
  await db.playlists.update(playlistId, {
    trackIds: playlist.trackIds.filter((id) => id !== trackId),
    updatedAt: Date.now(),
  });
  const updated = await db.playlists.get(playlistId);
  if (updated) await notePlaylistMutation(updated);
}

export async function reorderPlaylistTracks(playlistId: string, from: number, to: number): Promise<void> {
  const playlist = await db.playlists.get(playlistId);
  if (!playlist) return;
  const trackIds = [...playlist.trackIds];
  if (from < 0 || from >= trackIds.length || to < 0 || to >= trackIds.length) return;
  const [moved] = trackIds.splice(from, 1);
  trackIds.splice(to, 0, moved);
  await db.playlists.update(playlistId, { trackIds, updatedAt: Date.now() });
  const updated = await db.playlists.get(playlistId);
  if (updated) await notePlaylistMutation(updated);
}

export async function findPlaylistByName(name: string): Promise<Playlist | undefined> {
  const target = name.trim().toLowerCase();
  if (!target) return undefined;
  return db.playlists.filter((playlist) => playlist.name.trim().toLowerCase() === target).first();
}

/* ------------------------------------------------------------------ */
/* Derivations (pure)                                                 */
/* ------------------------------------------------------------------ */

export const UNKNOWN_ALBUM = 'Unknown Album';
export const UNKNOWN_ARTIST = 'Unknown Artist';

export function albumKeyOf(track: Track): string {
  return `${(track.albumArtist || track.artist || UNKNOWN_ARTIST).trim()}␟${(track.album || UNKNOWN_ALBUM).trim()}`;
}

export function albumIdOf(key: string): string {
  return encodeKey(key);
}

export function groupAlbums(tracks: Track[]): AlbumGroup[] {
  const map = new Map<string, AlbumGroup>();
  for (const track of tracks) {
    const key = albumKeyOf(track);
    let album = map.get(key);
    if (!album) {
      album = {
        id: albumIdOf(key),
        key,
        title: track.album || UNKNOWN_ALBUM,
        artist: track.albumArtist || track.artist || UNKNOWN_ARTIST,
        year: track.year,
        tracks: [],
        artwork: track.artwork,
        accent: track.accent,
        accentAlt: track.accentAlt,
        duration: 0,
        addedAt: track.addedAt,
      };
      map.set(key, album);
    }
    album.tracks.push(track);
    album.duration += track.duration;
    if (track.addedAt > album.addedAt) album.addedAt = track.addedAt;
    if (!album.artwork && track.artwork) {
      album.artwork = track.artwork;
      album.accent = track.accent;
      album.accentAlt = track.accentAlt;
    }
    if (!album.year && track.year) album.year = track.year;
  }

  const albums = [...map.values()];
  for (const album of albums) {
    album.tracks.sort(compareTrackOrder);
  }
  return albums.sort((a, b) => a.title.localeCompare(b.title));
}

function compareTrackOrder(a: Track, b: Track): number {
  const discA = a.discNo ?? 1;
  const discB = b.discNo ?? 1;
  if (discA !== discB) return discA - discB;
  const trackA = a.trackNo ?? Number.MAX_SAFE_INTEGER;
  const trackB = b.trackNo ?? Number.MAX_SAFE_INTEGER;
  if (trackA !== trackB) return trackA - trackB;
  return a.title.localeCompare(b.title);
}

export function groupArtists(tracks: Track[], albums = groupAlbums(tracks)): ArtistGroup[] {
  const map = new Map<string, ArtistGroup>();
  for (const track of tracks) {
    const name = (track.albumArtist || track.artist || UNKNOWN_ARTIST).trim();
    let artist = map.get(name);
    if (!artist) {
      artist = {
        id: encodeKey(name),
        name,
        tracks: [],
        albums: [],
        artwork: track.artwork,
        accent: track.accent,
        accentAlt: track.accentAlt,
        duration: 0,
      };
      map.set(name, artist);
    }
    artist.tracks.push(track);
    artist.duration += track.duration;
    if (!artist.artwork && track.artwork) {
      artist.artwork = track.artwork;
      artist.accent = track.accent;
      artist.accentAlt = track.accentAlt;
    }
  }
  for (const album of albums) {
    const artist = map.get(album.artist);
    if (artist) artist.albums.push(album);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ */
/* Unified library (Phase 4): local + cloud merge                    */
/* ------------------------------------------------------------------ */

export type SourceFilter = 'all' | 'cloud' | 'device';

/**
 * Whether a unified track belongs in a source-filtered view. A deduped
 * entry (local blob + cloud copy) counts for both filters: it is on this
 * device and in the cloud.
 */
export function matchesSourceFilter(track: Track, filter: SourceFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'cloud') return hasCloudCopy(track);
  return sourceOf(track) === 'local';
}

/**
 * Merge on-device tracks with cloud catalogue tracks into one list.
 *
 * - Local tracks keep their metadata, likes and play counts; `source` is
 *   annotated for the UI.
 * - A cloud track whose fingerprint matches a local track collapses into
 *   that local entry (one row, local blob preferred so it works offline),
 *   marked with `cloudRef` + `availableOffline`.
 * - Remaining cloud tracks are metadata-only entries (never audio);
 *   `cloudFavoriteRefs` overlays device-local likes onto them.
 *
 * Result is sorted most-recently-added first, matching the library order.
 */
export function mergeUnifiedTracks(
  localTracks: Track[],
  cloudTracks: Track[],
  cloudFavoriteRefs: ReadonlySet<string> = new Set(),
  offlineRefs: ReadonlySet<string> = new Set(),
): Track[] {
  const localByFingerprint = new Map<string, Track>();
  for (const track of localTracks) {
    if (track.fingerprint && !localByFingerprint.has(track.fingerprint)) {
      localByFingerprint.set(track.fingerprint, track);
    }
  }

  const dedupedCloudRefs = new Map<string, string>(); // local ref -> cloud ref
  const cloudOnly: Track[] = [];
  for (const cloudTrack of cloudTracks) {
    const local = cloudTrack.fingerprint ? localByFingerprint.get(cloudTrack.fingerprint) : undefined;
    if (local && !dedupedCloudRefs.has(local.id)) {
      dedupedCloudRefs.set(local.id, cloudTrack.id);
    } else {
      cloudOnly.push({
        ...cloudTrack,
        source: 'cloud',
        favorite: cloudTrack.favorite || cloudFavoriteRefs.has(cloudTrack.id),
        offlineReady: cloudTrack.offlineReady || offlineRefs.has(cloudTrack.id),
      });
    }
  }

  const merged: Track[] = localTracks.map((track) => {
    const cloudRef = dedupedCloudRefs.get(track.id);
    const source = sourceOf(track);
    return cloudRef
      ? { ...track, source, cloudRef, availableOffline: true }
      : { ...track, source };
  });

  return [...merged, ...cloudOnly].sort((a, b) => b.addedAt - a.addedAt);
}

export function searchTracks(tracks: Track[], query: string): Track[] {
  const q = query.trim().toLowerCase();
  if (!q) return tracks;
  const terms = q.split(/\s+/);
  return tracks.filter((track) => {
    const haystack = `${track.title} ${track.artist} ${track.album} ${track.albumArtist} ${track.genre ?? ''}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export type SortKey = 'title' | 'artist' | 'album' | 'addedAt' | 'duration' | 'playCount' | 'trackNo';
export type SortDirection = 'asc' | 'desc';

export function sortTracks(tracks: Track[], key: SortKey, direction: SortDirection = 'asc'): Track[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...tracks].sort((a, b) => {
    let result = 0;
    switch (key) {
      case 'title':
        result = a.title.localeCompare(b.title);
        break;
      case 'artist':
        result = (a.albumArtist || a.artist).localeCompare(b.albumArtist || b.artist) || a.title.localeCompare(b.title);
        break;
      case 'album':
        result = a.album.localeCompare(b.album) || compareTrackOrder(a, b);
        break;
      case 'duration':
        result = a.duration - b.duration;
        break;
      case 'playCount':
        result = (a.playCount ?? 0) - (b.playCount ?? 0);
        break;
      case 'trackNo':
        result = (a.trackNo ?? 0) - (b.trackNo ?? 0);
        break;
      case 'addedAt':
      default:
        result = a.addedAt - b.addedAt;
        break;
    }
    return result * factor;
  });
}

/** Most recent distinct tracks played, newest first. */
export function recentlyPlayedTracks(tracks: Track[], plays: PlayRecord[], limit = 100): { track: Track; playedAt: number }[] {
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const seen = new Set<string>();
  const result: { track: Track; playedAt: number }[] = [];
  // `recordPlay` timestamps have millisecond precision, so two plays can share
  // a `playedAt`. Fall back to the auto-increment id to keep the order stable
  // and deterministic: within a tie, the most recently written record wins.
  const ordered = [...plays].sort((a, b) => {
    if (b.playedAt !== a.playedAt) return b.playedAt - a.playedAt;
    return (b.id ?? 0) - (a.id ?? 0);
  });
  for (const play of ordered) {
    if (seen.has(play.trackId)) continue;
    seen.add(play.trackId);
    const track = byId.get(play.trackId);
    if (!track) continue;
    result.push({ track, playedAt: play.playedAt });
    if (result.length >= limit) break;
  }
  return result;
}
