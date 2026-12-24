// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { resetDatabase } from '../src/lib/db';
import { makeTrack } from './helpers';
import { db } from '../src/lib/db';

function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  cleanup();
});

describe('application shell', () => {
  it('shows the empty-library onboarding', async () => {
    renderApp('/');
    expect(await screen.findByText('Your music, beautifully yours.')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /main navigation/i })).toBeTruthy();
  });

  it('opens and closes the import dialog', async () => {
    const user = userEvent.setup();
    renderApp('/');
    const importButtons = await screen.findAllByRole('button', { name: /import music/i });
    await user.click(importButtons[0]);
    expect(await screen.findByText('Drop audio files here')).toBeTruthy();
    expect(screen.getByText(/saved on this device only\. your friends can't see your local songs/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^close$/i }));
    await waitFor(() => expect(screen.queryByText('Drop audio files here')).toBeNull());
  });

  it('opens the search palette from the top bar', async () => {
    const user = userEvent.setup();
    renderApp('/songs');
    await user.click(await screen.findByRole('button', { name: /search library/i }));
    expect(await screen.findByRole('dialog', { name: /search library/i })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /search library/i })).toBeNull());
  });

  it('navigates between library pages from the sidebar', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByText('Your music, beautifully yours.');
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(await screen.findByText(/Persistent storage|Storage estimate/i)).toBeTruthy();
  });
});

describe('library rendering', () => {
  it('lists songs and shows album metadata', async () => {
    const track = makeTrack({ title: 'Aurora', artist: 'Nova Sky', album: 'Northern Lights' });
    await db.tracks.add(track);
    await db.files.add({ id: track.id, blob: new Blob(['x'], { type: 'audio/mpeg' }) });

    renderApp('/songs');
    expect(await screen.findByText('Aurora')).toBeTruthy();
    expect(screen.getAllByText('Nova Sky').length).toBeGreaterThan(0);
    expect(screen.getByText('Northern Lights')).toBeTruthy();

    const main = screen.getByRole('main');
    expect(within(main).getAllByText(/^1 song/).length).toBeGreaterThan(0);
  });

  it('shows a playlist and its songs', async () => {
    const track = makeTrack({ title: 'Paper Planes', artist: 'The Quiet Hours', album: 'Slow Mornings' });
    await db.tracks.add(track);
    const now = Date.now();
    await db.playlists.add({ id: 'pl-1', name: 'Focus', trackIds: [track.id], createdAt: now, updatedAt: now });

    renderApp('/playlists/pl-1');
    expect(await screen.findByRole('heading', { name: 'Focus' })).toBeTruthy();
    expect(await screen.findByText('Paper Planes')).toBeTruthy();
    expect(within(screen.getByRole('main')).getAllByText(/1 song/).length).toBeGreaterThan(0);
  });
});
