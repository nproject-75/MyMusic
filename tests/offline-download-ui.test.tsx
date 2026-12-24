// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalOverlays } from '../src/components/GlobalOverlays';
import { db, resetDatabase } from '../src/lib/db';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import SongsPage from '../src/pages/SongsPage';
import { CloudContext, type CloudContextValue } from '../src/state/CloudProvider';
import { LibraryProvider } from '../src/state/LibraryProvider';
import { PlayerProvider } from '../src/state/PlayerProvider';
import { SettingsProvider } from '../src/state/SettingsProvider';
import { UIProvider } from '../src/state/UIProvider';

const BASE = 'https://proj.supabase.co';
const UUID = '33333333-3333-4333-8333-333333333333';
const REF = `cloud:${UUID}`;
const KEY = `${BASE}/storage/v1/object/public/music/${UUID}.mp3`;

const cloudRow: PublicCloudTrackRow = {
  id: UUID,
  title: 'Offline Song',
  artist: 'Cloud Artist',
  album: 'Cloud Album',
  year: 2024,
  genre: 'Pop',
  duration: 200,
  fingerprint: 'cloud-fp-offline',
  file_size: 2048,
  storage_path: `${UUID}.mp3`,
  artwork_path: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

function fakeCloudValue(overrides: Partial<CloudContextValue> = {}): CloudContextValue {
  return {
    ready: true,
    isCloudEnabled: true,
    session: null,
    isOwner: false,
    client: { storageBaseUrl: BASE } as CloudClient,
    publicRows: [cloudRow],
    publicStatus: 'ready',
    publicError: null,
    ownRows: [],
    sharedRows: [],
    tracksById: new Map(),
    favoriteIds: new Set(),
    refresh: vi.fn(async () => undefined),
    resolvePlaybackUrl: vi.fn(async () => ({ url: `${BASE}/stream.mp3`, expiresAt: Date.now() + 60_000 })),
    invalidatePlayback: vi.fn(),
    logCloudPlay: vi.fn(),
    toggleFavorite: vi.fn(async () => undefined),
    deletePublicTrack: vi.fn(async () => ({ removedPaths: [], failedPaths: [] })),
    ...overrides,
  };
}

function renderSongs() {
  return render(
    <UIProvider>
      <SettingsProvider>
        <CloudContext.Provider value={fakeCloudValue()}>
          <LibraryProvider>
            <PlayerProvider>
              <MemoryRouter>
                <SongsPage />
                <GlobalOverlays />
              </MemoryRouter>
            </PlayerProvider>
          </LibraryProvider>
        </CloudContext.Provider>
      </SettingsProvider>
    </UIProvider>,
  );
}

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

function stubDownloadFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === KEY) {
        return new Response(new NodeBlob(['audio-bytes']), { headers: { 'content-length': '11' } });
      }
      return new Response('not found', { status: 404 });
    }),
  );
}

beforeEach(async () => {
  await resetDatabase();
  const fakeCache = new FakeCache();
  vi.stubGlobal('caches', {
    open: async () => fakeCache,
    keys: async () => ['mymusic-audio-v1'],
    delete: async () => true,
    has: async () => true,
    match: async () => undefined,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('offline downloads UI', () => {
  it('downloads from the track menu, shows progress, then badges “Offline ready”', async () => {
    stubDownloadFetch();
    renderSongs();
    await screen.findByText('Offline Song', undefined, { timeout: 10000 });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /more options for offline song/i }));
    await user.click(await screen.findByRole('menuitem', { name: /make available offline/i }));

    await waitFor(() => expect(screen.getByText('Offline ready')).toBeTruthy(), { timeout: 10000 });
    expect(await db.offlineTracks.get(REF)).toBeTruthy();
  }, 30000);

  it('dims uncached cloud tracks with “Offline — not available” when offline', async () => {
    renderSongs();
    await screen.findByText('Offline Song', undefined, { timeout: 10000 });
    expect(screen.queryByText('Offline — not available')).toBeNull();

    fireEvent(window, new Event('offline'));
    expect(await screen.findByText('Offline — not available')).toBeTruthy();
  }, 30000);
});
