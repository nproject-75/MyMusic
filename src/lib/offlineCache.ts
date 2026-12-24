import type { Track } from '../types';
import {
  AUDIO_CACHE_NAME,
  audioCacheCapBytes,
  planLruEviction,
  totalCacheBytes,
  type CacheEntryInfo,
} from './cacheLimits';
import { publicStorageUrl } from './cloud/adapter';
import { db, type OfflineTrackRow } from './db';

/**
 * Phase 7 offline audio cache (page side).
 *
 * "Make available offline" downloads a public-catalogue song's audio into
 * the Cache API and records it in Dexie (`offlineTracks`) for size
 * accounting and LRU eviction under the Settings cap. Playback checks
 * this cache before touching the network (see lib/playbackResolver.ts),
 * so downloaded songs play with no connection at all.
 *
 * Artwork caching lives in the service worker (src/sw.ts) and shares the
 * same accounting helpers from lib/cacheLimits.ts.
 */

function cacheApiAvailable(): boolean {
  return typeof caches !== 'undefined';
}

async function openAudioCache(): Promise<Cache | null> {
  if (!cacheApiAvailable()) return null;
  return caches.open(AUDIO_CACHE_NAME);
}

/** Cache key (public storage URL) for a cloud track, or null if it has none. */
export function offlineCacheKey(track: Pick<Track, 'storagePath'>, storageBaseUrl: string): string | null {
  return track.storagePath ? publicStorageUrl(storageBaseUrl, track.storagePath) : null;
}

export async function listOfflineTracks(): Promise<OfflineTrackRow[]> {
  return db.offlineTracks.toArray();
}

export async function getOfflineTrack(ref: string): Promise<OfflineTrackRow | undefined> {
  return db.offlineTracks.get(ref);
}

export function offlineEntries(rows: readonly OfflineTrackRow[]): CacheEntryInfo[] {
  return rows.map((row) => ({ key: row.ref, sizeBytes: row.sizeBytes, lastUsedAt: row.lastUsedAt }));
}

export function offlineDownloadedBytes(rows: readonly OfflineTrackRow[]): number {
  return totalCacheBytes(offlineEntries(rows));
}

/** Record a playback of a cached song so LRU keeps it warm. */
export async function touchOfflineTrack(ref: string): Promise<void> {
  try {
    await db.offlineTracks.update(ref, { lastUsedAt: Date.now() });
  } catch {
    /* cache bookkeeping must never break playback */
  }
}

/**
 * Return the cached audio blob for a cloud track, if downloaded.
 * Touches the LRU record on a hit. Returns null on any miss/failure —
 * streaming then proceeds as usual.
 */
export async function getCachedCloudAudio(
  track: Pick<Track, 'id' | 'storagePath'>,
  storageBaseUrl: string,
): Promise<Blob | null> {
  const key = offlineCacheKey(track, storageBaseUrl);
  if (!key) return null;
  try {
    const cache = await openAudioCache();
    if (!cache) return null;
    const response = await cache.match(key);
    if (!response) return null;
    const blob = await response.blob();
    void touchOfflineTrack(track.id);
    return blob;
  } catch {
    return null;
  }
}

/**
 * Evict least-recently-used offline songs until `incomingBytes` fits
 * under `capBytes`. Deletes both the Cache API entries and their Dexie
 * records. Returns the evicted refs (possibly empty).
 */
export async function evictToFit(incomingBytes: number, capBytes: number): Promise<string[]> {
  const rows = await listOfflineTracks();
  const plan = planLruEviction(offlineEntries(rows), incomingBytes, capBytes);
  if (plan.evictKeys.length === 0) return [];

  const byRef = new Map(rows.map((row) => [row.ref, row]));
  const cache = await openAudioCache();
  for (const ref of plan.evictKeys) {
    const row = byRef.get(ref);
    if (cache && row) {
      try {
        await cache.delete(row.cacheKey);
      } catch {
        /* already gone */
      }
    }
    await db.offlineTracks.delete(ref);
  }
  return plan.evictKeys;
}

/** Remove one downloaded song from the cache and the records. */
export async function removeTrackOffline(ref: string): Promise<void> {
  const row = await db.offlineTracks.get(ref);
  if (!row) return;
  const cache = await openAudioCache();
  if (cache) {
    try {
      await cache.delete(row.cacheKey);
    } catch {
      /* already gone */
    }
  }
  await db.offlineTracks.delete(ref);
}

export interface DownloadOfflineOptions {
  storageBaseUrl: string;
  /** Cap in bytes (see audioCacheCapBytes). */
  capBytes: number;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

/**
 * Download a cloud song's audio into the Cache API with progress.
 * Throws readable errors for oversize songs, HTTP failures and aborts.
 * Evicts LRU songs first so the total stays under the cap.
 */
export async function downloadTrackOffline(track: Track, options: DownloadOfflineOptions): Promise<OfflineTrackRow> {
  const cacheKey = offlineCacheKey(track, options.storageBaseUrl);
  if (!cacheKey) {
    throw new Error('This song can’t be saved for offline playback.');
  }
  if (!cacheApiAvailable()) {
    throw new Error('Offline downloads aren’t supported in this browser.');
  }

  const existing = await db.offlineTracks.get(track.id);
  if (existing) return existing;

  const response = await fetch(cacheKey, { signal: options.signal });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status}). Check your connection and try again.`);
  }

  // Tee the response before reading so the untouched clone can be stored
  // in the Cache API (avoids rebuilding a Response from the blob).
  const cacheResponse = response.clone();

  const contentLength = Number(response.headers.get('content-length') ?? 0);
  const chunks: BlobPart[] = [];
  let loaded = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(new Uint8Array(value));
        loaded += value.byteLength;
        if (contentLength > 0) {
          options.onProgress?.(Math.min(100, Math.round((loaded / contentLength) * 100)));
        }
      }
    }
  } else {
    const blobPart = await response.blob();
    chunks.push(blobPart);
    loaded = blobPart.size;
  }

  const type = response.headers.get('content-type') || track.mimeType || 'audio/mpeg';
  const blob = new Blob(chunks, { type });
  const sizeBytes = blob.size;

  if (sizeBytes > options.capBytes) {
    throw new Error(
      `This song is ${formatMiB(sizeBytes)} — larger than your offline limit of ${formatMiB(options.capBytes)}. Raise the limit in Settings to save it.`,
    );
  }

  await evictToFit(sizeBytes, options.capBytes);

  const cache = await openAudioCache();
  if (!cache) {
    throw new Error('Offline downloads aren’t supported in this browser.');
  }
  await cache.put(cacheKey, cacheResponse);

  const now = Date.now();
  const record: OfflineTrackRow = {
    ref: track.id,
    cacheKey,
    sizeBytes,
    title: track.title,
    addedAt: now,
    lastUsedAt: now,
  };
  await db.offlineTracks.put(record);
  options.onProgress?.(100);
  return record;
}

function formatMiB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ */
/* Download state store (drives OfflineDownloadsPanel)                */
/* ------------------------------------------------------------------ */

export type OfflineDownloadStatus = 'downloading' | 'done' | 'error';

export interface OfflineDownloadState {
  ref: string;
  title: string;
  progress: number;
  status: OfflineDownloadStatus;
  error?: string;
}

type Listener = () => void;

let downloadStates: OfflineDownloadState[] = [];
const downloadListeners = new Set<Listener>();
const downloadControllers = new Map<string, AbortController>();

function emitDownloads(next: OfflineDownloadState[]): void {
  downloadStates = next;
  for (const listener of downloadListeners) listener();
}

function setDownloadState(ref: string, patch: Partial<OfflineDownloadState>): void {
  emitDownloads(downloadStates.map((state) => (state.ref === ref ? { ...state, ...patch } : state)));
}

export function subscribeOfflineDownloads(listener: Listener): () => void {
  downloadListeners.add(listener);
  return () => {
    downloadListeners.delete(listener);
  };
}

export function getOfflineDownloadsSnapshot(): OfflineDownloadState[] {
  return downloadStates;
}

export function dismissOfflineDownload(ref: string): void {
  downloadControllers.get(ref)?.abort();
  downloadControllers.delete(ref);
  emitDownloads(downloadStates.filter((state) => state.ref !== ref));
}

/**
 * Start (or restart) an offline download, publishing progress to the
 * download store. Resolves when the song is saved; rejects with the
 * failure message after recording an error state.
 */
export async function startOfflineDownload(
  track: Track,
  options: { storageBaseUrl: string; capMb?: number },
): Promise<OfflineTrackRow> {
  const controller = new AbortController();
  downloadControllers.set(track.id, controller);
  emitDownloads([
    ...downloadStates.filter((state) => state.ref !== track.id),
    { ref: track.id, title: track.title, progress: 0, status: 'downloading' },
  ]);

  try {
    const record = await downloadTrackOffline(track, {
      storageBaseUrl: options.storageBaseUrl,
      capBytes: audioCacheCapBytes(options.capMb),
      signal: controller.signal,
      onProgress: (percent) => setDownloadState(track.id, { progress: percent }),
    });
    downloadControllers.delete(track.id);
    setDownloadState(track.id, { status: 'done', progress: 100 });
    window.setTimeout(() => dismissOfflineDownload(track.id), 4000);
    return record;
  } catch (error) {
    downloadControllers.delete(track.id);
    const cancelled = controller.signal.aborted;
    const message = cancelled
      ? 'Download cancelled.'
      : error instanceof Error
        ? error.message
        : 'Download failed.';
    if (cancelled) {
      emitDownloads(downloadStates.filter((state) => state.ref !== track.id));
    } else {
      setDownloadState(track.id, { status: 'error', error: message });
    }
    throw error instanceof Error ? error : new Error(message);
  }
}
