import type { Track } from '../../types';
import { cloudUuidOf, toCloudTrackRef } from '../trackRef';
import type { CloudTrackRow, PublicCloudTrackRow } from './types';

/**
 * Cloud tracks enter the existing player/queue machinery through the
 * V1 `Track` shape, with a `cloud:` id prefix so they can never collide
 * with local IndexedDB ids. The player resolves the source by prefix:
 * local ids -> IndexedDB blobs, cloud ids -> signed URLs.
 *
 * The canonical ref helpers live in lib/trackRef.ts (Phase 4); they are
 * re-exported here under their historical names for existing callers.
 */

export const CLOUD_ID_PREFIX = 'cloud:';

export function toCloudTrackId(trackId: string): string {
  return toCloudTrackRef(trackId);
}

export function fromCloudTrackId(id: string): string | null {
  return cloudUuidOf(id);
}

export function isCloudTrackId(id: string): boolean {
  return id.startsWith(CLOUD_ID_PREFIX);
}

const EXTENSION_MIME_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
};

/** Public-read Storage URL for an owner-public catalogue object. */
export function publicStorageUrl(storageBaseUrl: string, storagePath: string): string {
  const encodedPath = storagePath.split('/').map(encodeURIComponent).join('/');
  return `${storageBaseUrl.replace(/\/$/, '')}/storage/v1/object/public/music/${encodedPath}`;
}

/** Best-effort MIME type from a storage object key's extension. */
export function mimeTypeFromStoragePath(storagePath: string): string {
  const extension = storagePath.split('.').pop()?.toLowerCase();
  return (extension && EXTENSION_MIME_TYPES[extension]) || 'audio/mpeg';
}

/**
 * Adapt an owner-public `cloud_tracks` row onto the V1 Track shape.
 * Public rows carry no owner/album-artist/mime columns, so those are
 * derived (artist doubles as album artist; MIME from the object key).
 */
export function publicCloudRowToTrack(row: PublicCloudTrackRow): Track {
  const addedAt = Date.parse(row.created_at) || Date.now();
  const fileName = row.storage_path.split('/').pop() || row.storage_path;
  return {
    id: toCloudTrackId(row.id),
    storagePath: row.storage_path,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.artist,
    year: row.year ?? undefined,
    genre: row.genre ?? undefined,
    duration: row.duration,
    mimeType: mimeTypeFromStoragePath(row.storage_path),
    fileName,
    fileSize: row.file_size,
    fingerprint: row.fingerprint ?? '',
    addedAt,
    updatedAt: addedAt,
    favorite: false,
    playCount: 0,
    source: 'cloud',
  };
}

export function cloudRowToTrack(
  row: CloudTrackRow,
  options: { favorite?: boolean; playCount?: number } = {},
): Track {
  const addedAt = Date.parse(row.created_at) || Date.now();
  return {
    id: toCloudTrackId(row.id),
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist ?? '',
    year: row.year ?? undefined,
    genre: row.genre ?? undefined,
    duration: row.duration_seconds,
    mimeType: row.mime_type,
    fileName: row.file_name,
    fileSize: row.file_size_bytes,
    fingerprint: row.fingerprint ?? '',
    accent: row.accent ?? undefined,
    accentAlt: row.accent_alt ?? undefined,
    lyrics: row.lyrics ?? undefined,
    favorite: options.favorite ?? false,
    playCount: options.playCount ?? 0,
    addedAt,
    updatedAt: addedAt,
    source: 'cloud',
  };
}
