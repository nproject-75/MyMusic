// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '../src/state/AuthProvider';
import { RequireAuth } from '../src/components/cloud/AuthGuards';
import type { CloudClient } from '../src/lib/cloud/types';

const user = { id: 'u-1', email: 'a@example.test' };

function fakeAuthClient(signedIn: boolean) {
  return {
    auth: {
      getSession: async () => ({ data: { session: signedIn ? { user } : null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signUp: vi.fn(async () => ({ data: { session: { user } }, error: null })),
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
}

function fakeCloudClient(): CloudClient {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    limit: () => Promise.resolve({ data: [{ id: 'u-1', username: 'ada', display_name: 'Ada', avatar_path: null }], error: null }),
  };
  return {
    from: () => chain,
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({}) },
    functions: { invoke: async () => ({ data: null, error: null }) },
    getAccessToken: async () => 'tok',
    getUserId: async () => 'u-1',
    storageBaseUrl: 'https://example.supabase.co',
    anonKey: 'anon',
  } as unknown as CloudClient;
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="state">
        {auth.loading ? 'loading' : auth.user ? `user:${auth.user.id}` : 'signed-out'}
      </span>
      <span data-testid="profile">{auth.profile?.username ?? 'no-profile'}</span>
    </div>
  );
}

afterEach(() => cleanup());

describe('AuthProvider + RequireAuth', () => {
  it('exposes the session user and loaded profile', async () => {
    render(
      <AuthProvider clientOverride={fakeAuthClient(true)} cloudClientOverride={fakeCloudClient()}>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('user:u-1'));
    await waitFor(() => expect(screen.getByTestId('profile').textContent).toBe('ada'));
  });

  it('redirects signed-out users from cloud routes to login', async () => {
    render(
      <MemoryRouter initialEntries={['/my-uploads']}>
        <AuthProvider clientOverride={fakeAuthClient(false)} cloudClientOverride={fakeCloudClient()}>
          <Routes>
            <Route
              path="/my-uploads"
              element={
                <RequireAuth>
                  <div>secret uploads</div>
                </RequireAuth>
              }
            />
            <Route path="/login" element={<div>login page</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('login page')).toBeTruthy());
    expect(screen.queryByText('secret uploads')).toBeNull();
  });

  it('renders cloud children for signed-in users', async () => {
    render(
      <MemoryRouter initialEntries={['/my-uploads']}>
        <AuthProvider clientOverride={fakeAuthClient(true)} cloudClientOverride={fakeCloudClient()}>
          <Routes>
            <Route
              path="/my-uploads"
              element={
                <RequireAuth>
                  <div>secret uploads</div>
                </RequireAuth>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('secret uploads')).toBeTruthy());
  });
});
