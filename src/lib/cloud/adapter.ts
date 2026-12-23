import type { Track } from '../../types';
import type { CloudTrackRow } from './types';

/**
 * Cloud tracks enter the existing player/queue machinery through the
 * V1 `Track` shape, with a `cloud:` id prefix so they can never collide
 * with local IndexedDB ids. The player resolves the source by prefix:
 * local ids -> IndexedDB blobs, cloud ids -> signed URLs.
 */

export const CLOUD_ID_PREFIX = 'cloud:';

export function toCloudTrackId(trackId: string): string {
  return trackId.startsWith(CLOUD_ID_PREFIX) ? trackId : `${CLOUD_ID_PREFIX}${trackId}`;
}

export function fromCloudTrackId(id: string): string | null {
  return id.startsWith(CLOUD_ID_PREFIX) ? id.slice(CLOUD_ID_PREFIX.length) : null;
}

export function isCloudTrackId(id: string): boolean {
  return id.startsWith(CLOUD_ID_PREFIX);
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
  };
}
