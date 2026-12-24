import { compressArtwork } from '../artwork';
import { fingerprintFile } from '../fingerprint';
import { extensionOf, guessMimeType, isProbablyAudio, probeAudioDuration, readTags } from '../metadata';
import { formatBytes, uid } from '../utils';
import type { ImportItem, ImportSummary } from '../../types';
import { humanizeSupabaseError } from './errors';
import { serviceErrorMessage } from './friendsService';
import { friendlyUploadError, uploadViaXhr } from './uploadService';
import type { CloudClient, PublicCloudTrackRow } from './types';

/**
 * Owner cloud upload for the PUBLIC catalogue (public.cloud_tracks +
 * public-read `music` bucket, migration 0001_init.sql). Only the owner
 * can call this successfully: storage/table RLS require
 * app_metadata.role = 'owner' on the JWT. The client only ever uses the
 * anon key + the owner's session token — never a service-role key.
 *
 * Flow per file: extract metadata/artwork (existing music-metadata
 * pipeline) → fingerprint → duplicate check against cloud_tracks →
 * upload audio at a UUID path (XHR, with progress) → upload compressed
 * artwork → insert the cloud_tracks row. Any failure after bytes were
 * uploaded removes those objects (rollback) before the error surfaces,
 * so retries never collide with orphans.
 */

/** Bucket/table cap from 0001_init.sql: 50 MiB per file. */
export const MAX_PUBLIC_FILE_BYTES = 52_428_800;

/**
 * Pre-flight validation shared by the upload dialog (before anything is
 * queued) and the import loops. Returns a human-readable rejection
 * reason, or null when the file may proceed. Cloud uploads additionally
 * enforce the bucket's 50 MiB cap; local imports have no size cap (the
 * browser's IndexedDB quota is reported separately if it fills).
 */
export function validateUploadFile(file: File, destination: 'local' | 'cloud'): string | null {
  if (!isProbablyAudio(file)) {
    return 'Not a supported audio file. Only audio files (MP3, M4A, WAV, FLAC, OGG, opus, AAC, AIFF…) can be imported.';
  }
  if (file.size === 0) {
    return 'This file is empty (0 bytes).';
  }
  if (destination === 'cloud' && file.size > MAX_PUBLIC_FILE_BYTES) {
    return `This file is larger than the ${formatBytes(MAX_PUBLIC_FILE_BYTES)} cloud upload limit (${formatBytes(file.size)}). Choose a smaller file.`;
  }
  return null;
}

export interface PublicUploadFileCallbacks {
  onProgress?: (percent: number) => void;
  onMetadata?: (metadata: { title: string; artist: string }) => void;
  signal?: AbortSignal;
  /** Precomputed fingerprint (batch import computes it for dedupe). */
  fingerprint?: string;
  /** Id generator (tests inject deterministic UUIDs). */
  makeId?: () => string;
}

export type PublicUploadOutcome =
  | { status: 'uploaded'; row: PublicCloudTrackRow; warning?: string }
  | { status: 'duplicate'; existing: PublicCloudTrackRow };

function newUuid(): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  return cryptoObject && typeof cryptoObject.randomUUID === 'function'
    ? cryptoObject.randomUUID()
    : uid();
}

function friendlyPublicUploadError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') return 'Upload cancelled.';
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '');
  if (message.includes('row-level security') || message.includes('row level security') || /\(403\)|permission denied/i.test(message)) {
    return 'The cloud upload was denied. Make sure you are signed in as the owner (app_metadata.role = "owner").';
  }
  if (/413|payload too large|request entity too large/i.test(message)) {
    return `This file is larger than the ${formatBytes(MAX_PUBLIC_FILE_BYTES)} cloud upload limit. Choose a smaller file.`;
  }
  // Paused project, exhausted quota and network failures get their own
  // sentences; anything else falls through to the generic upload mapper.
  const humanized = humanizeSupabaseError(error, { fallback: '' });
  if (humanized && humanized !== message) return humanized;
  return friendlyUploadError(error);
}

function audioExtensionFor(file: File): string {
  const fromName = extensionOf(file.name).replace(/[^a-z0-9]/g, '').slice(0, 10);
  if (fromName) return `.${fromName}`;
  const mime = guessMimeType(file);
  const byMime: Record<string, string> = {
    'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/opus': '.opus',
    'audio/flac': '.flac',
    'audio/webm': '.webm',
    'audio/aiff': '.aiff',
    'audio/x-aiff': '.aiff',
  };
  return byMime[mime] ?? '.mp3';
}

/** Existing cloud row with this fingerprint, if any (duplicate check). */
export async function findPublicTrackByFingerprint(
  client: CloudClient,
  fingerprint: string,
): Promise<PublicCloudTrackRow | null> {
  const { data, error } = await client
    .from('cloud_tracks')
    .select('*')
    .eq('fingerprint', fingerprint)
    .limit(1);
  if (error) {
    throw new Error(serviceErrorMessage(error, 'The cloud library could not be checked for duplicates.'));
  }
  return ((data as PublicCloudTrackRow[] | null) ?? [])[0] ?? null;
}

async function findPublicTrackById(
  client: CloudClient,
  trackId: string,
): Promise<PublicCloudTrackRow | null> {
  try {
    const { data, error } = await client
      .from('cloud_tracks')
      .select('*')
      .eq('id', trackId)
      .limit(1);
    if (error) return null;
    return ((data as PublicCloudTrackRow[] | null) ?? [])[0] ?? null;
  } catch {
    return null;
  }
}

async function removeObjectsBestEffort(client: CloudClient, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await client.storage.from('music').remove([...paths]);
  } catch {
    /* best-effort rollback: orphaned objects are unguessable UUID paths */
  }
}

/**
 * Upload one file to the public catalogue. Returns `duplicate` without
 * touching storage when the fingerprint already exists in cloud_tracks.
 * Throws a friendly Error on failure (after rolling back any objects
 * this attempt uploaded).
 */
export async function uploadPublicCloudFile(
  client: CloudClient,
  file: File,
  callbacks: PublicUploadFileCallbacks = {},
): Promise<PublicUploadOutcome> {
  if (callbacks.signal?.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
  const rejection = validateUploadFile(file, 'cloud');
  if (rejection) throw new Error(rejection);

  const [{ tags, warning }, fingerprint] = await Promise.all([
    readTags(file),
    callbacks.fingerprint ? Promise.resolve(callbacks.fingerprint) : fingerprintFile(file),
  ]);
  let duration = tags.duration ?? 0;
  if (!duration) {
    const probed = await probeAudioDuration(file);
    if (probed) duration = probed;
  }
  if (!duration || !Number.isFinite(duration)) {
    throw new Error(
      'This audio file could not be decoded by your browser — it may be damaged or use an unsupported codec.',
    );
  }

  let artwork: Blob | undefined;
  if (tags.artwork) {
    try {
      artwork = await compressArtwork(tags.artwork);
    } catch {
      artwork = tags.artwork;
    }
  }

  const title = (tags.title ?? '').trim() || file.name.replace(/\.[^.]+$/, '');
  const artist = (tags.artist ?? '').trim() || 'Unknown Artist';
  const album = (tags.album ?? '').trim() || 'Unknown Album';
  callbacks.onMetadata?.({ title, artist });

  const existing = await findPublicTrackByFingerprint(client, fingerprint);
  if (existing) return { status: 'duplicate', existing };

  const accessToken = await client.getAccessToken();
  if (!accessToken) throw new Error('Your session has expired. Please sign in as the owner again.');

  const makeId = callbacks.makeId ?? newUuid;
  const trackId = makeId();
  const storagePath = `${trackId}${audioExtensionFor(file)}`;
  const uploadedPaths: string[] = [];

  try {
    if (callbacks.signal?.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
    await uploadViaXhr({
      baseUrl: client.storageBaseUrl,
      anonKey: client.anonKey,
      accessToken,
      path: storagePath,
      file,
      contentType: guessMimeType(file),
      signal: callbacks.signal,
      onProgress: callbacks.onProgress,
    });
    uploadedPaths.push(storagePath);

    let artworkPath: string | null = null;
    if (artwork) {
      artworkPath = `${trackId}/${makeId()}.jpg`;
      const { error } = await client.storage.from('music').upload(artworkPath, artwork, {
        contentType: artwork.type || 'image/jpeg',
        upsert: false,
      });
      if (error) throw new Error(`Cover artwork upload failed: ${friendlyPublicUploadError(error)}`);
      uploadedPaths.push(artworkPath);
    }

    const row = {
      id: trackId,
      title,
      artist,
      album,
      year: tags.year ?? null,
      genre: tags.genre ?? null,
      duration: Math.round(duration),
      fingerprint,
      file_size: file.size,
      storage_path: storagePath,
      artwork_path: artworkPath,
    };
    const { data, error } = await client.from('cloud_tracks').insert(row).select('*').single();
    if (error) {
      // The row may have committed despite the lost/error response; if
      // so, succeed with it and leave its objects untouched.
      const raced = await findPublicTrackById(client, trackId);
      if (raced) return { status: 'uploaded', row: raced, warning };
      throw new Error(friendlyPublicUploadError(error));
    }
    return { status: 'uploaded', row: (data as PublicCloudTrackRow | null) ?? (row as PublicCloudTrackRow), warning };
  } catch (error) {
    await removeObjectsBestEffort(client, uploadedPaths);
    if (error instanceof Error && error.message.startsWith('This file is larger')) throw error;
    throw new Error(friendlyPublicUploadError(error));
  }
}

/**
 * Delete a public catalogue track: row first (RLS owner-only), then its
 * storage objects. If object cleanup partly fails the row is still gone;
 * the caller is told which paths were left behind.
 */
export async function deletePublicCloudTrack(
  client: CloudClient,
  row: PublicCloudTrackRow,
): Promise<{ removedPaths: string[]; failedPaths: string[] }> {
  const { error } = await client.from('cloud_tracks').delete().eq('id', row.id);
  if (error) {
    throw new Error(
      friendlyPublicUploadError(error) === friendlyUploadError(error)
        ? serviceErrorMessage(error, 'This cloud song could not be deleted.')
        : friendlyPublicUploadError(error),
    );
  }
  const paths = [row.storage_path, row.artwork_path].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  const removedPaths: string[] = [];
  const failedPaths: string[] = [];
  for (const storagePath of [...new Set(paths)]) {
    try {
      const result = await client.storage.from('music').remove([storagePath]);
      if (result && typeof result === 'object' && 'error' in result && result.error) {
        throw result.error;
      }
      removedPaths.push(storagePath);
    } catch {
      failedPaths.push(storagePath);
    }
  }
  return { removedPaths, failedPaths };
}

export interface PublicImportOptions {
  onItemUpdate?: (item: ImportItem, index: number) => void;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  makeId?: () => string;
}

/**
 * Batch version mirroring the local import flow: per-file status updates,
 * in-batch + cloud_tracks duplicate detection, failures recorded per
 * file while the remaining files keep going.
 */
export async function importPublicCloudFiles(
  client: CloudClient,
  files: File[],
  options: PublicImportOptions = {},
): Promise<ImportSummary> {
  const items: ImportItem[] = files.map((file) => ({
    id: uid('imp'),
    fileName: file.name,
    size: file.size,
    status: 'queued',
    progress: 0,
  }));
  const seenInBatch = new Map<string, string>();
  const updated: ImportItem[] = [];
  let done = 0;

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const item = { ...items[index] };
    const advance = (patch: Partial<ImportItem>) => {
      Object.assign(item, patch);
      options.onItemUpdate?.({ ...item }, index);
      const existingIndex = updated.findIndex((entry) => entry.id === item.id);
      if (existingIndex >= 0) updated[existingIndex] = { ...item };
      else updated.push({ ...item });
    };

    if (options.signal?.aborted) {
      advance({ status: 'error', message: 'Upload cancelled', progress: 100 });
      done += 1;
      options.onProgress?.(done, files.length);
      continue;
    }

    try {
      const rejection = validateUploadFile(file, 'cloud');
      if (rejection) {
        advance({ status: 'error', message: rejection, progress: 100 });
        continue;
      }

      advance({ status: 'reading', progress: 8 });
      const fingerprint = await fingerprintFile(file);
      const duplicateOfBatch = seenInBatch.get(fingerprint);
      if (duplicateOfBatch) {
        advance({
          status: 'duplicate',
          message: `Same file as “${duplicateOfBatch}” in this batch.`,
          progress: 100,
        });
        continue;
      }
      seenInBatch.set(fingerprint, file.name);

      advance({ status: 'metadata', progress: 30 });
      const outcome = await uploadPublicCloudFile(client, file, {
        fingerprint,
        signal: options.signal,
        makeId: options.makeId,
        onMetadata: ({ title, artist }) => advance({ title, artist }),
        onProgress: (percent) =>
          advance({ status: 'saving', progress: Math.min(95, Math.round(55 + (percent / 100) * 40)) }),
      });

      if (outcome.status === 'duplicate') {
        advance({
          status: 'duplicate',
          message: `Already in the cloud library as “${outcome.existing.title}”.`,
          progress: 100,
          trackId: outcome.existing.id,
          title: outcome.existing.title,
          artist: outcome.existing.artist,
        });
      } else {
        advance({
          status: 'imported',
          progress: 100,
          trackId: outcome.row.id,
          title: outcome.row.title,
          artist: outcome.row.artist,
          message: outcome.warning
            ? 'Tags could not be read, so details were taken from the file name.'
            : undefined,
        });
      }
    } catch (error) {
      advance({
        status: 'error',
        message: error instanceof Error ? error.message : 'Cloud upload failed.',
        progress: 100,
      });
    } finally {
      done += 1;
      options.onProgress?.(done, files.length);
    }
  }

  const finalItems = items.map((item) => updated.find((entry) => entry.id === item.id) ?? item);
  return {
    imported: finalItems.filter((item) => item.status === 'imported').length,
    duplicates: finalItems.filter((item) => item.status === 'duplicate').length,
    failed: finalItems.filter((item) => item.status === 'error').length,
    items: finalItems,
  };
}
