// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { GlobalOverlays } from '../src/components/GlobalOverlays';
import { UploadDialog } from '../src/components/library/UploadDialog';
import { db, resetDatabase } from '../src/lib/db';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import { AuthProvider } from '../src/state/AuthProvider';
import { CloudContext, type CloudContextValue } from '../src/state/CloudProvider';
import { LibraryProvider } from '../src/state/LibraryProvider';
import { PlayerProvider, usePlayer } from '../src/state/PlayerProvider';
import { SettingsProvider } from '../src/state/SettingsProvider';
import { UIProvider, useUI } from '../src/state/UIProvider';
import SettingsPage from '../src/pages/SettingsPage';
import SongsPage from '../src/pages/SongsPage';
import { makeTrack } from './helpers';

const CLOUD_UUID = '22222222-2222-4222-8222-222222222222';
const CLOUD_REF = `cloud:${CLOUD_UUID}`;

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

const secondCloudRow: PublicCloudTrackRow = {
  ...cloudRow,
  id: '33333333-3333-4333-8333-333333333333',
  title: 'Second Cloud Song',
  file_size: 1_000_000,
  storage_path: '33333333-3333-4333-8333-333333333333.mp3',
};

function fakeCloudValue(overrides: Partial<CloudContextValue> = {}): CloudContextValue {
  return {
    ready: true,
    isCloudEnabled: true,
    session: null,
    isOwner: false,
    client: {} as CloudClient,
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

function QueueProbe() {
  const player = usePlayer();
  return <div data-testid="queue-length">{player.queue.length}</div>;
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
                <QueueProbe />
                <GlobalOverlays />
              </MemoryRouter>
            </PlayerProvider>
          </LibraryProvider>
        </CloudContext.Provider>
      </SettingsProvider>
    </UIProvider>,
  );
}

function OpenUploadButton() {
  const { openUpload } = useUI();
  return (
    <button type="button" onClick={() => openUpload()}>
      Open upload
    </button>
  );
}

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('friend-side import microcopy (Phase 6)', () => {
  it('tells visitors their imports stay on their device', async () => {
    const user = userEvent.setup();
    render(
      <UIProvider>
        <OpenUploadButton />
        <UploadDialog />
      </UIProvider>,
    );
    await user.click(screen.getByRole('button', { name: /open upload/i }));
    expect(
      await screen.findByText("Saved on this device only. Your friends can't see your local songs."),
    ).toBeTruthy();
  });
});

describe('cloud tracks in a friend library (per-device IndexedDB)', () => {
  it('likes a cloud song into the device-local favorites table', async () => {
    const user = userEvent.setup();
    renderSongs(fakeCloudValue({ publicRows: [cloudRow] }));

    await user.click(await screen.findByRole('button', { name: /more options for cloud tune/i }));
    await user.click(await screen.findByRole('menuitem', { name: /add to liked songs/i }));

    await waitFor(async () => expect(await db.favorites.get(CLOUD_REF)).toBeTruthy());

    // Reopening the menu now offers to unlike.
    await user.click(screen.getByRole('button', { name: /more options for cloud tune/i }));
    expect(await screen.findByRole('menuitem', { name: /remove from liked songs/i })).toBeTruthy();
  });

  it('adds a cloud song to the playback queue', async () => {
    const user = userEvent.setup();
    renderSongs(fakeCloudValue({ publicRows: [cloudRow] }));

    expect((await screen.findByTestId('queue-length')).textContent).toBe('0');
    await user.click(await screen.findByRole('button', { name: /more options for cloud tune/i }));
    await user.click(await screen.findByRole('menuitem', { name: /add to queue/i }));

    await waitFor(() => expect(screen.getByTestId('queue-length').textContent).toBe('1'));
  });

  it('adds a cloud song to a playlist by its cloud: ref', async () => {
    const user = userEvent.setup();
    await db.playlists.add({ id: 'pl_1', name: 'Road Mix', trackIds: [], createdAt: 1, updatedAt: 1 });
    renderSongs(fakeCloudValue({ publicRows: [cloudRow] }));

    await user.click(await screen.findByRole('button', { name: /more options for cloud tune/i }));
    await user.click(await screen.findByRole('menuitem', { name: /add to playlist/i }));

    const playlistButton = await screen.findByRole('button', { name: /road mix/i });
    await user.click(playlistButton);

    await waitFor(async () => {
      const playlist = await db.playlists.get('pl_1');
      expect(playlist?.trackIds).toContain(CLOUD_REF);
    });
  });
});

describe('Settings storage panel + share (Phase 6)', () => {
  function renderSettings(cloudValue: CloudContextValue) {
    return render(
      <UIProvider>
        <SettingsProvider>
          <AuthProvider>
            <CloudContext.Provider value={cloudValue}>
              <LibraryProvider>
                <MemoryRouter>
                  <SettingsPage />
                </MemoryRouter>
              </LibraryProvider>
            </CloudContext.Provider>
          </AuthProvider>
        </SettingsProvider>
      </UIProvider>,
    );
  }

  it('shows This device and Shared cloud sections with counts', async () => {
    await db.tracks.add(makeTrack({ id: 'local:t1', title: 'Mine', fileSize: 2048, fingerprint: 'fp-mine' }));
    renderSettings(fakeCloudValue({ publicRows: [cloudRow, secondCloudRow] }));

    expect(await screen.findByText('This device')).toBeTruthy();
    expect(await screen.findByText(/1 songs · 2 KB of audio/)).toBeTruthy();

    expect(await screen.findByText('Shared cloud')).toBeTruthy();
    expect(screen.getByText(/2 songs · .* in the shared cloud/)).toBeTruthy();
    expect(screen.getByText(/read-only: cloud songs stream/i)).toBeTruthy();
  });

  it('copies the share message with explanation, then toasts confirmation', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderSettings(fakeCloudValue({ publicRows: [cloudRow] }));

    await user.click(await screen.findByRole('button', { name: /share this app/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toContain('http://localhost:3000');
    expect(copied).toMatch(/stream the cloud songs/i);
    expect(copied).toMatch(/saved on your device only/i);
    expect(await screen.findByText('Link copied')).toBeTruthy();
  });
});
