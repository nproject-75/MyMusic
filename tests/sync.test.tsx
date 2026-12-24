// @vitest-environment jsdom
/**
 * Offline-first sync (logged-in users; Dexie is local source of truth).
 *
 *  - Pure engine: union/LWW/tombstone merges for favorites, playlists by
 *    name, history union, and fingerprint ref translation (the same file
 *    on two devices — different local:<dexieId> — must match).
 *  - Integration against real Dexie (fake-indexeddb) + an instrumented
 *    fake Supabase client: first cycle pushes likes/playlists/history,
 *    pull applies remote state, tombstones win/lose by timestamp,
 *    offline failures retain the dirty queue.
 *  - INVARIANT: local audio blobs NEVER leave the device — the fake
 *    client records every payload and the storage upload spy must stay
 *    at zero calls, with no Blob/ArrayBuffer in any payload.
 *  - Provider: first-login toast, debounced push after mutation, and
 *    signed-out inertness (local data untouched, queue preserved).
 */
import { Blob as NodeBlob } from 'node:buffer';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, resetDatabase } from '../src/lib/db';
import {
  createPlaylist,
  recordPlay,
  setFavoriteRef,
  toggleFavorite,
  updatePlaylist,
} from '../src/lib/library';
import type { Track } from '../src/types';
import {
  mergeFavorites,
  mergeHistory,
  mergePlaylists,
  toLocalRef,
  toSyncRef,
  type FavoriteEntry,
} from '../src/lib/cloud/syncEngine';
import { runSyncCycle } from '../src/lib/cloud/syncLocal';
import type { CloudClient } from '../src/lib/cloud/types';
import { AuthProvider, type AuthSession } from '../src/state/AuthProvider';
import { CloudProvider } from '../src/state/CloudProvider';
import { SyncProvider } from '../src/state/SyncProvider';
import { UIProvider } from '../src/state/UIProvider';

const ME = '11111111-1111-4111-8111-111111111111';
const BASE = Date.now() - 120_000; // fixtures are ~2 minutes old: inside the 90-day tombstone horizon
const iso = (ms: number) => new Date(ms).toISOString();
const NOW = Date.now();

// ---------------------------------------------------------------------
// Pure engine: favorites
// ---------------------------------------------------------------------

describe('mergeFavorites', () => {
  const like = (syncRef: string, version: number): FavoriteEntry => ({ syncRef, liked: true, version });
  const unlike = (syncRef: string, version: number): FavoriteEntry => ({ syncRef, liked: false, version });

  it('unions local-only and remote-only likes', () => {
    const { merged } = mergeFavorites([like('cloud:a', 10)], [like('cloud:b', 20)], NOW);
    expect(merged.map((e) => e.syncRef).sort()).toEqual(['cloud:a', 'cloud:b']);
    expect(merged.every((e) => e.liked)).toBe(true);
  });

  it('newer tombstone beats an older like (both directions)', () => {
    const localWin = mergeFavorites([unlike('cloud:a', NOW - 100)], [like('cloud:a', NOW - 300)], NOW);
    expect(localWin.merged).toEqual([{ syncRef: 'cloud:a', liked: false, version: NOW - 100 }]);
    const remoteWin = mergeFavorites([like('cloud:a', NOW - 300)], [unlike('cloud:a', NOW - 100)], NOW);
    expect(remoteWin.merged).toEqual([{ syncRef: 'cloud:a', liked: false, version: NOW - 100 }]);
  });

  it('newer re-like beats an older tombstone', () => {
    const { merged } = mergeFavorites([like('local:fp', NOW - 100)], [unlike('local:fp', NOW - 300)], NOW);
    expect(merged).toEqual([{ syncRef: 'local:fp', liked: true, version: NOW - 100 }]);
  });

  it('tie goes to the tombstone (never resurrect on ambiguity)', () => {
    const { merged } = mergeFavorites([like('cloud:a', NOW - 100)], [unlike('cloud:a', NOW - 100)], NOW);
    expect(merged[0].liked).toBe(false);
  });

  it('expires tombstones older than 90 days', () => {
    const old = NOW - 91 * 24 * 60 * 60 * 1000;
    const { merged, expiredTombstones } = mergeFavorites([unlike('cloud:a', old)], [like('cloud:a', old - 10)], NOW);
    expect(merged).toEqual([]);
    expect(expiredTombstones).toEqual(['cloud:a']);
    // A fresh tombstone is retained.
    const fresh = mergeFavorites([unlike('cloud:a', NOW - 1000)], [], NOW);
    expect(fresh.merged).toHaveLength(1);
    expect(fresh.expiredTombstones).toEqual([]);
  });
});

// ---------------------------------------------------------------------
// Pure engine: ref translation + fingerprint matching across devices
// ---------------------------------------------------------------------

describe('sync ref translation (fingerprint matching)', () => {
  it('maps the same file on two devices to the same sync ref', () => {
    // Device A imported the file as local:aaa, device B as local:zzz —
    // same content fingerprint "fpX" must produce the same sync ref.
    const fpA = new Map([['local:aaa', 'fpX']]);
    const fpB = new Map([['local:zzz', 'fpX']]);
    expect(toSyncRef('local:aaa', fpA)).toBe('local:fpX');
    expect(toSyncRef('local:zzz', fpB)).toBe('local:fpX');
    // …and back to each device's own local ref.
    expect(toLocalRef('local:fpX', new Map([['fpX', 'local:aaa']]))).toBe('local:aaa');
    expect(toLocalRef('local:fpX', new Map([['fpX', 'local:zzz']]))).toBe('local:zzz');
  });

  it('passes cloud refs through and refuses unidentifiable locals', () => {
    expect(toSyncRef('cloud:cu1', new Map())).toBe('cloud:cu1');
    expect(toLocalRef('cloud:cu1', new Map())).toBe('cloud:cu1');
    expect(toSyncRef('local:unknown', new Map())).toBeNull();
    expect(toLocalRef('local:fp-ghost', new Map())).toBeNull();
  });

  it('device B pull of a like made on device A resolves to B local track', () => {
    // A likes local:aaa (fpX) at t=100. B has the file as local:zzz.
    const aEntry: FavoriteEntry = { syncRef: toSyncRef('local:aaa', new Map([['local:aaa', 'fpX']])) as string, liked: true, version: 100 };
    const { merged } = mergeFavorites([], [aEntry], NOW);
    expect(toLocalRef(merged[0].syncRef, new Map([['fpX', 'local:zzz']]))).toBe('local:zzz');
  });
});

// ---------------------------------------------------------------------
// Pure engine: playlists by name + history union
// ---------------------------------------------------------------------

describe('mergePlaylists / mergeHistory', () => {
  const pl = (over: Partial<Parameters<typeof mergePlaylists>[0][number]>) => ({
    nameKey: 'mix',
    name: 'Mix',
    description: null,
    syncRefs: ['cloud:a'],
    version: 100,
    deleted: false,
    ...over,
  });

  it('newer updated_at wins per playlist name (case-insensitive key)', () => {
    const local = [pl({ version: 100, syncRefs: ['cloud:local'] })];
    const remote = [pl({ name: 'mix', version: 200, syncRefs: ['cloud:remote'] })];
    const { merged } = mergePlaylists(local, remote, NOW);
    expect(merged).toHaveLength(1);
    expect(merged[0].syncRefs).toEqual(['cloud:remote']);
  });

  it('a newer tombstone deletes the playlist everywhere', () => {
    const local = [pl({ version: NOW - 300 })];
    const remote = [pl({ version: NOW - 100, deleted: true, syncRefs: [] })];
    const { merged } = mergePlaylists(local, remote, NOW);
    expect(merged[0].deleted).toBe(true);
    expect(merged[0].version).toBe(NOW - 100);
  });

  it('history is an append-only union deduped by ref+playedAt', () => {
    const local = [
      { syncRef: 'cloud:a', playedAt: 10 },
      { syncRef: 'cloud:a', playedAt: 20 },
    ];
    const remote = [
      { syncRef: 'cloud:a', playedAt: 20 },
      { syncRef: 'local:fp', playedAt: 30 },
    ];
    const { toPush, toPull } = mergeHistory(local, remote);
    expect(toPush).toEqual([{ syncRef: 'cloud:a', playedAt: 10 }]);
    expect(toPull).toEqual([{ syncRef: 'local:fp', playedAt: 30 }]);
  });
});

// ---------------------------------------------------------------------
// Instrumented fake Supabase client over a mutable row store
// ---------------------------------------------------------------------

type Row = Record<string, unknown>;

interface RecordedCall {
  table: string;
  op: string;
  payload?: unknown;
}

function makeFakeCloud(store: Record<string, Row[]>, opts: { fail?: boolean } = {}) {
  const calls: RecordedCall[] = [];
  let seq = 0;
  const storageFrom = {
    upload: vi.fn(async () => ({ error: null })),
    remove: vi.fn(async () => ({ error: null })),
    createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null })),
  };

  function builder(table: string) {
    const state: { op: string; payload?: unknown; filters: { col: string; val: unknown }[] } = {
      op: 'select',
      filters: [],
    };
    const b: Record<string, unknown> = {};
    const chain = () => b;
    b.select = () => chain();
    b.eq = (col: string, val: unknown) => {
      state.filters.push({ col, val });
      return chain();
    };
    b.in = () => chain();
    b.order = () => chain();
    b.limit = () => chain();
    b.insert = (payload: unknown) => {
      state.op = 'insert';
      state.payload = payload;
      return chain();
    };
    b.upsert = (payload: unknown) => {
      state.op = 'upsert';
      state.payload = payload;
      return chain();
    };
    b.update = (payload: unknown) => {
      state.op = 'update';
      state.payload = payload;
      return chain();
    };
    b.delete = () => {
      state.op = 'delete';
      return chain();
    };
    const matches = (row: Row) => state.filters.every((f) => String(row[f.col] ?? '') === String(f.val ?? ''));
    b.then = (onFulfilled?: (v: { data: unknown; error: unknown }) => unknown, onRejected?: (e: unknown) => unknown) => {
      calls.push({ table, op: state.op, payload: state.payload });
      if (opts.fail) return Promise.reject(new Error('network down')).then(onFulfilled, onRejected);
      const rows = (store[table] ??= []);
      let data: unknown = null;
      if (state.op === 'select') {
        data = rows.filter(matches).map((r) => ({ ...r }));
      } else if (state.op === 'insert') {
        const items = (Array.isArray(state.payload) ? state.payload : [state.payload]) as Row[];
        for (const item of items) rows.push({ id: `${table}-${++seq}`, ...item });
      } else if (state.op === 'upsert') {
        const item = state.payload as Row;
        const idx = rows.findIndex((r) => r.user_id === item.user_id && r.track_ref === item.track_ref);
        if (idx >= 0) rows[idx] = { ...rows[idx], ...item };
        else rows.push({ id: `${table}-${++seq}`, ...item });
      } else if (state.op === 'update') {
        for (const row of rows.filter(matches)) Object.assign(row, state.payload as Row);
      } else if (state.op === 'delete') {
        store[table] = rows.filter((r) => !matches(r));
      }
      return Promise.resolve({ data, error: null }).then(onFulfilled, onRejected);
    };
    return b;
  }

  const client: CloudClient = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (table: string) => builder(table) as any,
    rpc: vi.fn(async () => ({ data: null, error: null })),
    storage: { from: () => storageFrom },
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
    getAccessToken: async () => 'test-token',
    getUserId: async () => ME,
    storageBaseUrl: 'https://example.supabase.co',
    anonKey: 'test-anon-key',
  };
  return { client, calls, storageFrom };
}

function containsBinary(value: unknown, seen = new Set<object>()): boolean {
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
  if (Array.isArray(value)) return value.some((v) => containsBinary(v, seen));
  if (value && typeof value === 'object') {
    if (seen.has(value)) return false;
    seen.add(value);
    return Object.values(value).some((v) => containsBinary(v, seen));
  }
  return false;
}

async function seedTrack(id: string, fingerprint: string, favorite = false): Promise<void> {
  const track: Track = {
    id,
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    albumArtist: 'Artist',
    duration: 100,
    mimeType: 'audio/mpeg',
    fileName: 'song.mp3',
    fileSize: 2048,
    fingerprint,
    artwork: new NodeBlob(['cover-bytes'], { type: 'image/jpeg' }) as unknown as Blob,
    favorite,
    playCount: 0,
    addedAt: BASE,
    updatedAt: BASE,
  };
  await db.tracks.put(track);
  await db.files.put({ id, blob: new NodeBlob(['audio-bytes'], { type: 'audio/mpeg' }) as unknown as Blob });
}

beforeEach(async () => {
  localStorage.clear();
  await resetDatabase();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

// ---------------------------------------------------------------------
// Integration: push, pull, LWW, invariant
// ---------------------------------------------------------------------

describe('sync cycle (Dexie + fake cloud)', () => {
  it('first cycle pushes local likes/playlist/history and clears the queue', async () => {
    await seedTrack('local:t1', 'fp1', true); // legacy like (no journal yet)
    await setFavoriteRef('cloud:cu1', true);
    const playlist = await createPlaylist('Mix', ['local:t1', 'cloud:cu1']);
    await recordPlay('local:t1');
    expect(await db.syncQueue.count()).toBeGreaterThan(0);

    const store: Record<string, Row[]> = {};
    const fake = makeFakeCloud(store);
    const result = await runSyncCycle(fake.client, ME);

    expect(result).toEqual({ likes: 2, playlists: 1 });
    const favs = (store.user_favorites ?? []).map((r) => r.track_ref).sort();
    expect(favs).toEqual(['cloud:cu1', 'local:fp1']);
    expect((store.user_favorites ?? []).every((r) => r.deleted_at === null)).toBe(true);
    expect(store.user_playlists).toHaveLength(1);
    expect(store.user_playlists[0]).toMatchObject({ name: 'Mix', track_refs: ['local:fp1', 'cloud:cu1'] });
    expect(store.listening_history).toHaveLength(1);
    expect(store.listening_history[0]).toMatchObject({ track_ref: 'local:fp1' });
    expect(await db.syncQueue.count()).toBe(0);
    const plays = await db.plays.toArray();
    expect(plays[0].synced).toBe(true);
    expect(playlist.id).toBeTruthy();
  });

  it('INVARIANT: local blobs never leave the device (no storage uploads, no binary payloads)', async () => {
    await seedTrack('local:t1', 'fp1', true);
    await setFavoriteRef('cloud:cu1', true);
    await createPlaylist('Mix', ['local:t1']);
    await recordPlay('local:t1');
    const fileBefore = await db.files.get('local:t1');
    expect(fileBefore).toBeTruthy(); // the seeded audio row exists on-device

    const store: Record<string, Row[]> = {};
    const fake = makeFakeCloud(store);
    await runSyncCycle(fake.client, ME);

    expect(fake.storageFrom.upload).not.toHaveBeenCalled();
    expect(fake.storageFrom.remove).not.toHaveBeenCalled();
    for (const call of fake.calls) {
      expect(containsBinary(call.payload), `${call.op} on ${call.table} carried binary data`).toBe(false);
    }
    // Every track_ref that crossed the wire is a sync ref.
    for (const call of fake.calls) {
      const payload = call.payload as Row | Row[] | undefined;
      const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
      for (const item of items) {
        if (typeof item.track_ref === 'string') {
          expect(item.track_ref).toMatch(/^(cloud:|local:)/);
          expect(item.track_ref).not.toContain('t1'); // never a local dexie id
        }
        if (Array.isArray(item.track_refs)) {
          for (const ref of item.track_refs as string[]) expect(ref).toMatch(/^(cloud:|local:fp)/);
        }
      }
    }
    // The blob is still exactly where it was: on this device.
    const fileAfter = await db.files.get('local:t1');
    expect(fileAfter?.id).toBe('local:t1');
    expect(fileAfter?.blob).toBeTruthy();
  });

  it('pull applies remote likes/playlist/history locally (unresolvable refs skipped, not destructive)', async () => {
    await seedTrack('local:t1', 'fp1', false);
    const store: Record<string, Row[]> = {
      user_favorites: [
        { user_id: ME, track_ref: 'local:fp1', created_at: iso(BASE + 1000), deleted_at: null },
        { user_id: ME, track_ref: 'cloud:cu9', created_at: iso(BASE + 1000), deleted_at: null },
        { user_id: ME, track_ref: 'local:fp-ghost', created_at: iso(BASE + 1000), deleted_at: null },
      ],
      user_playlists: [
        {
          id: 'rp1',
          user_id: ME,
          name: 'Remote Mix',
          description: 'from another device',
          track_refs: ['cloud:cu9', 'local:fp1'],
          updated_at: iso(BASE + 2000),
          deleted_at: null,
        },
      ],
      listening_history: [{ user_id: ME, track_ref: 'local:fp1', played_at: iso(BASE + 5000), seconds: null }],
    };
    const fake = makeFakeCloud(store);
    const result = await runSyncCycle(fake.client, ME);

    expect(result.likes).toBe(3); // merged view incl. the unresolvable ghost like
    expect((await db.tracks.get('local:t1'))?.favorite).toBe(true);
    expect(await db.favorites.get('cloud:cu9')).toBeTruthy();
    expect(await db.favorites.count()).toBe(1); // ghost fp did not materialize
    const playlists = await db.playlists.toArray();
    expect(playlists).toHaveLength(1);
    expect(playlists[0]).toMatchObject({ name: 'Remote Mix', trackIds: ['cloud:cu9', 'local:t1'] });
    const plays = await db.plays.toArray();
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({ trackId: 'local:t1', playedAt: BASE + 5000, synced: true });
  });

  it('newer local tombstone overwrites an older remote like', async () => {
    await seedTrack('local:t1', 'fp1', true);
    await toggleFavorite('local:t1'); // unlike now (real now >> BASE fixtures)
    const store: Record<string, Row[]> = {
      user_favorites: [{ user_id: ME, track_ref: 'local:fp1', created_at: iso(BASE + 1000), deleted_at: null }],
    };
    const fake = makeFakeCloud(store);
    await runSyncCycle(fake.client, ME);
    expect(store.user_favorites[0].deleted_at).toBeTruthy();
    expect((await db.tracks.get('local:t1'))?.favorite).toBe(false);
  });

  it('newer remote tombstone overwrites an older local like', async () => {
    await seedTrack('local:t1', 'fp1', true);
    await db.favoriteSync.put({ ref: 'local:t1', likedAt: BASE, deletedAt: null });
    const store: Record<string, Row[]> = {
      user_favorites: [
        { user_id: ME, track_ref: 'local:fp1', created_at: iso(BASE + 100), deleted_at: iso(BASE + 5000) },
      ],
    };
    const fake = makeFakeCloud(store);
    await runSyncCycle(fake.client, ME);
    expect((await db.tracks.get('local:t1'))?.favorite).toBe(false);
    const journal = await db.favoriteSync.get('local:t1');
    expect(journal?.deletedAt).toBe(BASE + 5000);
  });

  it('playlists merge by name with newer updated_at winning (both ways)', async () => {
    await seedTrack('local:t1', 'fp1', false);
    const local = await createPlaylist('Mix', ['cloud:a']);
    await db.playlists.update(local.id, { updatedAt: BASE + 100 });
    await db.playlistSync.put({ nameKey: 'mix', name: 'Mix', updatedAt: BASE + 100, deletedAt: null });
    const store: Record<string, Row[]> = {
      user_playlists: [
        {
          id: 'rp1',
          user_id: ME,
          name: 'mix', // same nameKey, different case
          description: null,
          track_refs: ['cloud:remote'],
          updated_at: iso(BASE + 200),
          deleted_at: null,
        },
      ],
    };
    const fake = makeFakeCloud(store);
    await runSyncCycle(fake.client, ME);
    const afterPull = await db.playlists.get(local.id);
    expect(afterPull?.trackIds).toEqual(['cloud:remote']);

    await updatePlaylist(local.id, { trackIds: ['cloud:c'] }); // bumps updated_at to now
    await runSyncCycle(fake.client, ME);
    expect(store.user_playlists).toHaveLength(1);
    expect(store.user_playlists[0].track_refs).toEqual(['cloud:c']);
  });

  it('offline failure retains the dirty queue; next cycle flushes it', async () => {
    await seedTrack('local:t1', 'fp1', false);
    await toggleFavorite('local:t1'); // like while "offline" (no cycle runs)
    expect(await db.syncQueue.count()).toBe(1);

    const store: Record<string, Row[]> = {};
    const failing = makeFakeCloud(store, { fail: true });
    await expect(runSyncCycle(failing.client, ME)).rejects.toThrow();
    expect(await db.syncQueue.count()).toBe(1); // retained for retry
    expect(store.user_favorites ?? []).toHaveLength(0);

    const fake = makeFakeCloud(store);
    await runSyncCycle(fake.client, ME);
    expect(await db.syncQueue.count()).toBe(0);
    expect(store.user_favorites).toHaveLength(1);
    expect(store.user_favorites[0]).toMatchObject({ track_ref: 'local:fp1', deleted_at: null });
  });

  it('logged-out mutations journal locally with zero "cloud" writes (sign-in resumes later)', async () => {
    await seedTrack('local:t1', 'fp1', false);
    await toggleFavorite('local:t1');
    await setFavoriteRef('cloud:cu1', true);
    // Journal + queue exist locally; nothing was pushed anywhere.
    expect(await db.syncQueue.count()).toBeGreaterThan(0);
    expect(await db.favoriteSync.get('local:t1')).toBeTruthy();
    expect((await db.tracks.get('local:t1'))?.favorite).toBe(true);
    expect(await db.favorites.get('cloud:cu1')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------
// Provider: first-login toast, debounce, signed-out inertness
// ---------------------------------------------------------------------

function fakeAuthClient(session: AuthSession | null) {
  return {
    auth: {
      getSession: vi.fn(async () => ({ data: { session } })),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: () => undefined } },
      })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
}

function renderSyncTree(session: AuthSession | null, fake: ReturnType<typeof makeFakeCloud>) {
  return render(
    <MemoryRouter>
      <UIProvider>
        <AuthProvider clientOverride={fakeAuthClient(session)} cloudClientOverride={fake.client}>
          <CloudProvider clientOverride={fake.client}>
            <SyncProvider>
              <p>app</p>
            </SyncProvider>
          </CloudProvider>
        </AuthProvider>
      </UIProvider>
    </MemoryRouter>,
  );
}

describe('SyncProvider', () => {
  it('first sign-in merges and toasts "Synced X likes, Y playlists"', async () => {
    await seedTrack('local:t1', 'fp1', true);
    await setFavoriteRef('cloud:cu1', true);
    const store: Record<string, Row[]> = {};
    const fake = makeFakeCloud(store);
    renderSyncTree({ user: { id: ME, email: 'alice@example.test' } }, fake);
    expect(await screen.findByText('Synced 2 likes, 0 playlists')).toBeTruthy();
    await waitFor(() => expect(store.user_favorites).toHaveLength(2));
    await waitFor(async () => expect(await db.syncQueue.count()).toBe(0));
  });

  it('signed out: provider is inert — no sync-table calls, queue and local data preserved', async () => {
    await seedTrack('local:t1', 'fp1', false);
    await toggleFavorite('local:t1'); // dirty queue seeded while signed out
    const store: Record<string, Row[]> = {};
    const fake = makeFakeCloud(store);
    renderSyncTree(null, fake);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    const syncCalls = fake.calls.filter((c) =>
      ['user_favorites', 'user_playlists', 'listening_history'].includes(c.table),
    );
    expect(syncCalls).toHaveLength(0);
    expect(await db.syncQueue.count()).toBe(1);
    expect((await db.tracks.get('local:t1'))?.favorite).toBe(true);
  });

  it('debounced push: a local mutation syncs ~2s later without manual action', async () => {
    await seedTrack('local:t1', 'fp1', false);
    const store: Record<string, Row[]> = {};
    const fake = makeFakeCloud(store);
    renderSyncTree({ user: { id: ME, email: 'alice@example.test' } }, fake);
    // First-login cycle settles (toast), then mutate.
    expect(await screen.findByText('Synced 0 likes, 0 playlists')).toBeTruthy();
    await act(async () => {
      await toggleFavorite('local:t1');
    });
    await waitFor(
      () => {
        expect(store.user_favorites).toHaveLength(1);
        expect(store.user_favorites[0]).toMatchObject({ track_ref: 'local:fp1', deleted_at: null });
      },
      { timeout: 6000 },
    );
  }, 15000);
});
