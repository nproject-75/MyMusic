import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_PUBLIC_FILE_BYTES,
  deletePublicCloudTrack,
  importPublicCloudFiles,
  uploadPublicCloudFile,
} from '../src/lib/cloud/publicUploadService';
import { fingerprintFile } from '../src/lib/fingerprint';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import { fixture } from './helpers';

const TRACK_ID = '22222222-2222-4222-8222-222222222222';
const ARTWORK_ID = '33333333-3333-4333-8333-333333333333';

class FakeXHR {
  static instances: FakeXHR[] = [];
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 200;
  responseText = '';
  headers: Record<string, string> = {};
  url = '';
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
    this.onabort?.();
  }
  send(_body: unknown) {
    this.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
    this.onload?.();
  }
}

interface FakeOptions {
  existing?: PublicCloudTrackRow[];
  failArtwork?: boolean;
  failInsert?: boolean;
}

function makeFakeClient(options: FakeOptions = {}) {
  const stored: PublicCloudTrackRow[] = [...(options.existing ?? [])];
  const uploads: { path: string; contentType?: string }[] = [];
  const removals: string[][] = [];
  const inserts: Record<string, unknown>[] = [];
  const order: string[] = [];

  const storage = {
    from: (_bucket: string) => ({
      upload: async (path: string, _blob: Blob, uploadOptions?: { contentType?: string }) => {
        uploads.push({ path, contentType: uploadOptions?.contentType });
        order.push(`upload:${path}`);
        if (options.failArtwork && path.includes('/')) {
          return { data: null, error: { message: 'artwork denied (403)' } };
        }
        return { data: { path }, error: null };
      },
      remove: async (paths: string[]) => {
        removals.push([...paths]);
        order.push(`remove:${paths.join(',')}`);
        return { data: [], error: null };
      },
    }),
  };

  function from(_table: string) {
    const filters: Record<string, unknown> = {};
    let inserted: Record<string, unknown> | null = null;
    let op = 'select';
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (key: string, value: unknown) => {
        filters[key] = value;
        return query;
      },
      order: () => query,
      limit: () => query,
      insert: (payload: Record<string, unknown>) => {
        op = 'insert';
        inserted = payload;
        return query;
      },
      delete: () => {
        op = 'delete';
        return query;
      },
      single: async () => {
        if (op === 'insert' && inserted) {
          inserts.push(inserted);
          order.push('insert');
          if (options.failInsert) {
            return { data: null, error: { message: 'new row violates row-level security policy (403)' } };
          }
          const row = { ...inserted, created_at: '2026-12-23T00:00:00.000Z' } as unknown as PublicCloudTrackRow;
          stored.push(row);
          return { data: row, error: null };
        }
        return { data: null, error: { message: 'no rows' } };
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        let result: unknown;
        if (op === 'delete') {
          order.push('delete-row');
          const index = stored.findIndex((row) => row.id === filters.id);
          if (index >= 0) stored.splice(index, 1);
          result = { data: null, error: null };
        } else {
          result = {
            data: stored.filter((row) =>
              Object.entries(filters).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value),
            ),
            error: null,
          };
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return query;
  }

  const client = {
    from,
    rpc: async () => ({ data: null, error: null }),
    storage,
    functions: { invoke: async () => ({ data: null, error: null }) },
    getAccessToken: async () => 'owner-token',
    getUserId: async () => 'owner-1',
    storageBaseUrl: 'https://example.supabase.co',
    anonKey: 'anon-test-key',
  } as unknown as CloudClient;

  return { client, stored, uploads, removals, inserts, order };
}

function existingRow(fingerprint: string): PublicCloudTrackRow {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    title: 'Already there',
    artist: 'Nova Sky',
    album: 'Northern Lights',
    year: 2024,
    genre: null,
    duration: 240,
    fingerprint,
    file_size: 1234,
    storage_path: '99999999-9999-4999-8999-999999999999.mp3',
    artwork_path: null,
    created_at: '2026-12-01T00:00:00.000Z',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeXHR.instances = [];
});

describe('uploadPublicCloudFile', () => {
  it('uploads audio at a UUID path, uploads artwork, then inserts the row', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const fake = makeFakeClient();
    const file = fixture('aurora.mp3');
    const ids = [TRACK_ID, ARTWORK_ID];
    const progress: number[] = [];

    const outcome = await uploadPublicCloudFile(fake.client, file, {
      makeId: () => ids.shift() ?? TRACK_ID,
      onProgress: (percent) => progress.push(percent),
    });

    expect(outcome.status).toBe('uploaded');
    if (outcome.status !== 'uploaded') return;
    expect(outcome.row.id).toBe(TRACK_ID);
    expect(outcome.row.storage_path).toBe(`${TRACK_ID}.mp3`);
    expect(outcome.row.artwork_path).toBe(`${TRACK_ID}/${ARTWORK_ID}.jpg`);
    expect(outcome.row.title).toBe('Aurora');
    expect(outcome.row.file_size).toBe(file.size);
    expect(outcome.row.duration).toBeGreaterThan(3);
    expect(outcome.row.fingerprint).toBeTruthy();

    expect(progress).toContain(50);
    expect(FakeXHR.instances).toHaveLength(1);
    expect(FakeXHR.instances[0].url).toContain(`/storage/v1/object/public/music/`.replace('/public', '') + `${TRACK_ID}.mp3`);
    expect(FakeXHR.instances[0].headers.Authorization).toBe('Bearer owner-token');
    expect(FakeXHR.instances[0].headers.apikey).toBe('anon-test-key');
    expect(JSON.stringify(FakeXHR.instances[0].headers)).not.toMatch(/service/i);

    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0].path).toBe(`${TRACK_ID}/${ARTWORK_ID}.jpg`);
    expect(fake.uploads[0].contentType).toMatch(/^image\//);
    expect(fake.inserts).toHaveLength(1);
    expect(fake.removals).toHaveLength(0);
  });

  it('reports a duplicate by fingerprint without uploading anything', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const file = fixture('aurora.mp3');
    const fingerprint = await fingerprintFile(file);
    const fake = makeFakeClient({ existing: [existingRow(fingerprint)] });

    const outcome = await uploadPublicCloudFile(fake.client, file);
    expect(outcome.status).toBe('duplicate');
    if (outcome.status === 'duplicate') expect(outcome.existing.title).toBe('Already there');
    expect(FakeXHR.instances).toHaveLength(0);
    expect(fake.uploads).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
  });

  it('rolls back the audio object when the artwork upload fails', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const fake = makeFakeClient({ failArtwork: true });
    const ids = [TRACK_ID, ARTWORK_ID];

    await expect(
      uploadPublicCloudFile(fake.client, fixture('aurora.mp3'), {
        makeId: () => ids.shift() ?? TRACK_ID,
      }),
    ).rejects.toThrow(/artwork/i);

    expect(fake.inserts).toHaveLength(0);
    expect(fake.removals.flat()).toContain(`${TRACK_ID}.mp3`);
  });

  it('rolls back audio + artwork when the row insert fails', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const fake = makeFakeClient({ failInsert: true });
    const ids = [TRACK_ID, ARTWORK_ID];

    await expect(
      uploadPublicCloudFile(fake.client, fixture('aurora.mp3'), {
        makeId: () => ids.shift() ?? TRACK_ID,
      }),
    ).rejects.toThrow(/denied.*owner/i);

    expect(fake.removals.flat()).toContain(`${TRACK_ID}.mp3`);
    expect(fake.removals.flat()).toContain(`${TRACK_ID}/${ARTWORK_ID}.jpg`);
  });

  it('rejects files over the 50 MiB cloud limit before uploading', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const fake = makeFakeClient();
    const file = fixture('aurora.mp3');
    Object.defineProperty(file, 'size', { value: MAX_PUBLIC_FILE_BYTES + 1 });

    await expect(uploadPublicCloudFile(fake.client, file)).rejects.toThrow(/50 MB.*limit/i);
    expect(FakeXHR.instances).toHaveLength(0);
  });
});

describe('importPublicCloudFiles (batch)', () => {
  it('keeps going past duplicates and failures, with Added/Skipped/Failed counts', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const fake = makeFakeClient();
    let counter = 0;
    const makeId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
    const progress: number[] = [];

    const summary = await importPublicCloudFiles(
      fake.client,
      [fixture('aurora.mp3'), fixture('aurora.mp3'), fixture('corrupted.mp3')],
      { makeId, onProgress: (done) => progress.push(done) },
    );

    expect(summary.imported).toBe(1);
    expect(summary.duplicates).toBe(1);
    expect(summary.failed).toBe(1);
    expect(progress).toEqual([1, 2, 3]);
    expect(summary.items[1].message).toContain('this batch');
    expect(fake.stored).toHaveLength(1);
    expect(fake.removals).toHaveLength(0);
  });
});

describe('deletePublicCloudTrack', () => {
  it('deletes the row first, then both storage objects', async () => {
    const row = existingRow('fp');
    row.storage_path = `${row.id}.mp3`;
    row.artwork_path = `${row.id}/${ARTWORK_ID}.jpg`;
    const fake = makeFakeClient({ existing: [row] });

    const result = await deletePublicCloudTrack(fake.client, row);

    expect(result.failedPaths).toEqual([]);
    expect(result.removedPaths).toEqual([row.storage_path, row.artwork_path]);
    expect(fake.stored).toHaveLength(0);
    expect(fake.order[0]).toBe('delete-row');
  });
});
