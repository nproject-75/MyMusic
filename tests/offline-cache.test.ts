import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, resetDatabase } from '../src/lib/db';
import {
  downloadTrackOffline,
  evictToFit,
  getCachedCloudAudio,
  removeTrackOffline,
} from '../src/lib/offlineCache';
import { makeTrack } from './helpers';

const BASE = 'https://proj.supabase.co';
const REF = 'cloud:22222222-2222-4222-8222-222222222222';
const KEY = `${BASE}/storage/v1/object/public/music/22222222-2222-4222-8222-222222222222.mp3`;

class FakeCache {
  store = new Map<string, Response>();
  private keyOf(request: string | Request): string {
    return typeof request === 'string' ? request : request.url;
  }
  async match(request: string | Request): Promise<Response | undefined> {
    return this.store.get(this.keyOf(request))?.clone();
  }
  async put(request: string | Request, response: Response): Promise<void> {
    this.store.set(this.keyOf(request), response);
  }
  async delete(request: string | Request): Promise<boolean> {
    return this.store.delete(this.keyOf(request));
  }
  async keys(): Promise<Request[]> {
    return [...this.store.keys()].map((key) => new Request(key));
  }
}

const fakeCache = new FakeCache();
const track = makeTrack({ id: REF, title: 'Cloud Tune', source: 'cloud', storagePath: '22222222-2222-4222-8222-222222222222.mp3' });

function stubFetch(bytes: Uint8Array) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Blob([bytes.buffer as ArrayBuffer]), { headers: { 'content-length': String(bytes.length) } })),
  );
}

beforeEach(async () => {
  await resetDatabase();
  fakeCache.store.clear();
  vi.stubGlobal('caches', {
    open: async () => fakeCache,
    keys: async () => ['mymusic-audio-v1'],
    delete: async () => true,
    has: async () => true,
    match: async () => undefined,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('downloadTrackOffline', () => {
  it('stores the audio in the Cache API and records it in Dexie', async () => {
    const progress: number[] = [];
    stubFetch(new TextEncoder().encode('hello-audio'));

    const record = await downloadTrackOffline(track, {
      storageBaseUrl: BASE,
      capBytes: 1024 * 1024,
      onProgress: (p) => progress.push(p),
    });

    expect(record.ref).toBe(REF);
    expect(record.sizeBytes).toBe('hello-audio'.length);
    expect(record.cacheKey).toBe(KEY);
    expect(progress[progress.length - 1]).toBe(100);

    const cached = await fakeCache.match(KEY);
    expect(cached).toBeTruthy();
    expect(await cached?.text()).toBe('hello-audio');
    expect(await db.offlineTracks.get(REF)).toEqual(record);
  });

  it('evicts the least-recently-used songs to fit under the cap', async () => {
    const now = Date.now();
    await db.offlineTracks.bulkPut([
      { ref: 'cloud:old', cacheKey: `${BASE}/old.mp3`, sizeBytes: 600, title: 'Old', addedAt: now - 2000, lastUsedAt: now - 2000 },
      { ref: 'cloud:newer', cacheKey: `${BASE}/newer.mp3`, sizeBytes: 300, title: 'Newer', addedAt: now - 1000, lastUsedAt: now - 1000 },
    ]);
    await fakeCache.put(`${BASE}/old.mp3`, new Response('old'));
    await fakeCache.put(`${BASE}/newer.mp3`, new Response('newer'));

    stubFetch(new TextEncoder().encode('x'.repeat(500)));
    await downloadTrackOffline(track, { storageBaseUrl: BASE, capBytes: 1000 });

    // 600 (old) + 300 (newer) + 500 (new) = 1400 > 1000 → evict "old" (LRU).
    expect(await db.offlineTracks.get('cloud:old')).toBeUndefined();
    expect(await fakeCache.match(`${BASE}/old.mp3`)).toBeUndefined();
    expect(await db.offlineTracks.get('cloud:newer')).toBeTruthy();
    expect(await db.offlineTracks.get(REF)).toBeTruthy();
  });

  it('rejects a song larger than the whole cap without storing anything', async () => {
    stubFetch(new TextEncoder().encode('x'.repeat(2000)));
    await expect(downloadTrackOffline(track, { storageBaseUrl: BASE, capBytes: 1000 })).rejects.toThrow(/larger than your offline limit/i);
    expect(await db.offlineTracks.get(REF)).toBeUndefined();
    expect(await fakeCache.match(KEY)).toBeUndefined();
  });

  it('surfaces HTTP failures readably', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    await expect(downloadTrackOffline(track, { storageBaseUrl: BASE, capBytes: 1000 })).rejects.toThrow(/Download failed \(503\)/);
  });
});

describe('cached playback + removal', () => {
  it('returns the cached blob and touches lastUsedAt', async () => {
    stubFetch(new TextEncoder().encode('cached-bytes'));
    await downloadTrackOffline(track, { storageBaseUrl: BASE, capBytes: 1024 * 1024 });
    await db.offlineTracks.update(REF, { lastUsedAt: 1 });

    const blob = await getCachedCloudAudio(track, BASE);
    expect(blob?.size).toBe('cached-bytes'.length);
    expect((await db.offlineTracks.get(REF))?.lastUsedAt).toBeGreaterThan(1);
  });

  it('returns null on a cache miss', async () => {
    await expect(getCachedCloudAudio(track, BASE)).resolves.toBeNull();
  });

  it('removeTrackOffline deletes cache entry and record', async () => {
    stubFetch(new TextEncoder().encode('bye'));
    await downloadTrackOffline(track, { storageBaseUrl: BASE, capBytes: 1024 * 1024 });
    await removeTrackOffline(REF);
    expect(await db.offlineTracks.get(REF)).toBeUndefined();
    expect(await fakeCache.match(KEY)).toBeUndefined();
  });

  it('evictToFit respects a shrunk cap (Settings limit change)', async () => {
    const now = Date.now();
    await db.offlineTracks.bulkPut([
      { ref: 'cloud:a', cacheKey: `${BASE}/a.mp3`, sizeBytes: 800, title: 'A', addedAt: now - 2, lastUsedAt: now - 2 },
      { ref: 'cloud:b', cacheKey: `${BASE}/b.mp3`, sizeBytes: 800, title: 'B', addedAt: now - 1, lastUsedAt: now - 1 },
    ]);
    const evicted = await evictToFit(0, 1000);
    expect(evicted).toEqual(['cloud:a']);
    expect(await db.offlineTracks.get('cloud:b')).toBeTruthy();
  });
});
