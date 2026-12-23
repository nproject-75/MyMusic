import type { AppSettings, BackupFile, Playlist, Track } from '../types';
import { db, saveSettings } from './db';
import { createPlaylist, findPlaylistByName, updatePlaylist } from './library';

/* ------------------------------------------------------------------ */
/* Creating backups                                                   */
/* ------------------------------------------------------------------ */

export function buildBackup(tracks: Track[], playlists: Playlist[], settings?: AppSettings): BackupFile {
  return {
    app: 'mymusic',
    version: 1,
    exportedAt: Date.now(),
    // Audio blobs and artwork stay in the browser; they are not portable.
    tracks: tracks.map(({ artwork: _artwork, ...rest }) => rest),
    playlists,
    settings,
  };
}

export function downloadFile(fileName: string, content: BlobPart, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser a moment to start the download before revoking.
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function safeFileName(value: string): string {
  return value.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'mymusic';
}

export function backupFileName(date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10);
  return `mymusic-backup-${stamp}.json`;
}

/* ------------------------------------------------------------------ */
/* Restoring                                                          */
/* ------------------------------------------------------------------ */

export function isBackupFile(value: unknown): value is BackupFile {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BackupFile>;
  return candidate.app === 'mymusic' && Array.isArray(candidate.tracks) && Array.isArray(candidate.playlists);
}

export interface RestoreResult {
  matched: number;
  missing: number;
  playlistsCreated: number;
  playlistsUpdated: number;
  settingsRestored: boolean;
}

/**
 * Applies a metadata backup to the library. Because browsers cannot copy
 * audio blobs between devices, tracks are matched to already-imported files
 * by fingerprint (falling back to file name + size). Unmatched entries are
 * reported instead of failing the restore.
 */
export async function applyBackup(backup: BackupFile): Promise<RestoreResult> {
  const result: RestoreResult = {
    matched: 0,
    missing: 0,
    playlistsCreated: 0,
    playlistsUpdated: 0,
    settingsRestored: false,
  };

  const localTracks = await db.tracks.toArray();
  const byFingerprint = new Map(localTracks.map((track) => [track.fingerprint, track]));
  const byFile = new Map(localTracks.map((track) => [`${track.fileName}␟${track.fileSize}`, track]));
  const backupIdToLocalId = new Map<string, string>();
  const touched: Track[] = [];

  for (const remote of backup.tracks) {
    const local = byFingerprint.get(remote.fingerprint) ?? byFile.get(`${remote.fileName}␟${remote.fileSize}`);
    if (!local) {
      result.missing += 1;
      continue;
    }
    backupIdToLocalId.set(remote.id, local.id);
    const merged: Partial<Track> = {
      title: remote.title || local.title,
      artist: remote.artist || local.artist,
      album: remote.album || local.album,
      albumArtist: remote.albumArtist || local.albumArtist,
      trackNo: remote.trackNo ?? local.trackNo,
      discNo: remote.discNo ?? local.discNo,
      year: remote.year ?? local.year,
      genre: remote.genre ?? local.genre,
      lyrics: remote.lyrics ?? local.lyrics,
      // A restore is additive: never un-like a song that was liked after the
      // backup was taken.
      favorite: Boolean(remote.favorite) || Boolean(local.favorite),
      playCount: Math.max(local.playCount ?? 0, remote.playCount ?? 0),
      lastPlayedAt: Math.max(local.lastPlayedAt ?? 0, remote.lastPlayedAt ?? 0) || undefined,
      updatedAt: Date.now(),
    };
    touched.push({ ...local, ...merged } as Track);
    result.matched += 1;
  }

  if (touched.length > 0) {
    await db.tracks.bulkPut(touched);
  }

  for (const remotePlaylist of backup.playlists) {
    const trackIds = remotePlaylist.trackIds
      .map((id) => backupIdToLocalId.get(id))
      .filter((id): id is string => Boolean(id));
    const existing = await findPlaylistByName(remotePlaylist.name);
    if (existing) {
      const mergedIds = [...existing.trackIds, ...trackIds.filter((id) => !existing.trackIds.includes(id))];
      await updatePlaylist(existing.id, { trackIds: mergedIds });
      result.playlistsUpdated += 1;
    } else {
      await createPlaylist(remotePlaylist.name, trackIds);
      result.playlistsCreated += 1;
    }
  }

  if (backup.settings) {
    const patch: Partial<AppSettings> = {};
    if (backup.settings.theme === 'dark' || backup.settings.theme === 'light' || backup.settings.theme === 'system') {
      patch.theme = backup.settings.theme;
    }
    if (typeof backup.settings.resumeOnStart === 'boolean') patch.resumeOnStart = backup.settings.resumeOnStart;
    if (typeof backup.settings.sidebarCollapsed === 'boolean') patch.sidebarCollapsed = backup.settings.sidebarCollapsed;
    if (Object.keys(patch).length > 0) {
      await saveSettings(patch);
      result.settingsRestored = true;
    }
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* Playlist export / import                                           */
/* ------------------------------------------------------------------ */

export interface ExportedPlaylist {
  app: 'mymusic';
  type: 'playlists';
  version: 1;
  exportedAt: number;
  playlists: Array<{
    name: string;
    description?: string;
    tracks: Array<{
      title: string;
      artist: string;
      album: string;
      fileName: string;
      duration: number;
      fingerprint: string;
    }>;
  }>;
}

export function buildPlaylistExport(playlists: Playlist[], tracks: Track[]): ExportedPlaylist {
  const byId = new Map(tracks.map((track) => [track.id, track]));
  return {
    app: 'mymusic',
    type: 'playlists',
    version: 1,
    exportedAt: Date.now(),
    playlists: playlists.map((playlist) => ({
      name: playlist.name,
      description: playlist.description,
      tracks: playlist.trackIds
        .map((id) => byId.get(id))
        .filter((track): track is Track => Boolean(track))
        .map((track) => ({
          title: track.title,
          artist: track.artist,
          album: track.album,
          fileName: track.fileName,
          duration: track.duration,
          fingerprint: track.fingerprint,
        })),
    })),
  };
}

/** M3U8 is readable by most desktop players; paths are relative filenames. */
export function buildM3U(playlist: Playlist, tracks: Track[]): string {
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const lines = ['#EXTM3U', `#PLAYLIST:${playlist.name}`];
  for (const id of playlist.trackIds) {
    const track = byId.get(id);
    if (!track) continue;
    lines.push(`#EXTINF:${Math.round(track.duration)},${track.artist} - ${track.title}`);
    lines.push(track.fileName);
  }
  return `${lines.join('\n')}\n`;
}

export async function parsePlaylistExport(file: File): Promise<ExportedPlaylist> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Unrecognised playlist file.');
  const candidate = parsed as Partial<ExportedPlaylist>;
  if (candidate.app !== 'mymusic' || candidate.type !== 'playlists' || !Array.isArray(candidate.playlists)) {
    throw new Error('This file was not exported from MyMusic.');
  }
  return candidate as ExportedPlaylist;
}

export interface PlaylistImportResult {
  playlistsCreated: number;
  playlistsUpdated: number;
  tracksMatched: number;
  tracksMissing: number;
}

export async function importPlaylists(exported: ExportedPlaylist): Promise<PlaylistImportResult> {
  const localTracks = await db.tracks.toArray();
  const byFingerprint = new Map(localTracks.map((track) => [track.fingerprint, track]));
  const byFile = new Map(localTracks.map((track) => [`${track.fileName}␟${track.title}␟${track.artist}`, track]));
  const result: PlaylistImportResult = { playlistsCreated: 0, playlistsUpdated: 0, tracksMatched: 0, tracksMissing: 0 };

  for (const remote of exported.playlists) {
    const ids: string[] = [];
    for (const entry of remote.tracks ?? []) {
      const match =
        byFingerprint.get(entry.fingerprint) ??
        byFile.get(`${entry.fileName}␟${entry.title}␟${entry.artist}`) ??
        localTracks.find((track) => track.title === entry.title && track.artist === entry.artist);
      if (match) {
        result.tracksMatched += 1;
        if (!ids.includes(match.id)) ids.push(match.id);
      } else {
        result.tracksMissing += 1;
      }
    }
    const existing = await findPlaylistByName(remote.name);
    if (existing) {
      await updatePlaylist(existing.id, {
        trackIds: [...existing.trackIds, ...ids.filter((id) => !existing.trackIds.includes(id))],
      });
      result.playlistsUpdated += 1;
    } else {
      await createPlaylist(remote.name, ids);
      result.playlistsCreated += 1;
    }
  }
  return result;
}
