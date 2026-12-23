import { compressArtwork, extractPalette } from '../artwork';
import { fingerprintFile } from '../fingerprint';
import { guessMimeType, probeAudioDuration, readTags } from '../metadata';
import { gradientFor } from '../utils';
import type { CloudClient, CloudTrackRow } from './types';
import { serviceErrorMessage } from './friendsService';

/**
 * Cloud upload orchestration, preserving the Phase 1 reservation flow:
 *
 *   1. reserve_storage(trackId, size)      (held quota, TTL-refreshable)
 *   2. upload bytes to the private bucket  (Storage policy requires hold)
 *   3. insert the tracks row               (trigger commits the hold)
 *
 * Any failure/cancel after step 1 releases the reservation. Retrying an
 * upload reuses the same trackId, so the idempotent reservation avoids
 * double-counting.
 */

export interface UploadMetadata {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year?: number;
  genre?: string;
  lyrics?: string;
  accent?: string;
  accentAlt?: string;
  durationSeconds: number;
  mimeType: string;
  fingerprint: string;
}

export interface UploadCallbacks {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/** Convert V1's hsl() accent strings to the #rrggbb form the DB checks. */
export function hslToHex(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  const match = value.match(/hsl\((\d+)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\)/);
  if (!match) return undefined;
  const h = (((Number(match[1]) % 360) + 360) % 360) / 360;
  const s = Math.min(100, Math.max(0, Number(match[2]))) / 100;
  const l = Math.min(100, Math.max(0, Number(match[3]))) / 100;
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (n: number) =>
    Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(hue2rgb(p, q, h + 1 / 3))}${channel(hue2rgb(p, q, h))}${channel(hue2rgb(p, q, h - 1 / 3))}`;
}

export async function extractUploadMetadata(file: File): Promise<UploadMetadata> {
  const [{ tags }, fingerprint] = await Promise.all([readTags(file), fingerprintFile(file)]);
  let duration = tags.duration ?? 0;
  if (!duration) {
    const probed = await probeAudioDuration(file);
    if (probed) duration = probed;
  }
  let accent: string | undefined;
  let accentAlt: string | undefined;
  if (tags.artwork) {
    try {
      const palette = await extractPalette(await compressArtwork(tags.artwork));
      accent = hslToHex(palette?.accent);
      accentAlt = hslToHex(palette?.accentAlt);
    } catch {
      /* palette is optional */
    }
  }
  if (!accent) {
    const fallback = gradientFor(`${tags.artist ?? ''} ${tags.album ?? ''}`);
    accent = hslToHex(fallback.accent);
    accentAlt = hslToHex(fallback.accentAlt);
  }
  const title = (tags.title ?? '').trim() || file.name.replace(/\.[^.]+$/, '');
  const artist = (tags.artist ?? '').trim() || 'Unknown Artist';
  const album = (tags.album ?? '').trim() || 'Unknown Album';
  return {
    title,
    artist,
    album,
    albumArtist: (tags.albumArtist ?? artist).trim() || artist,
    year: tags.year,
    genre: tags.genre,
    accent,
    accentAlt,
    durationSeconds: Math.round(duration * 1000) / 1000,
    mimeType: guessMimeType(file),
    fingerprint,
  };
}

export function friendlyUploadError(error: unknown): string {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '');
  if (message.includes('personal_quota_exceeded')) {
    return 'This would exceed your cloud storage quota. Delete some uploaded songs or choose a smaller file.';
  }
  if (message.includes('provider_capacity_exceeded')) {
    return 'Cloud storage for this project is nearly full, so this upload was not started.';
  }
  if (message.includes('max_file_bytes')) {
    return 'This file is larger than the 50 MB per-upload limit.';
  }
  if (message.includes('reservation')) {
    return 'Your upload slot expired. Please retry the upload.';
  }
  if (error instanceof DOMException && error.name === 'AbortError') return 'Upload cancelled.';
  return serviceErrorMessage(error, 'Upload failed.');
}

interface XhrUploadArgs {
  baseUrl: string;
  anonKey: string;
  accessToken: string;
  path: string;
  file: File;
  contentType: string;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

/**
 * Direct XHR upload to the Storage REST endpoint (the same call the SDK
 * makes with fetch). XHR is used because it reports upload progress and
 * supports abort, which fetch-based storage uploads do not expose.
 */
export function uploadViaXhr(args: XhrUploadArgs): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const encodedPath = args.path.split('/').map(encodeURIComponent).join('/');
    xhr.open('POST', `${args.baseUrl.replace(/\/$/, '')}/storage/v1/object/music/${encodedPath}`);
    xhr.setRequestHeader('Authorization', `Bearer ${args.accessToken}`);
    xhr.setRequestHeader('apikey', args.anonKey);
    xhr.setRequestHeader('Content-Type', args.contentType);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        args.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Storage upload failed (${xhr.status}): ${xhr.responseText.slice(0, 300)}`));
    };
    xhr.onerror = () => reject(new Error('Upload failed because of a network problem.'));
    const onAbort = () => xhr.abort();
    args.signal?.addEventListener('abort', onAbort, { once: true });
    xhr.onabort = () => {
      args.signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    if (args.signal?.aborted) {
      reject(new DOMException('Upload cancelled.', 'AbortError'));
      return;
    }
    xhr.send(args.file);
  });
}

export async function releaseReservation(client: CloudClient, trackId: string): Promise<void> {
  try {
    await client.rpc('release_reservation', { p_track_id: trackId });
  } catch {
    /* best-effort: expiry sweeps stale holds */
  }
}

export async function uploadCloudTrack(
  client: CloudClient,
  args: {
    file: File;
    trackId: string;
    metadata: UploadMetadata;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  },
): Promise<CloudTrackRow> {
  const userId = await client.getUserId();
  if (!userId) throw new Error('You must be signed in to upload.');
  const accessToken = await client.getAccessToken();
  if (!accessToken) throw new Error('Your session has expired. Please sign in again.');

  const { file, trackId, metadata } = args;
  const { data: reserveData, error: reserveError } = await client.rpc('reserve_storage', {
    p_track_id: trackId,
    p_size_bytes: file.size,
  });
  if (reserveError) throw new Error(friendlyUploadError(reserveError));
  void reserveData;

  const storagePath = `${userId}/${trackId}`;
  try {
    if (args.signal?.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
    await uploadViaXhr({
      baseUrl: client.storageBaseUrl,
      anonKey: client.anonKey,
      accessToken,
      path: storagePath,
      file,
      contentType: metadata.mimeType || file.type || 'audio/mpeg',
      signal: args.signal,
      onProgress: args.onProgress,
    });
  } catch (error) {
    await releaseReservation(client, trackId);
    throw error;
  }

  const row = {
    id: trackId,
    owner_id: userId,
    title: metadata.title,
    artist: metadata.artist,
    album: metadata.album,
    album_artist: metadata.albumArtist,
    duration_seconds: Math.round(metadata.durationSeconds),
    mime_type: metadata.mimeType,
    file_name: file.name,
    file_size_bytes: file.size,
    fingerprint: metadata.fingerprint || null,
    storage_path: storagePath,
    year: metadata.year ?? null,
    genre: metadata.genre ?? null,
    lyrics: metadata.lyrics ?? null,
    accent: metadata.accent ?? null,
    accent_alt: metadata.accentAlt ?? null,
  };
  const { data, error } = await client.from('tracks').insert(row).select('*').single();
  if (error) {
    await releaseReservation(client, trackId);
    throw new Error(friendlyUploadError(error));
  }
  return data as CloudTrackRow;
}

export async function updateMyTrackMetadata(
  client: CloudClient,
  trackId: string,
  patch: Partial<Pick<CloudTrackRow, 'title' | 'artist' | 'album' | 'album_artist' | 'year' | 'genre' | 'lyrics'>>,
): Promise<void> {
  const { error } = await client.from('tracks').update(patch).eq('id', trackId);
  if (error) throw new Error(serviceErrorMessage(error, 'Song details could not be saved.'));
}
