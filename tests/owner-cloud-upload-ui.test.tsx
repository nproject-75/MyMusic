// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { UploadDialog } from '../src/components/library/UploadDialog';
import { resetDatabase } from '../src/lib/db';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import { CloudContext, type CloudContextValue } from '../src/state/CloudProvider';
import { LibraryProvider } from '../src/state/LibraryProvider';
import { SettingsProvider } from '../src/state/SettingsProvider';
import { PlayerProvider } from '../src/state/PlayerProvider';
import { UIProvider, useUI } from '../src/state/UIProvider';
import SongsPage from '../src/pages/SongsPage';
import { fixture } from './helpers';

const TRACK_ID = '22222222-2222-4222-8222-222222222222';

class FakeXHR {
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 200;
  responseText = '';
  url = '';
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  abort() {
    this.onabort?.();
  }
  send() {
    this.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
    this.onload?.();
  }
}

function makeFakeClient(existing: PublicCloudTrackRow[] = []) {
  const stored: PublicCloudTrackRow[] = [...existing];
  const removals: string[][] = [];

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
          const row = { ...inserted, created_at: '2026-12-23T00:00:00.000Z' } as unknown as PublicCloudTrackRow;
          stored.push(row);
          return { data: row, error: null };
        }
        return { data: null, error: { message: 'no rows' } };
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        let result: unknown;
        if (op === 'delete') {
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
    storage: {
      from: () => ({
        upload: async (path: string) => ({ data: { path }, error: null }),
        remove: async (paths: string[]) => {
          removals.push([...paths]);
          return { data: [], error: null };
        },
      }),
    },
    functions: { invoke: async () => ({ data: null, error: null }) },
    getAccessToken: async () => 'owner-token',
    getUserId: async () => 'owner-1',
    storageBaseUrl: 'https://example.supabase.co',
    anonKey: 'anon-test-key',
  } as unknown as CloudClient;

  return { client, stored, removals };
}

const publicRow: PublicCloudTrackRow = {
  id: TRACK_ID,
  title: 'Aurora',
  artist: 'Nova Sky',
  album: 'Northern Lights',
  year: 2024,
  genre: 'Ambient',
  duration: 213,
  fingerprint: 'fp-1',
  file_size: 5_000_000,
  storage_path: `${TRACK_ID}.mp3`,
  artwork_path: `${TRACK_ID}/art.jpg`,
  created_at: '2026-12-23T00:00:00.000Z',
};

function fakeCloudValue(overrides: Partial<CloudContextValue> = {}): CloudContextValue {
  return {
    ready: true,
    isCloudEnabled: true,
    session: null,
    isOwner: false,
    client: null,
    publicRows: [],
    publicStatus: 'ready',
    publicError: null,
    ownRows: [],
    sharedRows: [],
    tracksById: new Map(),
    favoriteIds: new Set(),
    refresh: vi.fn(async () => undefined),
    resolvePlaybackUrl: vi.fn(async () => ({ url: 'https://example.invalid/song.mp3', expiresAt: Date.now() + 60_000 })),
    invalidatePlayback: vi.fn(),
    logCloudPlay: vi.fn(),
    toggleFavorite: vi.fn(async () => undefined),
    deletePublicTrack: vi.fn(async () => ({ removedPaths: [], failedPaths: [] })),
    ...overrides,
  };
}

function OpenUploadButton() {
  const { openUpload } = useUI();
  return (
    <button type="button" onClick={() => openUpload()}>
      Open upload
    </button>
  );
}

function renderDialog(cloudValue: CloudContextValue) {
  return render(
    <UIProvider>
      <CloudContext.Provider value={cloudValue}>
        <OpenUploadButton />
        <UploadDialog />
      </CloudContext.Provider>
    </UIProvider>,
  );
}

beforeEach(async () => {
  await resetDatabase();
  vi.stubGlobal('XMLHttpRequest', FakeXHR);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UploadDialog cloud destination (Phase 3)', () => {
  it('shows the owner the cloud destination toggle and uploads to the cloud', async () => {
    // jsdom music-metadata parsing of the real fixture takes a few seconds.
    const user = userEvent.setup();
    const fake = makeFakeClient();
    const refresh = vi.fn(async () => undefined);
    const cloudValue = fakeCloudValue({ isOwner: true, client: fake.client, refresh });
    renderDialog(cloudValue);

    await user.click(screen.getByRole('button', { name: /open upload/i }));
    const cloudToggle = await screen.findByRole('button', { name: /cloud \(shared with friends\)/i });
    expect(screen.getByRole('button', { name: /this device/i })).toBeTruthy();
    await user.click(cloudToggle);
    expect(cloudToggle.getAttribute('aria-pressed')).toBe('true');

    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    await user.upload(input as HTMLInputElement, fixture('aurora.mp3'));

    // 'Added' appears both as the summary-stat label and the per-file badge.
    expect((await screen.findAllByText('Added', undefined, { timeout: 10000 })).length).toBeGreaterThan(0);
    await waitFor(() => expect(fake.stored).toHaveLength(1));
    expect(fake.stored[0].storage_path).toMatch(/^[0-9a-f-]+\.mp3$/);
    expect(fake.stored[0].title).toBe('Aurora');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  }, 20000);

  it('never shows the cloud toggle to non-owners', async () => {
    const user = userEvent.setup();
    renderDialog(fakeCloudValue({ isOwner: false, client: null }));

    await user.click(screen.getByRole('button', { name: /open upload/i }));
    expect(await screen.findByText('Drop audio files here')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /cloud \(shared with friends\)/i })).toBeNull();
    expect(screen.queryByText(/shared with friends/i)).toBeNull();
  });
});

function renderSongsPage(cloudValue: CloudContextValue) {
  // Phase 4: LibraryProvider sits inside the cloud context so it can merge
  // the public catalogue into the unified library.
  return render(
    <UIProvider>
      <SettingsProvider>
        <CloudContext.Provider value={cloudValue}>
          <LibraryProvider>
            <PlayerProvider>
              <MemoryRouter>
                <SongsPage />
              </MemoryRouter>
            </PlayerProvider>
          </LibraryProvider>
        </CloudContext.Provider>
      </SettingsProvider>
    </UIProvider>,
  );
}

describe('SongsPage cloud delete (Phase 3)', () => {
  it('lets the owner delete a cloud song after confirmation', async () => {
    const user = userEvent.setup();
    const deletePublicTrack = vi.fn(async () => ({
      removedPaths: [publicRow.storage_path, publicRow.artwork_path as string],
      failedPaths: [] as string[],
    }));
    renderSongsPage(fakeCloudValue({ isOwner: true, client: makeFakeClient().client, publicRows: [publicRow], deletePublicTrack }));

    // Unified library: the cloud song appears in the one song list with a Cloud source chip available.
    expect(await screen.findByText('Aurora')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^cloud$/i })).toBeTruthy();
    const deleteButton = await screen.findByRole('button', { name: /delete cloud song aurora/i });
    await user.click(deleteButton);

    expect(await screen.findByText('Delete cloud song?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /delete from cloud/i }));

    await waitFor(() => expect(deletePublicTrack).toHaveBeenCalledTimes(1));
    expect(deletePublicTrack.mock.calls[0][0].id).toBe(TRACK_ID);
    expect(await screen.findByText('Cloud song deleted')).toBeTruthy();
  });

  it('does nothing when the owner cancels the delete confirmation', async () => {
    const user = userEvent.setup();
    const deletePublicTrack = vi.fn(async () => ({ removedPaths: [], failedPaths: [] as string[] }));
    renderSongsPage(fakeCloudValue({ isOwner: true, publicRows: [publicRow], deletePublicTrack }));

    await user.click(await screen.findByRole('button', { name: /delete cloud song aurora/i }));
    expect(await screen.findByText('Delete cloud song?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(deletePublicTrack).not.toHaveBeenCalled();
  });

  it('never shows cloud delete to visitors', async () => {
    renderSongsPage(fakeCloudValue({ isOwner: false, publicRows: [publicRow] }));

    expect(await screen.findByText('Aurora')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^cloud$/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /delete cloud song/i })).toBeNull();
  });
});
