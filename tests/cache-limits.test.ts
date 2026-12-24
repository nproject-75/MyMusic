import { describe, expect, it } from 'vitest';
import {
  ARTWORK_CACHE_CAP_BYTES,
  audioCacheCapBytes,
  isCloudArtworkUrl,
  planLruEviction,
  totalCacheBytes,
  type CacheEntryInfo,
} from '../src/lib/cacheLimits';

const MB = 1024 * 1024;

function entry(key: string, sizeBytes: number, lastUsedAt: number): CacheEntryInfo {
  return { key, sizeBytes, lastUsedAt };
}

describe('planLruEviction', () => {
  it('evicts nothing when the incoming item fits', () => {
    const plan = planLruEviction([entry('a', 100, 1), entry('b', 100, 2)], 50, 1000);
    expect(plan).toEqual({ evictKeys: [], fits: true, remainingBytes: 200 });
  });

  it('evicts least-recently-used entries until the item fits', () => {
    const entries = [entry('newest', 300, 300), entry('oldest', 300, 100), entry('middle', 300, 200)];
    const plan = planLruEviction(entries, 400, 1000);
    // 900 + 400 > 1000 → evict oldest (600 left) → 600+400 = 1000 fits.
    expect(plan.evictKeys).toEqual(['oldest']);
    expect(plan.fits).toBe(true);
    expect(plan.remainingBytes).toBe(600);
  });

  it('evicts multiple entries oldest-first when needed', () => {
    const entries = [entry('a', 400, 1), entry('b', 400, 2), entry('c', 400, 3)];
    const plan = planLruEviction(entries, 500, 1000);
    expect(plan.evictKeys).toEqual(['a', 'b']);
    expect(plan.remainingBytes).toBe(400);
  });

  it('rejects an item larger than the whole cap', () => {
    const plan = planLruEviction([entry('a', 10, 1)], 2000, 1000);
    expect(plan.fits).toBe(false);
    expect(plan.evictKeys).toEqual(['a']);
    expect(plan.remainingBytes).toBe(0);
  });

  it('breaks lastUsedAt ties by larger size first (deterministic)', () => {
    const entries = [entry('small', 100, 5), entry('big', 900, 5)];
    const plan = planLruEviction(entries, 500, 1000);
    expect(plan.evictKeys).toEqual(['big']);
  });

  it('treats a zero cap as fits-nothing', () => {
    expect(planLruEviction([], 0, 0)).toEqual({ evictKeys: [], fits: true, remainingBytes: 0 });
    expect(planLruEviction([entry('a', 10, 1)], 5, 0).fits).toBe(false);
  });

  it('ignores negative sizes in totals', () => {
    expect(totalCacheBytes([entry('a', -50, 1), entry('b', 100, 2)])).toBe(100);
  });
});

describe('audioCacheCapBytes', () => {
  it('converts MB to bytes and falls back to the 500 MB default', () => {
    expect(audioCacheCapBytes(250)).toBe(250 * MB);
    expect(audioCacheCapBytes(undefined)).toBe(500 * MB);
    expect(audioCacheCapBytes(null)).toBe(500 * MB);
    expect(audioCacheCapBytes(0)).toBe(500 * MB);
    expect(audioCacheCapBytes(-5)).toBe(500 * MB);
    expect(audioCacheCapBytes(Number.NaN)).toBe(500 * MB);
  });
});

describe('isCloudArtworkUrl', () => {
  const base = 'https://proj.supabase.co/storage/v1/object/public/music';
  it('matches public artwork objects only', () => {
    expect(isCloudArtworkUrl(`${base}/abc/def.jpg`)).toBe(true);
    expect(isCloudArtworkUrl(`${base}/abc/def.PNG`)).toBe(true);
    expect(isCloudArtworkUrl(`${base}/abc/def.webp?token=x`)).toBe(true);
    // Audio objects in the same bucket are not artwork.
    expect(isCloudArtworkUrl(`${base}/abc.mp3`)).toBe(false);
    expect(isCloudArtworkUrl(`${base}/abc.flac`)).toBe(false);
    // Images elsewhere are not cloud artwork.
    expect(isCloudArtworkUrl('https://example.com/pic.jpg')).toBe(false);
    expect(isCloudArtworkUrl('not a url')).toBe(false);
  });

  it('exposes a sane artwork cap (~100 MB)', () => {
    expect(ARTWORK_CACHE_CAP_BYTES).toBe(100 * MB);
  });
});
