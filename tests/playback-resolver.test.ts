import { describe, expect, it, vi } from 'vitest';
import {
  PlayableUrlError,
  RefCountedObjectUrls,
  resolvePlayableUrl,
} from '../src/lib/playbackResolver';
import { makeTrack } from './helpers';

const UUID = '22222222-2222-4222-8222-222222222222';
const blob = new Blob(['audio-bytes'], { type: 'audio/mpeg' });

function fakeCache() {
  let counter = 0;
  const created: string[] = [];
  const revoked: string[] = [];
  const cache = new RefCountedObjectUrls(
    () => {
      const url = `blob:fake-${++counter}`;
      created.push(url);
      return url;
    },
    (url) => revoked.push(url),
  );
  return { cache, created, revoked };
}

describe('RefCountedObjectUrls', () => {
  it('shares one URL per ref and revokes it at zero refs', () => {
    const { cache, created, revoked } = fakeCache();
    const first = cache.acquire('local:t1', blob);
    const second = cache.acquire('local:t1', blob);
    expect(second).toBe(first);
    expect(created).toHaveLength(1);

    cache.release('local:t1');
    expect(revoked).toHaveLength(0);
    cache.release('local:t1');
    expect(revoked).toEqual([first]);
    // Extra releases are harmless no-ops.
    cache.release('local:t1');
    expect(revoked).toHaveLength(1);
    expect(cache.size).toBe(0);
  });

  it('keeps refs independent', () => {
    const { cache, revoked } = fakeCache();
    const a = cache.acquire('local:a', blob);
    const b = cache.acquire('local:b', blob);
    expect(a).not.toBe(b);
    cache.release('local:a');
    expect(revoked).toEqual([a]);
    expect(cache.peek('local:b')).toBe(b);
  });
});

describe('resolvePlayableUrl — local tracks', () => {
  it('resolves a ref-counted object URL from the IndexedDB blob', async () => {
    const { cache, revoked } = fakeCache();
    const loadLocalBlob = vi.fn(async () => blob);
    const track = makeTrack({ id: 'local:t1', source: 'local' });

    const entry = await resolvePlayableUrl(track, { loadLocalBlob, objectUrls: cache });
    expect(entry.kind).toBe('local');
    expect(entry.url).toMatch(/^blob:fake-/);
    expect(loadLocalBlob).toHaveBeenCalledWith('local:t1');

    entry.release();
    entry.release(); // idempotent
    expect(revoked).toEqual([entry.url]);
  });

  it('throws a readable error when the blob is missing', async () => {
    const track = makeTrack({ id: 'local:t1', source: 'local' });
    await expect(
      resolvePlayableUrl(track, { loadLocalBlob: async () => undefined, objectUrls: fakeCache().cache }),
    ).rejects.toMatchObject({ kind: 'local-missing' });
    await expect(
      resolvePlayableUrl(track, { loadLocalBlob: async () => undefined }),
    ).rejects.toThrow(/missing from browser storage/i);
  });

  it('plays deduped cloud entries from the local blob (offline)', async () => {
    const { cache } = fakeCache();
    const loadLocalBlob = vi.fn(async () => blob);
    const track = makeTrack({
      id: 'local:t1',
      source: 'local',
      cloudRef: `cloud:${UUID}`,
      availableOffline: true,
    });
    const entry = await resolvePlayableUrl(track, { loadLocalBlob, objectUrls: cache });
    expect(entry.kind).toBe('local');
    expect(loadLocalBlob).toHaveBeenCalledWith('local:t1');
  });
});

describe('resolvePlayableUrl — cloud tracks', () => {
  const cloudTrack = makeTrack({ id: `cloud:${UUID}`, source: 'cloud' });

  it('uses the injected cloud resolver (signed/public URL)', async () => {
    const resolveCloudUrl = vi.fn(async () => ({ url: 'https://proj.supabase.co/stream/a.mp3', expiresAt: 999 }));
    const entry = await resolvePlayableUrl(cloudTrack, { resolveCloudUrl });
    expect(entry.kind).toBe('cloud');
    expect(entry.url).toContain('/stream/a.mp3');
    expect(entry.expiresAt).toBe(999);
    entry.release(); // no-op, must not throw
  });

  it('retries once after invalidating a stale signed URL', async () => {
    const invalidateCloudUrl = vi.fn();
    const resolveCloudUrl = vi
      .fn()
      .mockRejectedValueOnce(new Error('expired'))
      .mockResolvedValueOnce({ url: 'https://proj.supabase.co/stream/fresh.mp3', expiresAt: 123 });
    const entry = await resolvePlayableUrl(cloudTrack, { resolveCloudUrl, invalidateCloudUrl });
    expect(entry.url).toContain('fresh.mp3');
    expect(invalidateCloudUrl).toHaveBeenCalledWith(UUID);
    expect(resolveCloudUrl).toHaveBeenCalledTimes(2);
  });

  it('falls back to a direct public Storage URL from the object key', async () => {
    const track = makeTrack({
      id: `cloud:${UUID}`,
      source: 'cloud',
      storagePath: `${UUID}.mp3`,
    });
    const entry = await resolvePlayableUrl(track, { storageBaseUrl: 'https://proj.supabase.co' });
    expect(entry.kind).toBe('cloud');
    expect(entry.url).toBe(`https://proj.supabase.co/storage/v1/object/public/music/${UUID}.mp3`);
    expect(entry.expiresAt).toBeGreaterThan(Date.now());
  });

  it('rejects with a readable error when no cloud route exists', async () => {
    await expect(resolvePlayableUrl(cloudTrack, {})).rejects.toBeInstanceOf(PlayableUrlError);
    await expect(resolvePlayableUrl(cloudTrack, {})).rejects.toMatchObject({ kind: 'cloud-unavailable' });
    await expect(resolvePlayableUrl(cloudTrack, {})).rejects.toThrow(/unshared or deleted/i);
  });

  it('falls back to the public URL when the cloud resolver keeps failing', async () => {
    const track = makeTrack({ id: `cloud:${UUID}`, source: 'cloud', storagePath: `${UUID}.flac` });
    const resolveCloudUrl = vi.fn(async () => {
      throw new Error('boom');
    });
    const entry = await resolvePlayableUrl(track, {
      resolveCloudUrl,
      invalidateCloudUrl: vi.fn(),
      storageBaseUrl: 'https://proj.supabase.co',
    });
    expect(entry.url).toContain(`/public/music/${UUID}.flac`);
  });
});

describe('resolvePlayableUrl — downloaded cloud tracks (offline cache)', () => {
  const cloudTrack = makeTrack({ id: `cloud:${UUID}`, source: 'cloud', storagePath: `${UUID}.mp3` });

  it('plays the cached blob with no network resolution at all', async () => {
    const { cache, revoked } = fakeCache();
    const resolveCloudUrl = vi.fn(async () => ({ url: 'https://should-not-be-used.invalid/a.mp3', expiresAt: 1 }));
    const getCachedAudio = vi.fn(async () => blob);

    const entry = await resolvePlayableUrl(cloudTrack, {
      objectUrls: cache,
      resolveCloudUrl,
      getCachedAudio,
    });

    expect(entry.kind).toBe('local');
    expect(entry.url).toMatch(/^blob:fake-/);
    expect(resolveCloudUrl).not.toHaveBeenCalled();
    entry.release();
    expect(revoked).toEqual([entry.url]);
  });

  it('falls through to the cloud resolver on a cache miss', async () => {
    const resolveCloudUrl = vi.fn(async () => ({ url: 'https://proj.supabase.co/stream/a.mp3', expiresAt: 999 }));
    const getCachedAudio = vi.fn(async () => null);

    const entry = await resolvePlayableUrl(cloudTrack, { resolveCloudUrl, getCachedAudio });

    expect(entry.kind).toBe('cloud');
    expect(entry.url).toContain('/stream/a.mp3');
    expect(resolveCloudUrl).toHaveBeenCalledWith(UUID);
  });

  it('falls through when the cache lookup itself fails', async () => {
    const resolveCloudUrl = vi.fn(async () => ({ url: 'https://proj.supabase.co/stream/a.mp3', expiresAt: 999 }));
    const getCachedAudio = vi.fn(async () => {
      throw new Error('cache unavailable');
    });

    const entry = await resolvePlayableUrl(cloudTrack, { resolveCloudUrl, getCachedAudio });
    expect(entry.kind).toBe('cloud');
    expect(entry.url).toContain('/stream/a.mp3');
  });
});
