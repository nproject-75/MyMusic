import { describe, expect, it, vi } from 'vitest';
import {
  cloudRowToTrack,
  fromCloudTrackId,
  isCloudTrackId,
  toCloudTrackId,
} from '../src/lib/cloud/adapter';
import { listFriends, removeFriend, respondToFriendRequest, searchUsers } from '../src/lib/cloud/friendsService';
import { SignedUrlCache } from '../src/lib/cloud/signedUrlCache';
import {
  logCloudPlay,
  setFriendVisibility,
} from '../src/lib/cloud/sharingService';
import { mintPlaybackUrl, getPlaybackUrl } from '../src/lib/cloud/streamingService';
import type { CloudClient, CloudTrackRow } from '../src/lib/cloud/types';
import {
  enqueueItems,
  patchItem,
  removeItem,
  retryItem,
  createUploadQueue,
} from '../src/lib/cloud/uploadQueue';
import { fileSizeLimitError, friendlyUploadError, hslToHex, uploadCloudTrack } from '../src/lib/cloud/uploadService';
import { validateUsername, sanitizeUsername } from '../src/lib/cloud/username';
import { resolveSupabaseConfig, getSupabaseConfig, describeConfig } from '../src/lib/runtimeConfig';

/* ------------------------------------------------------------------ */
/* Fake cloud client                                                   */
/* ------------------------------------------------------------------ */

interface QueryResult {
  data: unknown;
  error: unknown;
}

class FakeQuery {
  op = 'select';
  private opSet = false;
  inserted: unknown;
  updated: unknown;
  table: string;
  constructor(
    private client: FakeClient,
    table: string,
  ) {
    this.table = table;
  }
  private record(method: string, args: unknown[]) {
    // Record the first verb only: `.insert(row).select('*')` stays 'insert',
    // `.select('*').eq(...).single()` stays 'select'.
    if (!this.opSet && (method === 'insert' || method === 'select')) {
      this.op = method;
      this.opSet = true;
    }
    this.client.log.push({ table: this.table, method, args });
    return this;
  }
  select(...args: unknown[]) { return this.record('select', args); }
  insert(row: unknown) { this.inserted = row; return this.record('insert', [row]); }
  update(row: unknown) { this.updated = row; return this.record('update', [row]); }
  delete(...args: unknown[]) { return this.record('delete', args); }
  eq(...args: unknown[]) { return this.record('eq', args); }
  or(...args: unknown[]) { return this.record('or', args); }
  in(...args: unknown[]) { return this.record('in', args); }
  order(...args: unknown[]) { return this.record('order', args); }
  limit(...args: unknown[]) { return this.record('limit', args); }
  single() {
    return Promise.resolve(this.client.respond(this.table, this));
  }
  then<T>(onFulfilled?: (v: QueryResult) => T, onRejected?: (e: unknown) => T) {
    return Promise.resolve(this.client.respond(this.table, this)).then(onFulfilled, onRejected);
  }
}

class FakeClient implements CloudClient {
  log: { table: string; method: string; args: unknown[] }[] = [];
  rpcLog: { fn: string; args?: Record<string, unknown> }[] = [];
  storageLog: { bucket: string; method: string; args: unknown[] }[] = [];
  invokeLog: string[] = [];
  userId: string | null = 'user-1';
  storageBaseUrl = 'https://example.supabase.co';
  anonKey = 'anon-test-key';
  responder: (table: string, query: FakeQuery) => QueryResult = () => ({ data: [], error: null });
  rpcResponder: (fn: string) => QueryResult = () => ({ data: null, error: null });
  invokeResponder: () => QueryResult = () => ({ data: null, error: { message: 'not deployed' } });
  signedUrlResponder: () => QueryResult = () => ({ data: { signedUrl: 'https://signed.example/x' }, error: null });
  /** Hooks for upload-orchestration tests (B1/B5 regressions). */
  existingTrack: unknown = null;
  appConfigRows: unknown = null;
  insertResponder: ((query: FakeQuery) => QueryResult | null) | null = null;

  respond(table: string, q: FakeQuery): QueryResult {
    return this.responder(table, q);
  }
  from(table: string) {
    return new FakeQuery(this, table);
  }
  async rpc(fn: string, args?: Record<string, unknown>) {
    this.rpcLog.push({ fn, args });
    return this.rpcResponder(fn);
  }
  storage = {
    from: (bucket: string) => {
      const client = this;
      return {
        remove: async (paths: unknown) => {
          client.storageLog.push({ bucket, method: 'remove', args: [paths] });
          // Keep the fake bucket in sync so 409-retry behaviour is observable.
          for (const p of (paths as string[]) ?? []) FakeXHR.existingObjects.delete(p);
          return { data: [], error: null };
        },
        list: async (...args: unknown[]) => {
          client.storageLog.push({ bucket, method: 'list', args });
          return { data: [], error: null };
        },
        createSignedUrl: async (...args: unknown[]) => {
          client.storageLog.push({ bucket, method: 'createSignedUrl', args });
          return client.signedUrlResponder();
        },
      };
    },
  };
  functions = {
    invoke: async (fn: string) => {
      this.invokeLog.push(fn);
      return this.invokeResponder();
    },
  };
  async getAccessToken() {
    return 'access-token-1';
  }
  async getUserId() {
    return this.userId;
  }
}

const trackRow: CloudTrackRow = {
  id: '11111111-1111-1111-1111-111111111111',
  owner_id: 'user-1',
  title: 'Song',
  artist: 'Artist',
  album: 'Album',
  album_artist: 'Artist',
  duration_seconds: 180,
  mime_type: 'audio/mpeg',
  file_name: 'song.mp3',
  file_size_bytes: 1234,
  fingerprint: 'fp',
  storage_path: 'user-1/11111111-1111-1111-1111-111111111111',
  year: 2024,
  genre: 'Rock',
  lyrics: null,
  accent: '#aabbcc',
  accent_alt: null,
  friend_visibility: 'private',
  created_at: '2026-01-01T00:00:00.000Z',
};

/* ------------------------------------------------------------------ */

describe('username rules (mirror the DB CHECK)', () => {
  it('sanitizes case and whitespace', () => {
    expect(sanitizeUsername('  Kate_99 ')).toBe('kate_99');
    expect(validateUsername('Kate_99')).toBeNull();
  });
  it('rejects too short/long and bad characters', () => {
    expect(validateUsername('ab')).toMatch(/at least 3/);
    expect(validateUsername('a'.repeat(21))).toMatch(/at most 20/);
    expect(validateUsername('bad name')).not.toBeNull();
    expect(validateUsername('_leading')).not.toBeNull();
    expect(validateUsername('good_name2')).toBeNull();
  });
});

describe('cloud track adapter', () => {
  it('namespaces ids and maps row fields onto the V1 Track shape', () => {
    const track = cloudRowToTrack(trackRow, { favorite: true });
    expect(track.id).toBe(`cloud:${trackRow.id}`);
    expect(track.title).toBe('Song');
    expect(track.year).toBe(2024);
    expect(track.genre).toBe('Rock');
    expect(track.accent).toBe('#aabbcc');
    expect(track.favorite).toBe(true);
    expect(isCloudTrackId(track.id)).toBe(true);
    expect(fromCloudTrackId(track.id)).toBe(trackRow.id);
    expect(fromCloudTrackId('local-id')).toBeNull();
    expect(toCloudTrackId(track.id)).toBe(track.id);
  });
  it('tolerates null metadata', () => {
    const track = cloudRowToTrack({ ...trackRow, fingerprint: null, year: null, genre: null, accent: null });
    expect(track.fingerprint).toBe('');
    expect(track.year).toBeUndefined();
    expect(track.accent).toBeUndefined();
  });
});

describe('upload queue reducer', () => {
  it('enqueues, patches, retries only failed items and keeps track ids', () => {
    let state = createUploadQueue();
    state = enqueueItems(state, [{ id: 'a', trackId: 't-1', fileName: 'a.mp3', size: 10 }]);
    expect(state.items[0].status).toBe('queued');
    state = patchItem(state, 'a', { status: 'error', message: 'nope' });
    const retried = retryItem(state, 'a');
    expect(retried.items[0].status).toBe('queued');
    expect(retried.items[0].trackId).toBe('t-1'); // retry reuses the reservation identity
    expect(retried.items[0].message).toBeUndefined();
    const done = patchItem(retried, 'a', { status: 'done' });
    expect(retryItem(done, 'a').items[0].status).toBe('done'); // not retryable
    expect(removeItem(done, 'a').items).toHaveLength(0);
  });
});

describe('hslToHex + upload error mapping', () => {
  it('converts hsl accents and passes hex through', () => {
    expect(hslToHex('#AABBCC')).toBe('#aabbcc');
    expect(hslToHex('hsl(0 100% 50%)')).toBe('#ff0000');
    expect(hslToHex('hsl(120 100% 25%)')).toBe('#008000');
    expect(hslToHex('not-a-color')).toBeUndefined();
    expect(hslToHex(undefined)).toBeUndefined();
  });
  it('maps quota/reservation errors to friendly messages', () => {
    expect(friendlyUploadError(new Error('personal_quota_exceeded: x'))).toMatch(/quota/);
    expect(friendlyUploadError(new Error('provider_capacity_exceeded'))).toMatch(/nearly full/);
    expect(friendlyUploadError(new Error('file size 9 exceeds max_file_bytes 5'))).toMatch(/per-song upload limit/);
    expect(friendlyUploadError(new Error('file size 9 exceeds max_file_bytes 5'))).not.toMatch(/50 MB/);
  });
});

describe('signed URL cache', () => {
  it('reuses fresh entries, remints inside the skew window, and dedupes inflight', async () => {
    let now = 1_000_000;
    const cache = new SignedUrlCache(() => now, 15_000);
    let mints = 0;
    const mint = async () => ({ url: `u${++mints}`, expiresAt: now + 60_000 });
    const first = await cache.get('t1', mint);
    const second = await cache.get('t1', mint);
    expect(second.url).toBe(first.url);
    expect(mints).toBe(1);
    now += 50_000; // 10s of life left < 15s skew -> remint
    const third = await cache.get('t1', mint);
    expect(third.url).not.toBe(first.url);
    expect(mints).toBe(2);

    let slowMints = 0;
    const slowMint = async () => {
      slowMints += 1;
      await new Promise((r) => setTimeout(r, 5));
      return { url: 'slow', expiresAt: Date.now() + 60_000 };
    };
    const [a, b] = await Promise.all([cache.get('t2', slowMint), cache.get('t2', slowMint)]);
    expect(a.url).toBe(b.url);
    expect(slowMints).toBe(1);

    cache.invalidate('t1');
    const fourth = await cache.get('t1', mint);
    expect(fourth.url).not.toBe(third.url);
  });
});

describe('playback URL minting', () => {
  it('prefers the edge function and uses its TTL', async () => {
    const client = new FakeClient();
    client.invokeResponder = () => ({ data: { url: 'https://edge.example/song', expiresIn: 60 }, error: null });
    const entry = await mintPlaybackUrl(client, 'track-1', 'user-1/track-1', () => 0);
    expect(entry.url).toContain('edge.example');
    expect(entry.expiresAt).toBe(60_000);
    expect(client.storageLog).toHaveLength(0);
  });
  it('falls back to direct 60s minting when the function is unavailable', async () => {
    const client = new FakeClient();
    const entry = await mintPlaybackUrl(client, 'track-1', 'user-1/track-1', () => 0);
    expect(entry.url).toContain('signed.example');
    const signed = client.storageLog.find((l) => l.method === 'createSignedUrl');
    expect(signed?.args).toEqual(['user-1/track-1', 60]);
  });
  it('throws a friendly error when neither path can mint (e.g. revoked)', async () => {
    const client = new FakeClient();
    client.invokeResponder = () => ({ data: null, error: { message: '403' } });
    client.signedUrlResponder = () => ({ data: null, error: { message: 'denied' } });
    await expect(mintPlaybackUrl(client, 'track-1', 'user-1/track-1')).rejects.toThrow(/no longer available/);
    const cache = new SignedUrlCache();
    await expect(getPlaybackUrl(client, cache, 'track-1', 'user-1/track-1')).rejects.toThrow(/no longer available/);
  });
});

describe('friends service (fake client)', () => {
  it('short-circuits trivial searches without calling the RPC', async () => {
    const client = new FakeClient();
    expect(await searchUsers(client, 'x')).toEqual([]);
    expect(client.rpcLog).toHaveLength(0);
  });
  it('maps friendships edges to the other users', async () => {
    const client = new FakeClient();
    client.userId = 'me';
    client.responder = (table, query) => {
      if (table === 'friendships') {
        return { data: [{ user_a_id: 'me', user_b_id: 'other-1' }, { user_a_id: 'other-2', user_b_id: 'me' }], error: null };
      }
      if (table === 'profiles') {
        return { data: [{ id: 'other-1', username: 'one', display_name: 'One', avatar_path: null }, { id: 'other-2', username: 'two', display_name: 'Two', avatar_path: null }], error: null };
      }
      void query;
      return { data: [], error: null };
    };
    const friends = await listFriends(client, 'me');
    expect(friends.map((f) => f.username)).toEqual(['one', 'two']);
  });
  it('removeFriend deletes the canonical pair regardless of direction', async () => {
    const client = new FakeClient();
    client.userId = 'zzz-user';
    await removeFriend(client, 'aaa-user');
    const eqs = client.log.filter((l) => l.method === 'eq').map((l) => l.args);
    expect(eqs).toContainEqual(['user_a_id', 'aaa-user']);
    expect(eqs).toContainEqual(['user_b_id', 'zzz-user']);
  });
  it('responds via RPC with the documented params', async () => {
    const client = new FakeClient();
    client.rpcResponder = () => ({ data: { id: 'r1', status: 'accepted' }, error: null });
    const row = await respondToFriendRequest(client, 'r1', 'accept');
    expect(row.status).toBe('accepted');
    expect(client.rpcLog[0]).toEqual({ fn: 'respond_to_friend_request', args: { p_request_id: 'r1', p_action: 'accept' } });
  });
});

describe('sharing service (fake client)', () => {
  it('updates friend_visibility for the track', async () => {
    const client = new FakeClient();
    await setFriendVisibility(client, 'track-9', 'all_friends');
    const update = client.log.find((l) => l.method === 'update');
    expect(update?.args).toEqual([{ friend_visibility: 'all_friends' }]);
    expect(client.log.some((l) => l.method === 'eq' && l.args[1] === 'track-9')).toBe(true);
  });
  it('logs cloud plays as history inserts and never throws remotely', async () => {
    const client = new FakeClient();
    await logCloudPlay(client, 'track-9', 42.6);
    const insert = client.log.find((l) => l.table === 'listening_history' && l.method === 'insert');
    expect(insert?.args[0]).toMatchObject({ track_id: 'track-9', duration_played_seconds: 43 });
  });
});

/* ------------------------------------------------------------------ */
/* XHR upload orchestration                                            */
/* ------------------------------------------------------------------ */

class FakeXHR {
  static instances: FakeXHR[] = [];
  static failWithStatus: number | null = null;
  /** Object keys already present in the fake bucket (for the B1 409 loop). */
  static existingObjects = new Set<string>();
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 200;
  responseText = '';
  headers: Record<string, string> = {};
  url = '';
  aborted = false;
  constructor() {
    FakeXHR.instances.push(this);
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  send(_body: unknown) {
    this.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
    const key = decodeURIComponent(this.url.split('/object/music/')[1] ?? '');
    if (FakeXHR.failWithStatus) {
      this.status = FakeXHR.failWithStatus;
      this.responseText = 'denied by policy';
    } else if (FakeXHR.existingObjects.has(key)) {
      // Real Storage with x-upsert:false rejects a second PUT to the same path.
      this.status = 409;
      this.responseText = '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}';
    } else {
      this.status = 200;
      FakeXHR.existingObjects.add(key);
    }
    this.onload?.();
  }
}

describe('cloud upload orchestration', () => {
  const meta = {
    title: 'Song', artist: 'Artist', album: 'Album', albumArtist: 'Artist',
    durationSeconds: 180, mimeType: 'audio/mpeg', fingerprint: 'fp1',
  };

  function setup() {
    FakeXHR.instances = [];
    FakeXHR.failWithStatus = null;
    FakeXHR.existingObjects = new Set<string>();
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const client = new FakeClient();
    client.rpcResponder = (fn) =>
      fn === 'reserve_storage'
        ? { data: { id: 'res-1', status: 'held' }, error: null }
        : { data: null, error: null };
    client.responder = (table, query) => {
      if (table === 'app_config') {
        return { data: client.appConfigRows ?? [], error: null };
      }
      if (table === 'tracks') {
        if (query.op === 'select') {
          return client.existingTrack
            ? { data: client.existingTrack, error: null }
            : { data: null, error: { message: 'JSON object requested, no rows', code: 'PGRST116' } };
        }
        const hooked = client.insertResponder?.(query);
        if (hooked) return hooked;
        return { data: { ...(query.inserted as object), created_at: '2026-01-01T00:00:00Z' }, error: null };
      }
      return { data: [], error: null };
    };
    const file = new File(['x'.repeat(100)], 'song.mp3', { type: 'audio/mpeg' });
    return { client, file };
  }

  it('reserves, uploads with progress, then inserts the track row', async () => {
    const { client, file } = setup();
    const progress: number[] = [];
    const trackId = '22222222-2222-2222-2222-222222222222';
    const row = await uploadCloudTrack(client, {
      file, trackId, metadata: meta, onProgress: (p) => progress.push(p),
    });
    expect(progress).toContain(50);
    expect(client.rpcLog.map((r) => r.fn)).toEqual(['reserve_storage']);
    expect(FakeXHR.instances[0].url).toContain(`/storage/v1/object/music/user-1/${trackId}`);
    expect(FakeXHR.instances[0].headers.Authorization).toBe('Bearer access-token-1');
    expect(row.storage_path).toBe(`user-1/${trackId}`);
    expect(row.title).toBe('Song');
    vi.unstubAllGlobals();
  });

  it('releases the reservation when the storage upload fails', async () => {
    const { client, file } = setup();
    FakeXHR.failWithStatus = 403;
    await expect(
      uploadCloudTrack(client, { file, trackId: '33333333-3333-3333-3333-333333333333', metadata: meta }),
    ).rejects.toThrow(/Storage upload failed \(403\)/);
    expect(client.rpcLog.map((r) => r.fn)).toContain('release_reservation');
    vi.unstubAllGlobals();
  });

  it('surfaces provider-capacity errors before any bytes are sent', async () => {
    const { client, file } = setup();
    client.rpcResponder = () => ({ data: null, error: { message: 'provider_capacity_exceeded: full' } });
    await expect(
      uploadCloudTrack(client, { file, trackId: '44444444-4444-4444-4444-444444444444', metadata: meta }),
    ).rejects.toThrow(/nearly full/);
    expect(FakeXHR.instances).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('B1 regression: retry after a finalize failure does not loop on the existing object', async () => {
    const { client, file } = setup();
    const trackId = '55555555-5555-5555-5555-555555555555';
    // First attempt: bytes upload fine, the tracks-row insert fails.
    let inserts = 0;
    client.insertResponder = () => {
      inserts += 1;
      return inserts === 1
        ? { data: null, error: { message: 'check constraint violated' } }
        : null;
    };
    await expect(uploadCloudTrack(client, { file, trackId, metadata: meta })).rejects.toThrow();
    // The orphaned object must have been cleared, so retrying the SAME
    // trackId (what the queue's Retry button does) can succeed instead of
    // failing forever with Storage 409 "already exists".
    const row = await uploadCloudTrack(client, { file, trackId, metadata: meta });
    expect(row.storage_path).toBe(`user-1/${trackId}`);
    expect(client.storageLog.filter((e) => e.method === 'remove').length).toBeGreaterThan(0);
    expect(client.rpcLog.map((r) => r.fn)).toEqual(
      expect.arrayContaining(['reserve_storage', 'release_reservation', 'reserve_storage']),
    );
    vi.unstubAllGlobals();
  });

  it('B1 regression: a retry clears a stale object left by a pre-fix failed finalize', async () => {
    const { client, file } = setup();
    const trackId = '66666666-6666-6666-6666-666666666666';
    FakeXHR.existingObjects.add(`user-1/${trackId}`);
    const row = await uploadCloudTrack(client, { file, trackId, metadata: meta });
    expect(row.storage_path).toBe(`user-1/${trackId}`);
    vi.unstubAllGlobals();
  });

  it('B1 regression: insert response lost but row committed returns the existing track', async () => {
    const { client, file } = setup();
    const trackId = '77777777-7777-7777-7777-777777777777';
    const committed = { id: trackId, owner_id: 'user-1', title: 'Song', storage_path: `user-1/${trackId}` };
    let selects = 0;
    client.insertResponder = () => {
      client.existingTrack = committed;
      return { data: null, error: { message: 'network error' } };
    };
    client.responder = (table, query) => {
      if (table === 'tracks' && query.op === 'insert') {
        return { data: null, error: { message: 'network error' } };
      }
      if (table === 'tracks' && query.op === 'select') {
        selects += 1;
        return selects === 1
          ? { data: null, error: { message: 'no rows', code: 'PGRST116' } }
          : { data: committed, error: null };
      }
      if (table === 'app_config') return { data: [], error: null };
      return { data: [], error: null };
    };
    const row = await uploadCloudTrack(client, { file, trackId, metadata: meta });
    expect(row).toEqual(committed);
    // Must NOT delete the object belonging to the committed row.
    expect(client.storageLog.filter((e) => e.method === 'remove')).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('B5 helper: fileSizeLimitError enforces the configured max, tolerates unknown limits', () => {
    expect(fileSizeLimitError(50, 50)).toBeNull();
    expect(fileSizeLimitError(49, 50)).toBeNull();
    expect(fileSizeLimitError(51, 50)).toMatch(/larger than the .* per-song limit/);
    // Exact audit example: 63 MiB file vs server-configured 50 MiB max.
    expect(fileSizeLimitError(63 * 1024 * 1024, 52428800)).toBe(
      'This file is larger than the 50 MB per-song limit (63 MB). Choose a smaller file.',
    );
    expect(fileSizeLimitError(10 ** 9, null)).toBeNull();
    expect(fileSizeLimitError(10 ** 9, undefined)).toBeNull();
    expect(fileSizeLimitError(10 ** 9, 0)).toBeNull();
  });

  it('B5 regression: a file over the server-configured max is rejected before reserve/upload', async () => {
    const { client, file } = setup(); // file is 100 bytes
    client.appConfigRows = [{ max_file_bytes: 50 }];
    await expect(
      uploadCloudTrack(client, { file, trackId: '88888888-8888-8888-8888-888888888888', metadata: meta }),
    ).rejects.toThrow(/50 B|exceeds|larger/i);
    expect(client.rpcLog).toHaveLength(0);
    expect(FakeXHR.instances).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});

describe('runtime config resolution (native shells + build-time)', () => {
  it('runtime values win per-field over build-time values', () => {
    expect(
      resolveSupabaseConfig(
        { supabaseUrl: 'https://runtime.example', supabaseAnonKey: 'runtime-key' },
        { url: 'https://build.example', anonKey: 'build-key' },
      ),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'runtime-key', source: 'window' });
    expect(
      resolveSupabaseConfig({ supabaseUrl: 'https://runtime.example' }, { url: 'https://build.example', anonKey: 'build-key' }),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'build-key', source: 'mixed' });
    expect(resolveSupabaseConfig(undefined, { url: 'https://build.example', anonKey: 'build-key' })).toEqual({
      url: 'https://build.example', anonKey: 'build-key', source: 'build',
    });
    expect(resolveSupabaseConfig(undefined, {})).toEqual({ url: null, anonKey: null, source: 'none' });
    expect(resolveSupabaseConfig({ supabaseUrl: '  ', supabaseAnonKey: 42 }, { url: '', anonKey: null })).toEqual({
      url: null, anonKey: null, source: 'none',
    });
  });

  it('Settings-saved local config beats build-time but loses to runtime injection', () => {
    expect(
      resolveSupabaseConfig(undefined, { url: 'https://build.example', anonKey: 'build-key' },
        { supabaseUrl: 'https://local.example', supabaseAnonKey: 'local-key' }),
    ).toEqual({ url: 'https://local.example', anonKey: 'local-key', source: 'local' });
    expect(
      resolveSupabaseConfig({ supabaseUrl: 'https://runtime.example', supabaseAnonKey: 'runtime-key' },
        { url: 'https://build.example', anonKey: 'build-key' },
        { supabaseUrl: 'https://local.example', supabaseAnonKey: 'local-key' }),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'runtime-key', source: 'window' });
    expect(describeConfig({ url: 'https://local.example', anonKey: 'k', source: 'local' }).reason).toMatch(/Settings/);
  });

  it('describeConfig reports Cloud V2 with source, or Offline V1 with the exact missing piece', () => {
    const cloud = describeConfig({ url: 'https://x.co', anonKey: 'k', source: 'window' });
    expect(cloud.mode).toBe('cloud-v2');
    expect(cloud.reason).toMatch(/runtime/);
    const neither = describeConfig({ url: null, anonKey: null, source: 'none' });
    expect(neither.mode).toBe('offline-v1');
    expect(neither.reason).toMatch(/MYMUSIC_SUPABASE_URL/);
    expect(neither.reason).toMatch(/MYMUSIC_SUPABASE_ANON_KEY/);
    const noKey = describeConfig({ url: 'https://x.co', anonKey: null, source: 'build' });
    expect(noKey.mode).toBe('offline-v1');
    expect(noKey.reason).toMatch(/anon key missing/);
    expect(noKey.reason).not.toMatch(/URL missing/);
  });

  it('getSupabaseConfig reads window.__MYMUSIC_ENV__ when a shell injects it', () => {
    const g = globalThis as { __MYMUSIC_ENV__?: unknown };
    g.__MYMUSIC_ENV__ = { supabaseUrl: 'https://shell.example', supabaseAnonKey: 'shell-key' };
    try {
      const cfg = getSupabaseConfig();
      expect(cfg.url).toBe('https://shell.example');
      expect(cfg.anonKey).toBe('shell-key');
    } finally {
      delete g.__MYMUSIC_ENV__;
    }
  });
});
