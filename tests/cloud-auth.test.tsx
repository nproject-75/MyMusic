// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '../src/state/AuthProvider';
import { RequireAuth } from '../src/components/cloud/AuthGuards';
import { CloudModeBadge } from '../src/components/cloud/CloudModeBadge';
import { SupabaseConfigForm } from '../src/components/cloud/SupabaseConfigForm';
import { UIProvider } from '../src/state/UIProvider';
import ForgotPasswordPage from '../src/pages/ForgotPasswordPage';
import UpdatePasswordPage from '../src/pages/UpdatePasswordPage';
import type { CloudClient } from '../src/lib/cloud/types';

const user = { id: 'u-1', email: 'a@example.test' };

function fakeAuthClient(signedIn: boolean) {
  const client = {
    authCallback: null as ((event: string, session: { user: typeof user } | null) => void) | null,
    auth: {
      getSession: async () => ({ data: { session: signedIn ? { user } : null } }),
      onAuthStateChange: (cb: (event: string, session: { user: typeof user } | null) => void) => {
        client.authCallback = cb;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      signUp: vi.fn(async () => ({ data: { session: { user } }, error: null })),
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
      updateUser: vi.fn(async () => ({ error: null })),
    },
  };
  return client;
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

  it('forgot-password sends the recovery email pointing at /update-password', async () => {
    const fake = fakeAuthClient(false);
    render(
      <MemoryRouter initialEntries={['/forgot-password']}>
        <AuthProvider clientOverride={fake} cloudClientOverride={fakeCloudClient()}>
          <Routes>
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'a@example.test' } });
    fireEvent.click(screen.getByText('Send reset link'));
    await waitFor(() => expect(screen.getByText(/Check your inbox/)).toBeTruthy());
    expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith(
      'a@example.test',
      expect.objectContaining({ redirectTo: expect.stringContaining('/update-password') }),
    );
  });

  it('update-password requires a recovery session, validates match, then signs out to login', async () => {
    const fake = fakeAuthClient(false);
    render(
      <MemoryRouter initialEntries={['/update-password']}>
        <AuthProvider clientOverride={fake} cloudClientOverride={fakeCloudClient()}>
          <Routes>
            <Route path="/update-password" element={<UpdatePasswordPage />} />
            <Route path="/login" element={<div>login page</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
    // No recovery session yet: invalid-link notice, no form.
    await waitFor(() => expect(screen.getByText(/valid reset link/)).toBeTruthy());
    act(() => fake.authCallback?.('PASSWORD_RECOVERY', { user }));
    await waitFor(() => expect(screen.getByText('Update password')).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText(/New password/), { target: { value: 'newpass1' } });
    fireEvent.change(screen.getByPlaceholderText('Confirm new password'), { target: { value: 'different1' } });
    fireEvent.click(screen.getByText('Update password'));
    await waitFor(() => expect(screen.getByText('Passwords do not match.')).toBeTruthy());
    expect(fake.auth.updateUser).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('Confirm new password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByText('Update password'));
    await waitFor(() => expect(screen.getByText('login page')).toBeTruthy());
    expect(fake.auth.updateUser).toHaveBeenCalledWith({ password: 'newpass1' });
    expect(fake.auth.signOut).toHaveBeenCalled();
  });

  it('mode badge shows Offline V1 Fallback with the missing-env reason when unconfigured', async () => {
    render(
      <AuthProvider clientOverride={null}>
        <CloudModeBadge variant="card" />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByText('Offline V1 Fallback')).toBeTruthy());
    expect(screen.getAllByText(/MYMUSIC_SUPABASE_URL/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/AppImage/).length).toBeGreaterThan(0);
  });

  it('Settings form saves URL+anon key to localStorage and notifies (no reload in test)', async () => {
    localStorage.clear();
    const onSaved = vi.fn();
    render(
      <UIProvider>
        <SupabaseConfigForm onSaved={onSaved} />
      </UIProvider>,
    );
    fireEvent.change(screen.getByLabelText('Supabase project URL'), { target: { value: 'https://staging.example.co' } });
    fireEvent.change(screen.getByLabelText('Anon key (public)'), { target: { value: 'test-anon-key-123456' } });
    fireEvent.click(screen.getByText('Save on this device'));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const stored = JSON.parse(localStorage.getItem('mymusic-supabase-config') ?? '{}') as { url?: string };
    expect(stored.url).toBe('https://staging.example.co');
    localStorage.clear();
  });

  it('mode badge shows Cloud V2 Mode when a client is configured', async () => {
    render(
      <AuthProvider clientOverride={fakeAuthClient(true)} cloudClientOverride={fakeCloudClient()}>
        <CloudModeBadge />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByText('Cloud V2 Mode')).toBeTruthy());
  });
});
