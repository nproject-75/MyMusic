/**
 * Shared cache-accounting logic for Phase 7 offline caching.
 *
 * Pure functions used by both the page-side audio cache
 * (lib/offlineCache.ts, Cache API + Dexie records) and the service
 * worker's artwork cache (src/sw.ts, Cache API + a small index), so the
 * eviction rules stay identical — and unit-testable — in both places.
 */

export const ARTWORK_CACHE_NAME = 'mymusic-artwork-v1';
export const ARTWORK_INDEX_CACHE_NAME = 'mymusic-artwork-index-v1';
export const AUDIO_CACHE_NAME = 'mymusic-audio-v1';

/** Hard cap for cached cloud artwork in the service worker (~100 MB). */
export const ARTWORK_CACHE_CAP_BYTES = 100 * 1024 * 1024;

/** Default cap for downloaded cloud audio; configurable in Settings. */
export const DEFAULT_AUDIO_CACHE_CAP_MB = 500;

export function audioCacheCapBytes(capMb: number | undefined | null): number {
  if (typeof capMb !== 'number' || !Number.isFinite(capMb) || capMb <= 0) {
    return DEFAULT_AUDIO_CACHE_CAP_MB * 1024 * 1024;
  }
  return Math.round(capMb * 1024 * 1024);
}

export interface CacheEntryInfo {
  key: string;
  sizeBytes: number;
  lastUsedAt: number;
}

export interface EvictionPlan {
  /** Keys to evict, least-recently-used first. */
  evictKeys: string[];
  /** Whether `incomingBytes` fits within the cap after eviction. */
  fits: boolean;
  /** Byte total of the entries that remain (excluding the incoming item). */
  remainingBytes: number;
}

export function totalCacheBytes(entries: readonly CacheEntryInfo[]): number {
  return entries.reduce((sum, entry) => sum + Math.max(0, entry.sizeBytes), 0);
}

/**
 * Plan LRU eviction so `incomingBytes` fits under `capBytes`.
 *
 * Entries are evicted oldest-first (ties broken by larger size, then key,
 * for determinism) until the incoming item fits. An item larger than the
 * whole cap can never fit: everything is marked for eviction and
 * `fits` is false so callers can reject the item instead of caching it.
 */
export function planLruEviction(
  entries: readonly CacheEntryInfo[],
  incomingBytes: number,
  capBytes: number,
): EvictionPlan {
  const ordered = [...entries].sort(
    (a, b) => a.lastUsedAt - b.lastUsedAt || b.sizeBytes - a.sizeBytes || a.key.localeCompare(b.key),
  );

  if (incomingBytes > capBytes) {
    return { evictKeys: ordered.map((entry) => entry.key), fits: false, remainingBytes: 0 };
  }

  let remaining = totalCacheBytes(ordered);
  const evictKeys: string[] = [];
  for (const entry of ordered) {
    if (remaining + incomingBytes <= capBytes) break;
    evictKeys.push(entry.key);
    remaining -= Math.max(0, entry.sizeBytes);
  }
  return { evictKeys, fits: true, remainingBytes: remaining };
}

/**
 * True for public-bucket artwork object URLs (the service worker caches
 * these stale-while-revalidate). Audio objects share the bucket but use
 * image-vs-audio extensions to stay out of the artwork cache.
 */
export function isCloudArtworkUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (
      url.pathname.includes('/storage/v1/object/public/music/') &&
      /\.(jpe?g|png|webp|avif)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}
