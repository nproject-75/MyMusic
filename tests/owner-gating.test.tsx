// @vitest-environment jsdom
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
import { UIProvider, useUI } from '../src/state/UIProvider';

const BASE = 'https://proj.supabase.co';
const UUID = '33333333-3333-4333-8333-333333333333';

const cloudRow: PublicCloudTrackRow = {
  id: UUID,
  title: 'Gated Song',
  artist: 'Cloud Artist',
  album: 'Cloud Album',
  year: 2024,
  genre: 'Pop',
  duration: 200,
  fingerprint: 'cloud-fp-gating',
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
    refresh: vi.fn(async () => true),
    resolvePlaybackUrl: vi.fn(async () => ({ url: `${BASE}/stream.mp3`, expiresAt: Date.now() + 60_000 })),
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

function renderApp(cloudValue: CloudContextValue) {
  return render(
    <UIProvider>
      <SettingsProvider>
        <CloudContext.Provider value={cloudValue}>
          <LibraryProvider>
            <PlayerProvider>
              <MemoryRouter>
                <SongsPage />
                <OpenUploadButton />
                <GlobalOverlays />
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
  vi.unstubAllGlobals();
});

describe('owner-only cloud actions', () => {
  it('hides cloud destination, delete button and menu item from non-owners', async () => {
    const user = userEvent.setup();
    renderApp(fakeCloudValue({ isOwner: false }));
    await screen.findByText('Gated Song', undefined, { timeout: 10000 });

    expect(screen.queryByRole('button', { name: /delete cloud song/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /more options for gated song/i }));
    expect(await screen.findByRole('menuitem', { name: /make available offline/i })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /delete from cloud/i })).toBeNull();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: /open upload/i }));
    expect(await screen.findByRole('button', { name: /choose files/i })).toBeTruthy();
    expect(screen.queryByText(/cloud \(shared with friends\)/i)).toBeNull();
    expect(screen.queryByRole('group', { name: /upload destination/i })).toBeNull();
  }, 30000);

  it('shows owner controls to the owner', async () => {
    const user = userEvent.setup();
    renderApp(fakeCloudValue({ isOwner: true }));
    await screen.findByText('Gated Song', undefined, { timeout: 10000 });

    expect(screen.getByRole('button', { name: /delete cloud song gated song/i })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /more options for gated song/i }));
    expect(await screen.findByRole('menuitem', { name: /delete from cloud/i })).toBeTruthy();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: /open upload/i }));
    expect(await screen.findByRole('group', { name: /upload destination/i })).toBeTruthy();
    expect(screen.getByText(/cloud \(shared with friends\)/i)).toBeTruthy();
  }, 30000);

  it('survives a server-side rejection of an owner delete (readable toast, song stays)', async () => {
    const user = userEvent.setup();
    const deletePublicTrack = vi.fn(async () => {
      // Shaped like a PostgREST RLS rejection.
      throw new Error('new row violates row-level security policy for table "cloud_tracks"');
    });
    renderApp(fakeCloudValue({ isOwner: true, deletePublicTrack }));
    await screen.findByText('Gated Song', undefined, { timeout: 10000 });

    await user.click(screen.getByRole('button', { name: /delete cloud song gated song/i }));
    const confirmButton = await screen.findByRole('button', { name: /delete from cloud/i });
    await user.click(confirmButton);

    expect(await screen.findByText('Cloud song could not be deleted')).toBeTruthy();
    expect(deletePublicTrack).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Gated Song')).toBeTruthy();
  }, 30000);
});

describe('upload pre-flight validation', () => {
  it('rejects non-audio and oversize cloud files before uploading anything', async () => {
    const user = userEvent.setup();
    renderApp(fakeCloudValue({ isOwner: true }));
    await screen.findByText('Gated Song', undefined, { timeout: 10000 });

    await user.click(screen.getByRole('button', { name: /open upload/i }));
    await user.click(await screen.findByRole('button', { name: /cloud \(shared with friends\)/i }));

    const oversize = new File(['x'], 'huge.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(oversize, 'size', { value: 51 * 1024 * 1024 });
    const notAudio = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input as HTMLInputElement, { target: { files: [notAudio, oversize] } });

    expect(await screen.findByText(/2 files not accepted/i)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/not a supported audio file/i)).toBeTruthy());
    // Nothing was queued: the dropzone is still the idle state.
    expect(screen.getByRole('button', { name: /choose files/i })).toBeTruthy();
  }, 30000);
});
