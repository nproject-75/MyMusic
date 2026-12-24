// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { resetDatabase } from '../src/lib/db';
import { db } from '../src/lib/db';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import { CloudContext, type CloudContextValue } from '../src/state/CloudProvider';
import { LibraryProvider } from '../src/state/LibraryProvider';
import { PlayerProvider } from '../src/state/PlayerProvider';
import { SettingsProvider } from '../src/state/SettingsProvider';
import { UIProvider } from '../src/state/UIProvider';
import SongsPage from '../src/pages/SongsPage';
import { makeTrack } from './helpers';

const CLOUD_UUID = '22222222-2222-4222-8222-222222222222';

const cloudRow: PublicCloudTrackRow = {
  id: CLOUD_UUID,
  title: 'Cloud Tune',
  artist: 'Nova Sky',
  album: 'Northern Lights',
  year: 2024,
  genre: 'Ambient',
  duration: 213,
  fingerprint: 'fp-cloud-only',
  file_size: 5_000_000,
  storage_path: `${CLOUD_UUID}.mp3`,
  artwork_path: null,
  created_at: '2026-12-23T00:00:00.000Z',
};

const fakeClient = {} as CloudClient;

function fakeCloudValue(overrides: Partial<CloudContextValue> = {}): CloudContextValue {
  return {
    ready: true,
    isCloudEnabled: true,
    session: null,
    isOwner: false,
    client: fakeClient,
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

function renderSongs(cloudValue: CloudContextValue) {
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

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  cleanup();
});

describe('unified library (Phase 4)', () => {
  it('filters the merged list with All / Cloud / On this device chips', async () => {
    const user = userEvent.setup();
    await db.tracks.add(makeTrack({ id: 'local:t1', title: 'Local Gem', fingerprint: 'fp-local', addedAt: 10 }));
    renderSongs(fakeCloudValue({ publicRows: [cloudRow] }));

    expect(await screen.findByText('Local Gem')).toBeTruthy();
    expect(await screen.findByText('Cloud Tune')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^cloud$/i }));
    await waitFor(() => expect(screen.queryByText('Local Gem')).toBeNull());
    expect(screen.getByText('Cloud Tune')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^on this device$/i }));
    await waitFor(() => expect(screen.queryByText('Cloud Tune')).toBeNull());
    expect(screen.getByText('Local Gem')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^all$/i }));
    expect(await screen.findByText('Cloud Tune')).toBeTruthy();
    expect(screen.getByText('Local Gem')).toBeTruthy();
  });

  it('shows ONE entry with a “Cloud · Available offline” badge for a fingerprint match', async () => {
    const user = userEvent.setup();
    await db.tracks.add(
      makeTrack({ id: 'local:t1', title: 'Aurora', fingerprint: 'fp-cloud-only', album: 'Northern Lights', artist: 'Nova Sky' }),
    );
    renderSongs(fakeCloudValue({ publicRows: [cloudRow] }));

    // cloudRow title is "Cloud Tune"; the local entry (title Aurora) wins the row.
    expect((await screen.findAllByText('Aurora')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Cloud Tune')).toBeNull();
    expect(await screen.findByText('Cloud · Available offline')).toBeTruthy();

    // The deduped entry still belongs to the Cloud filter.
    await user.click(screen.getByRole('button', { name: /^cloud$/i }));
    expect(screen.getByText('Aurora')).toBeTruthy();
  });

  it('shows a friendly offline banner (with retry) while local songs stay usable', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn(async () => undefined);
    await db.tracks.add(makeTrack({ id: 'local:t1', title: 'Local Gem', fingerprint: 'fp-local' }));
    renderSongs(fakeCloudValue({ publicStatus: 'error', refresh }));

    expect(await screen.findByText(/cloud library couldn’t be loaded/i)).toBeTruthy();
    expect(await screen.findByText('Local Gem')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(refresh).toHaveBeenCalled();
  });

  it('shows skeleton loaders while the cloud catalogue is loading', async () => {
    renderSongs(fakeCloudValue({ publicStatus: 'loading', publicRows: [] }));
    expect(await screen.findByText('Loading your library…')).toBeTruthy();
    expect(screen.queryByText('No songs yet')).toBeNull();
  });
});
