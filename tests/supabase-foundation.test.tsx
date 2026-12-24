// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { resetDatabase } from '../src/lib/db';
import { AuthProvider, type AuthSession } from '../src/state/AuthProvider';
import { CloudProvider, useCloud } from '../src/state/CloudProvider';

const OWNER_ID = 'owner-user-1';

function clearSupabaseConfig() {
  localStorage.clear();
  delete (window as Window & { __MYMUSIC_ENV__?: unknown }).__MYMUSIC_ENV__;
}

function stubCloudConfig(url = 'https://example.supabase.co') {
  vi.stubEnv('VITE_SUPABASE_URL', url);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key-for-unit-tests');
}

function stubNoCloudConfig() {
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
  vi.stubEnv('VITE_SUPABASE_OWNER_USER_ID', '');
}

function CloudProbe() {
  const cloud = useCloud();
  return (
    <div data-testid="cloud-state">
      {[
        cloud.ready ? 'ready' : 'loading',
        cloud.isCloudEnabled ? 'enabled' : 'disabled',
        cloud.session ? `session:${cloud.session.user.id}` : 'no-session',
        cloud.isOwner ? 'owner' : 'not-owner',
      ].join(':')}
    </div>
  );
}

const ownerSession: AuthSession = {
  user: { id: OWNER_ID, email: 'owner@example.test', app_metadata: { role: 'owner' } },
  access_token: 'test-access-token',
};

function fakeOwnerAuthClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: ownerSession } }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => undefined } },
      }),
      signUp: vi.fn(async () => ({ data: { session: ownerSession }, error: null })),
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
      updateUser: vi.fn(async () => ({ error: null })),
    },
  };
}

beforeEach(async () => {
  clearSupabaseConfig();
  await resetDatabase();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearSupabaseConfig();
});

describe('Supabase foundation client', () => {
  it('exports a null client and stays silent when env config is absent', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubNoCloudConfig();
    vi.resetModules();
    const mod = await import('../src/lib/supabase');

    expect(mod.supabase).toBeNull();
    expect(mod.getSupabaseClient()).toBeNull();
    expect(mod.isCloudEnabled).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('creates a client only when both URL and anon key are present', async () => {
    stubCloudConfig();
    vi.stubEnv('VITE_SUPABASE_OWNER_USER_ID', OWNER_ID);
    vi.resetModules();
    const mod = await import('../src/lib/supabase');

    expect(mod.supabase).not.toBeNull();
    expect(mod.getSupabaseClient()).toBe(mod.supabase);
    expect(mod.isCloudEnabled).toBe(true);
  });
});

describe('App rendering with and without cloud config', () => {
  it('renders the local app normally with no Supabase config', async () => {
    stubNoCloudConfig();
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Your music, beautifully yours.')).toBeTruthy();
  });

  it('renders the local app with Supabase config present', async () => {
    stubCloudConfig('http://127.0.0.1:9');
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Your music, beautifully yours.')).toBeTruthy();
    expect((await screen.findAllByText('Cloud V2 Mode')).length).toBeGreaterThan(0);
    // Visitor regression: signed out, full architecture-B experience
    // with NO login wall/blocking prompt — the only account affordance
    // is the subtle TopBar "Sign in" pill (optional accounts).
    const signIn = await screen.findByRole('link', { name: /sign in/i }, { timeout: 6000 });
    expect(signIn.getAttribute('title')).toBe(
      'Optional — sync your likes & playlists across devices',
    );
  }, 15000);

  it('exposes disabled cloud state when signed out without config', async () => {
    stubNoCloudConfig();
    render(
      <AuthProvider>
        <CloudProvider>
          <CloudProbe />
        </CloudProvider>
      </AuthProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('cloud-state').textContent).toBe(
        'ready:disabled:no-session:not-owner',
      ),
    );
  });

  it('exposes enabled cloud state after config resolves', async () => {
    // Loopback discard port: the anon public-catalogue fetch fails fast
    // (connection refused) instead of hanging on a fake remote host.
    stubCloudConfig('http://127.0.0.1:9');
    vi.stubEnv('VITE_SUPABASE_OWNER_USER_ID', OWNER_ID);
    render(
      <AuthProvider>
        <CloudProvider>
          <CloudProbe />
        </CloudProvider>
      </AuthProvider>,
    );

    await waitFor(
      () =>
        expect(screen.getByTestId('cloud-state').textContent).toBe(
          'ready:enabled:no-session:not-owner',
        ),
      { timeout: 6000 },
    );
  }, 10000);

  it('marks only the app_metadata owner claim as owner (fail-closed)', async () => {
    // An invalid URL keeps CloudProvider's real client null (no network),
    // while the fake AuthProvider session (app_metadata.role = 'owner')
    // exercises owner derivation. No env fallback: only the server-set
    // JWT claim counts (fail-closed).
    stubCloudConfig('not-a-url');
    render(
      <AuthProvider clientOverride={fakeOwnerAuthClient()}>
        <CloudProvider>
          <CloudProbe />
        </CloudProvider>
      </AuthProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('cloud-state').textContent).toBe(
        `ready:enabled:session:${OWNER_ID}:owner`,
      ),
    );
  });
});
