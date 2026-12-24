// @vitest-environment jsdom
/**
 * Optional friend-account auth port (migration 0002) over architecture B.
 *
 * Coverage intent:
 *  - Fail-closed owner: ONLY app_metadata.role = 'owner' grants owner UI.
 *    user_metadata claims and env vars must never count.
 *  - Visitor regression: signed out, the account control is a subtle
 *    optional "Sign in" pill; unconfigured installs render no account UI
 *    at all. (Full-App visitor rendering is covered in
 *    supabase-foundation.test.tsx.)
 *  - Auth UI: login (success nav + error alert), signup (username rules +
 *    confirmation state), forgot-password (reset redirect), update-
 *    password (recovery event, mismatch, success → fresh sign-in).
 *  - Profile: save via updateMyProfile shape, avatar service validation
 *    and upload path, DELETE-gated account deletion via RPC.
 *  - Friends: lists, search-derived states, atomic respond RPC wiring.
 *  - Guards: RequireAuth redirects signed-out users to /login and shows
 *    the not-configured state when cloud is absent.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountControl } from '../src/components/cloud/AccountControl';
import { AccountSyncSection } from '../src/components/cloud/AccountSyncSection';
import { RequireAuth } from '../src/components/cloud/AuthGuards';
import { AuthProvider, type AuthSession, type AuthUser } from '../src/state/AuthProvider';
import { uploadAvatar, MAX_AVATAR_BYTES } from '../src/lib/cloud/profileService';
import { CloudProvider, useCloud } from '../src/state/CloudProvider';
import type { CloudClient } from '../src/lib/cloud/types';
import { UIProvider } from '../src/state/UIProvider';
import ForgotPasswordPage from '../src/pages/ForgotPasswordPage';
import FriendsPage from '../src/pages/FriendsPage';
import FriendProfilePage from '../src/pages/FriendProfilePage';
import {
  searchUsers as svcSearchUsers,
  sendFriendRequest as svcSendFriendRequest,
} from '../src/lib/cloud/friendsService';
import LoginPage from '../src/pages/LoginPage';
import ProfilePage from '../src/pages/ProfilePage';
import SignupPage from '../src/pages/SignupPage';
import UpdatePasswordPage from '../src/pages/UpdatePasswordPage';

const ME = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const DAVE = '55555555-5555-4555-8555-555555555555';

const ME_PROFILE = { id: ME, username: 'alice', display_name: 'Alice A', avatar_url: null };
const FRIEND_PROFILE = { id: FRIEND, username: 'bob', display_name: 'Bob B', avatar_url: `${FRIEND}/avatar-1.png` };
const OTHER_PROFILE = { id: OTHER, username: 'carol', display_name: 'Carol C', avatar_url: null };
const DAVE_PROFILE = { id: DAVE, username: 'dave', display_name: 'Dave D', avatar_url: null };

function sessionFor(user: Partial<AuthUser> & { id: string }): AuthSession {
  return { user: { email: 'alice@example.test', ...user } };
}

// ---------------------------------------------------------------------
// Fake auth client (AuthProvider.clientOverride seam)
// ---------------------------------------------------------------------

type AuthOverrides = Partial<{
  signUp: (...args: never[]) => Promise<unknown>;
  signInWithPassword: (...args: never[]) => Promise<unknown>;
  signOut: (...args: never[]) => Promise<unknown>;
  resetPasswordForEmail: (...args: never[]) => Promise<unknown>;
  updateUser: (...args: never[]) => Promise<unknown>;
}>;

function makeFakeAuth(initialSession: AuthSession | null, overrides: AuthOverrides = {}) {
  const listeners = new Set<(event: string, session: AuthSession | null) => void>();
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: initialSession } })),
    onAuthStateChange: vi.fn((cb: (event: string, session: AuthSession | null) => void) => {
      listeners.add(cb);
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    }),
    signUp: vi.fn(async () => ({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(async () => ({ error: null })),
    signInWithOtp: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    updateUser: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
  return {
    auth,
    client: { auth },
    emit: (event: string, session: AuthSession | null) => listeners.forEach((cb) => cb(event, session)),
  };
}

type FakeAuth = ReturnType<typeof makeFakeAuth>;

// ---------------------------------------------------------------------
// Fake CloudClient: chainable query builder over in-memory tables,
// with a calls log so tests can assert the exact operations issued.
// ---------------------------------------------------------------------

type Row = Record<string, unknown>;
type Filter =
  | { kind: 'eq'; col: string; val: unknown }
  | { kind: 'in'; col: string; vals: unknown[] }
  | { kind: 'ilike'; col: string; pat: string }
  | { kind: 'or'; expr: string };

interface CloudCall {
  table: string;
  op: string;
  payload?: unknown;
  filters: Filter[];
}

function rowMatches(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.kind === 'eq') return String(row[f.col] ?? '') === String(f.val ?? '');
    if (f.kind === 'in') return f.vals.map(String).includes(String(row[f.col] ?? ''));
    if (f.kind === 'ilike') return String(row[f.col] ?? '').toLowerCase().includes(f.pat.replaceAll('%', '').toLowerCase());
    // or: "user_id.eq.X,friend_id.eq.X"
    return f.expr.split(',').some((clause) => {
      const [col, , val] = clause.split('.');
      return String(row[col] ?? '') === val;
    });
  });
}

interface FakeCloudOpts {
  userId?: string | null;
  tables?: Record<string, Row[]>;
  rpc?: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  /** Tables whose mutations resolve with a PostgREST-style error. */
  failTables?: string[];
}

function makeFakeCloud(opts: FakeCloudOpts = {}) {
  const calls: CloudCall[] = [];
  const tables = opts.tables ?? {};
  const storageFrom = {
    upload: vi.fn(async () => ({ error: null })),
    remove: vi.fn(async () => ({ error: null })),
    createSignedUrl: vi.fn(async (path: string) => ({
      data: { signedUrl: `https://signed.example/${path}` },
      error: null,
    })),
  };

  function builder(table: string) {
    const state: { op: string; payload?: unknown; filters: Filter[] } = { op: 'select', filters: [] };
    const b: Record<string, unknown> = {};
    const chain = () => b;
    b.select = () => { state.op = state.op === 'insert' ? 'insert' : 'select'; return chain(); };
    b.eq = (col: string, val: unknown) => { state.filters.push({ kind: 'eq', col, val }); return chain(); };
    b.in = (col: string, vals: unknown[]) => { state.filters.push({ kind: 'in', col, vals }); return chain(); };
    b.ilike = (col: string, pat: string) => { state.filters.push({ kind: 'ilike', col, pat }); return chain(); };
    b.or = (expr: string) => { state.filters.push({ kind: 'or', expr }); return chain(); };
    b.order = () => chain();
    b.limit = () => chain();
    b.insert = (payload: unknown) => { state.op = 'insert'; state.payload = payload; return chain(); };
    b.update = (payload: unknown) => { state.op = 'update'; state.payload = payload; return chain(); };
    b.delete = () => { state.op = 'delete'; return chain(); };
    b.then = (onFulfilled?: (v: { data: unknown; error: unknown }) => unknown, onRejected?: (e: unknown) => unknown) => {
      calls.push({ table, op: state.op, payload: state.payload, filters: [...state.filters] });
      if (state.op !== 'select' && opts.failTables?.includes(table)) {
        return Promise.resolve({ data: null, error: { message: 'network down' } }).then(onFulfilled, onRejected) as never;
      }
      const rows = (tables[table] ?? []).filter((r) => rowMatches(r, state.filters));
      const result = state.op === 'select' ? { data: rows, error: null } : { data: null, error: null };
      return Promise.resolve(result).then(onFulfilled, onRejected);
    };
    return b;
  }

  const client: CloudClient = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (table: string) => builder(table) as any,
    rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      calls.push({ table: `rpc:${fn}`, op: 'rpc', payload: args, filters: [] });
      if (opts.rpc) return opts.rpc(fn, args);
      return { data: fn === 'respond_request' ? 'accepted' : null, error: null };
    }),
    storage: { from: () => storageFrom },
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
    getAccessToken: async () => 'test-token',
    getUserId: async () => opts.userId ?? null,
    storageBaseUrl: 'https://example.supabase.co',
    anonKey: 'test-anon-key',
  };

  return { client, calls, storageFrom };
}

type FakeCloud = ReturnType<typeof makeFakeCloud>;

// ---------------------------------------------------------------------
// Render helper: full provider tree with fake seams.
// ---------------------------------------------------------------------

function wrap(
  ui: ReactNode,
  opts: { auth?: FakeAuth; cloud?: FakeCloud; cloudOverrideSet?: boolean } = {},
) {
  const authFake = opts.auth ?? makeFakeAuth(null);
  const cloudFake = opts.cloud ?? makeFakeCloud({ userId: ME });
  return render(
    <MemoryRouter>
      <UIProvider>
        <AuthProvider
          clientOverride={authFake.client}
          cloudClientOverride={opts.cloudOverrideSet === false ? undefined : cloudFake.client}
        >
          <CloudProvider clientOverride={cloudFake.client}>{ui}</CloudProvider>
        </AuthProvider>
      </UIProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
});

// ---------------------------------------------------------------------
// Fail-closed owner derivation (CloudProvider.isOwner)
// ---------------------------------------------------------------------

function CloudProbe() {
  const cloud = useCloud();
  return <div data-testid="cloud-owner">{cloud.isOwner ? 'owner' : 'not-owner'}</div>;
}

describe('owner detection is fail-closed (app_metadata claim only)', () => {
  async function probeWith(session: AuthSession | null) {
    const fake = makeFakeAuth(session);
    wrap(<CloudProbe />, { auth: fake });
    await waitFor(() => expect(screen.getByTestId('cloud-owner').textContent).toMatch(/owner/));
    return screen.getByTestId('cloud-owner').textContent;
  }

  it('does NOT grant owner from user_metadata.role', async () => {
    expect(await probeWith(sessionFor({ id: ME, user_metadata: { role: 'owner' } }))).toBe('not-owner');
  });

  it('does NOT grant owner when app_metadata.role is not owner', async () => {
    expect(
      await probeWith(sessionFor({ id: ME, app_metadata: { role: 'member' }, user_metadata: { role: 'owner' } })),
    ).toBe('not-owner');
  });

  it('grants owner only from app_metadata.role = owner', async () => {
    expect(await probeWith(sessionFor({ id: ME, app_metadata: { role: 'owner' } }))).toBe('owner');
  });

  it('ignores VITE_SUPABASE_OWNER_USER_ID entirely', async () => {
    vi.stubEnv('VITE_SUPABASE_OWNER_USER_ID', ME);
    expect(await probeWith(sessionFor({ id: ME }))).toBe('not-owner');
  });

  it('signed out is never owner', async () => {
    expect(await probeWith(null)).toBe('not-owner');
  });
});

// ---------------------------------------------------------------------
// Visitor regression at the account-control level
// ---------------------------------------------------------------------

describe('visitor experience (signed out)', () => {
  it('shows only the subtle optional Sign in pill with the prescribed tooltip', async () => {
    wrap(<AccountControl />, { auth: makeFakeAuth(null) });
    const link = await screen.findByRole('link', { name: /sign in/i });
    expect(link.getAttribute('href')).toBe('/login');
    expect(link.getAttribute('title')).toBe('Optional — sync your likes & playlists across devices');
  });

  it('renders no account UI at all when cloud is unconfigured', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    render(
      <MemoryRouter>
        <UIProvider>
          <AuthProvider>
            <CloudProvider clientOverride={null}>
              <AccountControl />
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /account menu/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------
// TopBar account menu when signed in
// ---------------------------------------------------------------------

describe('AccountControl signed-in menu', () => {
  it('opens Profile / Friends / sync status / Sign out', async () => {
    const auth = makeFakeAuth(sessionFor({ id: ME }));
    const cloud = makeFakeCloud({ userId: ME, tables: { profiles: [ME_PROFILE], cloud_tracks: [] } });
    wrap(<AccountControl />, { auth, cloud });

    const button = await screen.findByRole('button', { name: /account menu/i });
    await waitFor(() => expect(button.getAttribute('aria-label')).toContain('Alice A'));
    fireEvent.click(button);

    const profile = await screen.findByRole('menuitem', { name: /profile/i });
    expect(profile.getAttribute('href')).toBe('/profile');
    const friends = screen.getByRole('menuitem', { name: /friends/i });
    expect(friends.getAttribute('href')).toBe('/friends');
    expect(screen.getByText(/sync status/i)).toBeTruthy();
    expect(screen.getAllByText(/@alice/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('menuitem', { name: /sign out/i }));
    await waitFor(() => expect(auth.auth.signOut).toHaveBeenCalled());
  });
});

// ---------------------------------------------------------------------
// Settings → Account & sync section
// ---------------------------------------------------------------------

describe('AccountSyncSection', () => {
  it('signed out: explains optionality and links to sign-in/sign-up', async () => {
    wrap(<AccountSyncSection />, { auth: makeFakeAuth(null) });
    expect(await screen.findByText(/browsing as a visitor/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
    expect(screen.getByRole('link', { name: 'Create account' }).getAttribute('href')).toBe('/signup');
  });

  it('signed in: shows identity, sync status and sign-out', async () => {
    const cloud = makeFakeCloud({ userId: ME, tables: { profiles: [ME_PROFILE], cloud_tracks: [] } });
    wrap(<AccountSyncSection />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    expect(await screen.findByText(/Signed in on this device/)).toBeTruthy();
    expect(screen.getAllByText(/@alice/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'View profile' }).getAttribute('href')).toBe('/profile');
    expect(screen.getByText(/Sync status:/)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------
// Route guards
// ---------------------------------------------------------------------

describe('RequireAuth', () => {
  it('redirects signed-out users to /login', async () => {
    render(
      <MemoryRouter initialEntries={['/friends']}>
        <UIProvider>
          <AuthProvider clientOverride={makeFakeAuth(null).client}>
            <CloudProvider clientOverride={makeFakeCloud({}).client}>
              <Routes>
                <Route path="/friends" element={<RequireAuth><p>Friends marker</p></RequireAuth>} />
                <Route path="/login" element={<p>Login marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Login marker')).toBeTruthy();
    expect(screen.queryByText('Friends marker')).toBeNull();
  });

  it('shows the not-configured state (never a dead guard) when cloud is absent', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    render(
      <MemoryRouter initialEntries={['/friends']}>
        <UIProvider>
          <AuthProvider>
            <CloudProvider clientOverride={null}>
              <RequireAuth>
                <p>Friends marker</p>
              </RequireAuth>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/not configured/i)).toBeTruthy();
    expect(screen.queryByText('Friends marker')).toBeNull();
  });
});

// ---------------------------------------------------------------------
// Login / signup / password flows
// ---------------------------------------------------------------------

describe('auth pages', () => {
  it('login submits email+password and navigates on success', async () => {
    const auth = makeFakeAuth(null);
    render(
      <MemoryRouter initialEntries={['/login']}>
        <UIProvider>
          <AuthProvider clientOverride={auth.client}>
            <CloudProvider clientOverride={makeFakeCloud({}).client}>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/" element={<p>Home marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alice@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(auth.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'alice@example.test', password: 'secret1' }),
    );
    expect(await screen.findByText('Home marker')).toBeTruthy();
  });

  it('login shows a human error alert on failure', async () => {
    const auth = makeFakeAuth(null, {
      signInWithPassword: vi.fn(async () => ({ error: { message: 'Invalid login credentials' } })) as never,
    });
    wrap(<LoginPage />, { auth });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Invalid login credentials');
  });

  it('login redirects already-signed-in users away', async () => {
    const auth = makeFakeAuth(sessionFor({ id: ME }));
    render(
      <MemoryRouter initialEntries={['/login']}>
        <UIProvider>
          <AuthProvider clientOverride={auth.client}>
            <CloudProvider clientOverride={makeFakeCloud({ userId: ME }).client}>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/" element={<p>Home marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Home marker')).toBeTruthy();
  });

  it('signup blocks invalid usernames before calling signUp', async () => {
    const auth = makeFakeAuth(null);
    wrap(<SignupPage />, { auth });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'AB' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Username needs at least 3 characters.');
    expect(auth.auth.signUp).not.toHaveBeenCalled();
  });

  it('signup sends username/display_name metadata and shows confirmation state', async () => {
    const auth = makeFakeAuth(null);
    wrap(<SignupPage />, { auth });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alice A' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'aria_music' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() =>
      expect(auth.auth.signUp).toHaveBeenCalledWith({
        email: 'a@b.test',
        password: 'secret1',
        options: { data: { username: 'aria_music', display_name: 'Alice A' } },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeTruthy();
  });

  it('forgot-password sends the recovery email pointing at /update-password', async () => {
    const auth = makeFakeAuth(null);
    wrap(<ForgotPasswordPage />, { auth });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(auth.auth.resetPasswordForEmail).toHaveBeenCalled());
    const [, opts] = (auth.auth.resetPasswordForEmail as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { redirectTo: string }];
    expect(opts.redirectTo).toContain('/update-password');
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeTruthy();
  });

  it('update-password requires a recovery session, validates match, then forces fresh sign-in', async () => {
    const auth = makeFakeAuth(null);
    render(
      <MemoryRouter initialEntries={['/update-password']}>
        <UIProvider>
          <AuthProvider clientOverride={auth.client}>
            <CloudProvider clientOverride={makeFakeCloud({ userId: ME }).client}>
              <Routes>
                <Route path="/update-password" element={<UpdatePasswordPage />} />
                <Route path="/login" element={<p>Login marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );

    // No recovery event yet: explanatory alert, no form.
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('valid reset link'));
    expect(screen.queryByLabelText('New password')).toBeNull();

    await act(async () => {
      auth.emit('PASSWORD_RECOVERY', sessionFor({ id: ME }));
    });

    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'newpass1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Passwords do not match.');
    expect(auth.auth.updateUser).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
    await waitFor(() => expect(auth.auth.updateUser).toHaveBeenCalledWith({ password: 'newpass1' }));
    await waitFor(() => expect(auth.auth.signOut).toHaveBeenCalled());
    expect(await screen.findByText('Login marker')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------
// Profile page + avatar service
// ---------------------------------------------------------------------

describe('profile', () => {
  it('saves display name/username to the own profiles row', async () => {
    const cloud = makeFakeCloud({ userId: ME, tables: { profiles: [ME_PROFILE], cloud_tracks: [] } });
    wrap(<ProfilePage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });

    const usernameInput = await screen.findByDisplayValue('alice');
    expect(usernameInput).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alice New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      const update = cloud.calls.find((c) => c.table === 'profiles' && c.op === 'update');
      expect(update?.payload).toEqual({ display_name: 'Alice New', username: 'alice' });
      expect(update?.filters).toContainEqual({ kind: 'eq', col: 'id', val: ME });
    });
  });

  it('delete-account stays disabled until DELETE is typed, then calls the RPC', async () => {
    const cloud = makeFakeCloud({ userId: ME, tables: { profiles: [ME_PROFILE], cloud_tracks: [] } });
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <UIProvider>
          <AuthProvider clientOverride={makeFakeAuth(sessionFor({ id: ME })).client} cloudClientOverride={cloud.client}>
            <CloudProvider clientOverride={cloud.client}>
              <Routes>
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/" element={<p>Home marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
    await screen.findByDisplayValue('alice');
    const deleteBtn = screen.getByRole('button', { name: 'Delete my account' });
    expect(deleteBtn).toHaveProperty('disabled', true);

    fireEvent.change(screen.getByLabelText('Type DELETE to confirm account deletion'), { target: { value: 'DELETE' } });
    expect(deleteBtn).toHaveProperty('disabled', false);

    fireEvent.click(deleteBtn);
    await waitFor(() =>
      expect(cloud.calls.some((c) => c.table === 'rpc:delete_my_account')).toBe(true),
    );
    expect(await screen.findByText('Home marker')).toBeTruthy();
  });

  it('avatar service validates type/size and stores the object path in avatar_url', async () => {
    const cloud = makeFakeCloud({ userId: ME });

    await expect(
      uploadAvatar(cloud.client, ME, new File(['x'], 'a.txt', { type: 'text/plain' }), null),
    ).rejects.toThrow(/JPEG/);

    await expect(
      uploadAvatar(
        cloud.client,
        ME,
        new File([new Uint8Array(MAX_AVATAR_BYTES + 1)], 'big.png', { type: 'image/png' }),
        null,
      ),
    ).rejects.toThrow(/2 MB/);

    const path = await uploadAvatar(
      cloud.client,
      ME,
      new File(['img'], 'a.png', { type: 'image/png' }),
      'old/avatar.png',
    );
    expect(path).toMatch(new RegExp(`^${ME}/avatar-\\d+\\.png$`));
    expect(cloud.storageFrom.upload).toHaveBeenCalledWith(path, expect.any(File), {
      contentType: 'image/png',
      upsert: false,
    });
    const profileUpdate = cloud.calls.find((c) => c.table === 'profiles' && c.op === 'update');
    expect(profileUpdate?.payload).toEqual({ avatar_url: path });
    expect(cloud.storageFrom.remove).toHaveBeenCalledWith(['old/avatar.png']);
  });
});

// ---------------------------------------------------------------------
// Friends page
// ---------------------------------------------------------------------

// Canned 0003 RPC behavior shared by the friends tests.
const socialRpc = async (fn: string, args?: Record<string, unknown>) => {
  if (fn === 'search_users_by_username') {
    const q = String(args?.p_query ?? '').toLowerCase();
    const rows = [
      { ...DAVE_PROFILE, is_self: false, friendship_state: 'none' },
      { ...OTHER_PROFILE, is_self: false, friendship_state: 'request_received' },
      { ...FRIEND_PROFILE, is_self: false, friendship_state: 'friends' },
      { ...ME_PROFILE, is_self: true, friendship_state: 'self' },
    ].filter((row) => row.username.includes(q));
    return { data: rows, error: null };
  }
  if (fn === 'respond_request') return { data: 'accepted', error: null };
  if (fn === 'cancel_friend_request') return { data: 'cancelled', error: null };
  if (fn === 'friend_play_count') return { data: 42, error: null };
  return { data: null, error: null };
};

function friendsCloud(extraTables: Record<string, Row[]> = {}, opts: { failTables?: string[] } = {}) {
  return makeFakeCloud({
    userId: ME,
    failTables: opts.failTables,
    rpc: socialRpc,
    tables: {
      profiles: [ME_PROFILE, FRIEND_PROFILE, OTHER_PROFILE, DAVE_PROFILE],
      friendships: [{ user_id: ME, friend_id: FRIEND, created_at: '2026-01-01T00:00:00Z' }],
      friend_requests: [
        { id: 'req-1', from_id: OTHER, to_id: ME, status: 'pending', created_at: '2026-01-02T00:00:00Z', responded_at: null },
      ],
      blocks: [],
      cloud_tracks: [],
      ...extraTables,
    },
  });
}


describe('friends page', () => {
  it('lists friends, accepts an incoming request via respond_request RPC', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });

    expect(await screen.findByText('Bob B')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /requests/i }));
    expect(await screen.findByText('Carol C')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /accept friend request from Carol C/i }));
    await waitFor(() => {
      const rpc = cloud.calls.find((c) => c.table === 'rpc:respond_request');
      expect(rpc?.payload).toEqual({ p_request_id: 'req-1', p_accept: true });
    });
  });

  it('search finds users by username and sends a request (from_id/to_id shape)', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');

    fireEvent.change(screen.getByLabelText('Search users by username'), { target: { value: 'dav' } });
    const add = await screen.findByRole('button', { name: /send friend request to Dave D/i }, { timeout: 4000 });
    fireEvent.click(add);

    await waitFor(() => {
      const insert = cloud.calls.find((c) => c.table === 'friend_requests' && c.op === 'insert');
      expect(insert?.payload).toEqual({ from_id: ME, to_id: DAVE });
    });
  });

  it('decline path calls respond_request with p_accept=false', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');
    fireEvent.click(screen.getByRole('tab', { name: /requests/i }));
    fireEvent.click(await screen.findByRole('button', { name: /decline friend request from Carol C/i }));
    await waitFor(() => {
      const rpc = cloud.calls.find((c) => c.table === 'rpc:respond_request');
      expect(rpc?.payload).toEqual({ p_request_id: 'req-1', p_accept: false });
    });
  });
});

// ---------------------------------------------------------------------
// Friends social layer (0003): optimistic updates, cancel, friend
// profile + play count, avatar-menu requests badge, anon denial.
// ---------------------------------------------------------------------

describe('friends social layer', () => {
  it('username search is debounced (rapid typing = one RPC with the final query)', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');

    const input = screen.getByLabelText('Search users by username');
    fireEvent.change(input, { target: { value: 'd' } });
    fireEvent.change(input, { target: { value: 'da' } });
    fireEvent.change(input, { target: { value: 'dav' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600));
    });
    const searchCalls = cloud.calls.filter((c) => c.table === 'rpc:search_users_by_username');
    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0].payload).toEqual({ p_query: 'dav' });
    expect(await screen.findByRole('button', { name: /send friend request to Dave D/i })).toBeTruthy();
  });

  it('service refuses sub-2-char searches without touching the RPC', async () => {
    const cloud = makeFakeCloud({ userId: ME, rpc: socialRpc });
    await expect(svcSearchUsers(cloud.client, 'a')).resolves.toEqual([]);
    expect(cloud.calls.filter((c) => c.table === 'rpc:search_users_by_username')).toHaveLength(0);
  });

  it('optimistic send flips the row instantly and rolls back on failure', async () => {
    const cloud = friendsCloud({}, { failTables: ['friend_requests'] });
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');

    fireEvent.change(screen.getByLabelText('Search users by username'), { target: { value: 'dav' } });
    const add = await screen.findByRole('button', { name: /send friend request to Dave D/i }, { timeout: 4000 });

    fireEvent.click(add);
    // Optimistic: the search row flips to Requested synchronously.
    expect(screen.getByText('Requested')).toBeTruthy();

    // Failure rolls back: error toast + the Add button returns.
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: /send friend request to Dave D/i })).toBeTruthy();
    expect(cloud.calls.some((c) => c.table === 'friend_requests' && c.op === 'insert')).toBe(true);
  });

  it('optimistic accept removes the request instantly, toasts, and calls the RPC', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');
    fireEvent.click(screen.getByRole('tab', { name: /requests/i }));
    expect(await screen.findByText('Carol C')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /accept friend request from Carol C/i }));
    // Optimistic: Carol leaves the incoming list immediately.
    expect(screen.queryByText('Carol C')).toBeNull();

    await waitFor(() => {
      const rpc = cloud.calls.find((c) => c.table === 'rpc:respond_request');
      expect(rpc?.payload).toEqual({ p_request_id: 'req-1', p_accept: true });
    });
    expect(await screen.findByText(/are now friends/)).toBeTruthy();
  });

  it('cancel a sent request via RPC with optimistic removal', async () => {
    const cloud = friendsCloud({
      friend_requests: [
        { id: 'req-1', from_id: OTHER, to_id: ME, status: 'pending', created_at: '2026-01-02T00:00:00Z', responded_at: null },
        { id: 'req-out', from_id: ME, to_id: DAVE, status: 'pending', created_at: '2026-01-03T00:00:00Z', responded_at: null },
      ],
    });
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');

    fireEvent.click(screen.getByRole('tab', { name: /sent/i }));
    const cancel = await screen.findByRole('button', { name: /cancel friend request to Dave D/i });
    fireEvent.click(cancel);
    expect(screen.queryByRole('button', { name: /cancel friend request to Dave D/i })).toBeNull();

    await waitFor(() => {
      const rpc = cloud.calls.find((c) => c.table === 'rpc:cancel_friend_request');
      expect(rpc?.payload).toEqual({ p_request_id: 'req-out' });
    });
    expect(await screen.findByText(/cancelled/)).toBeTruthy();
  });

  it('block from the friends list inserts the block (server trigger severs) and toasts', async () => {
    const cloud = friendsCloud();
    wrap(<FriendsPage />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    await screen.findByText('Bob B');

    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(await screen.findByText(/Blocking removes the friendship/)).toBeTruthy();
    const confirmButtons = screen.getAllByRole('button', { name: 'Block' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      const insert = cloud.calls.find((c) => c.table === 'blocks' && c.op === 'insert');
      expect(insert?.payload).toEqual({ blocker_id: ME, blocked_id: FRIEND });
    });
    expect(await screen.findByText('User blocked')).toBeTruthy();
  });

  function renderFriendProfile(cloud: ReturnType<typeof makeFakeCloud>) {
    return render(
      <MemoryRouter initialEntries={[`/friends/${FRIEND}`]}>
        <UIProvider>
          <AuthProvider clientOverride={makeFakeAuth(sessionFor({ id: ME })).client} cloudClientOverride={cloud.client}>
            <CloudProvider clientOverride={cloud.client}>
              <Routes>
                <Route path="/friends/:friendId" element={<FriendProfilePage />} />
                <Route path="/friends" element={<p>Friends list marker</p>} />
              </Routes>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </MemoryRouter>,
    );
  }

  it('friend profile shows public info + total play count for friends', async () => {
    const cloud = makeFakeCloud({
      userId: ME,
      rpc: socialRpc,
      tables: {
        profiles: [ME_PROFILE, { ...FRIEND_PROFILE, created_at: '2024-01-15T00:00:00Z' }],
        friendships: [{ user_id: ME, friend_id: FRIEND, created_at: '2026-01-01T00:00:00Z' }],
        friend_requests: [],
        blocks: [],
        cloud_tracks: [],
      },
    });
    renderFriendProfile(cloud);
    expect(await screen.findByText('Bob B')).toBeTruthy();
    expect(screen.getByText('@bob')).toBeTruthy();
    expect(screen.getByText(/total plays/)).toBeTruthy();
    expect(screen.getByText(/42/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove friend' })).toBeTruthy();
    expect(cloud.calls.some((c) => c.table === 'rpc:friend_play_count')).toBe(true);
  });

  it('friend profile hides play count and offers send-request for non-friends', async () => {
    const cloud = makeFakeCloud({
      userId: ME,
      rpc: socialRpc,
      tables: {
        profiles: [ME_PROFILE, FRIEND_PROFILE],
        friendships: [],
        friend_requests: [],
        blocks: [],
        cloud_tracks: [],
      },
    });
    renderFriendProfile(cloud);
    expect(await screen.findByText('Bob B')).toBeTruthy();
    expect(screen.queryByText(/total plays/)).toBeNull();
    expect(screen.getByRole('button', { name: /send friend request to Bob B/i })).toBeTruthy();
  });

  it('avatar menu shows pending-request badge and a Requests item', async () => {
    const cloud = makeFakeCloud({
      userId: ME,
      tables: {
        profiles: [ME_PROFILE],
        friend_requests: [
          { id: 'r1', from_id: OTHER, to_id: ME, status: 'pending', created_at: '2026-01-01T00:00:00Z', responded_at: null },
          { id: 'r2', from_id: DAVE, to_id: ME, status: 'pending', created_at: '2026-01-01T00:00:00Z', responded_at: null },
          { id: 'r3', from_id: ME, to_id: DAVE, status: 'pending', created_at: '2026-01-01T00:00:00Z', responded_at: null },
        ],
        cloud_tracks: [],
      },
    });
    wrap(<AccountControl />, { auth: makeFakeAuth(sessionFor({ id: ME })), cloud });
    const button = await screen.findByRole('button', { name: /account menu/i });
    // Badge on the avatar (2 incoming pending; the outgoing one excluded).
    expect(await screen.findByText('2')).toBeTruthy();
    fireEvent.click(button);
    const requestsItem = await screen.findByRole('menuitem', { name: /requests/i });
    expect(requestsItem.getAttribute('href')).toBe('/friends?tab=requests');
  });

  it('service layer denies anon: signed-out send rejected, RPC errors surface', async () => {
    const anonCloud = makeFakeCloud({
      userId: null,
      rpc: async () => ({ data: null, error: { message: 'permission denied for function search_users_by_username' } }),
    });
    await expect(svcSearchUsers(anonCloud.client, 'dav')).rejects.toThrow(/permission denied/);
    await expect(svcSendFriendRequest(anonCloud.client, DAVE)).rejects.toThrow(/signed in/);
  });
});
