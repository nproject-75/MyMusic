import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getSupabase } from '../lib/cloud/client';
import { getConfigDiagnostic, type ConfigDiagnostic } from '../lib/runtimeConfig';
import { validateUsername } from '../lib/cloud/username';
import { getMyProfile } from '../lib/cloud/profileService';
import type { CloudClient, FriendProfile } from '../lib/cloud/types';

export interface AuthUser {
  id: string;
  email?: string;
  /**
   * Server-controlled Supabase app_metadata. The public catalogue trusts
   * `app_metadata.role === 'owner'` (see migration 0001_init.sql); users
   * cannot set this themselves. This is the ONLY owner signal — see
   * CloudProvider.isOwner (fail-closed).
   */
  app_metadata?: { role?: unknown; [key: string]: unknown };
  /**
   * User-editable metadata (set from sign-up metadata). NEVER trusted for
   * authorization: a `role` claim here must not grant anything.
   */
  user_metadata?: { role?: unknown; [key: string]: unknown };
}

/**
 * The subset of a Supabase session this app needs. Token fields are
 * optional so lightweight test doubles remain valid; the real Supabase
 * client supplies them.
 */
export interface AuthSession {
  user: AuthUser;
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  token_type?: string;
}

/**
 * One Supabase auth system with OPTIONAL accounts:
 *  - email + password sign-up/sign-in for friend accounts (profiles are
 *    auto-created by the 0002 trigger from sign-up metadata);
 *  - the library owner uses the SAME session, detected only by the
 *    server-set claim app_metadata.role = 'owner' (fail-closed);
 *  - the owner's magic-link entry stays in Settings (signInWithOtp);
 *  - signed-out visitors get the full architecture-B experience — auth
 *    state never gates the public catalogue or the local library.
 */
interface AuthContextValue {
  configured: boolean;
  /** Exact cloud-mode diagnostic for the UI status badge (V2 vs Offline V1 + reason). */
  configDiagnostic: ConfigDiagnostic;
  /** True while the initial session lookup is running. */
  loading: boolean;
  /** Current Supabase session, or null while signed out / offline. */
  session: AuthSession | null;
  user: AuthUser | null;
  /** Friend-account profile row (migration 0002), or null when signed
   *  out / not loaded yet. */
  profile: FriendProfile | null;
  signUp: (args: { email: string; password: string; username: string; displayName: string }) => Promise<{ needsEmailConfirmation: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  /** Sends an email magic link (owner login from Settings). */
  signInWithOtp: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** True between a PASSWORD_RECOVERY event and completing the reset. */
  passwordRecovery: boolean;
  /** Sends the recovery email (link lands on /update-password). */
  resetPassword: (email: string) => Promise<void>;
  /** Sets a new password for the recovery (or signed-in) session. */
  updatePassword: (newPassword: string) => Promise<void>;
  /** Deletes the caller's own account via the delete_my_account() RPC. */
  deleteAccount: () => Promise<void>;
}

export const MIN_PASSWORD_LENGTH = 6;

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}

interface MinimalAuthClient {
  auth: {
    getSession: () => Promise<{ data: { session: AuthSession | null } }>;
    onAuthStateChange: (
      cb: (event: string, session: AuthSession | null) => void,
    ) => { data: { subscription: { unsubscribe: () => void } } };
    // Optional so pre-existing lightweight test doubles (magic-link only)
    // stay valid; each method below throws a friendly error when absent.
    signUp?: (args: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown> };
    }) => Promise<{ data: { session: unknown }; error: { message: string } | null }>;
    signInWithPassword?: (args: { email: string; password: string }) => Promise<{ error: { message: string } | null }>;
    signInWithOtp?: (args: { email: string; options?: { emailRedirectTo?: string } }) => Promise<{ error: { message: string } | null }>;
    signOut: () => Promise<{ error: unknown }>;
    resetPasswordForEmail?: (email: string, opts?: { redirectTo?: string }) => Promise<{ error: { message: string } | null }>;
    updateUser?: (attrs: { password: string }) => Promise<{ error: { message: string } | null }>;
  };
}

/**
 * Session context. Without env configuration it renders an inert,
 * signed-out state so the local app is completely unaffected.
 * `clientOverride` exists for tests; `cloudClientOverride` supplies the
 * data client used for profile loads / account deletion in tests.
 */
export function AuthProvider({
  children,
  clientOverride,
  cloudClientOverride,
}: {
  children: ReactNode;
  clientOverride?: MinimalAuthClient | null;
  cloudClientOverride?: CloudClient | null;
}) {
  const supabase = clientOverride !== undefined ? clientOverride : getSupabase();
  // getSupabase() already resolves runtime (window.__MYMUSIC_ENV__) over
  // build-time env, so "configured" simply means a client exists.
  const configured = supabase !== null;
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [envTick, setEnvTick] = useState(0);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [profile, setProfile] = useState<FriendProfile | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const cloudRef = useRef<CloudClient | null>(cloudClientOverride ?? null);
  const cloudResolvedRef = useRef(cloudClientOverride !== undefined);

  const resolveCloudClient = useCallback(async (): Promise<CloudClient | null> => {
    if (cloudRef.current) return cloudRef.current;
    if (cloudResolvedRef.current) return null;
    try {
      const { getCloudClient } = await import('../lib/cloud/client');
      cloudRef.current = getCloudClient();
    } catch {
      cloudRef.current = null;
    }
    cloudResolvedRef.current = true;
    return cloudRef.current;
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!supabase || !user) {
      setProfile(null);
      return;
    }
    const client = await resolveCloudClient();
    if (!client) return;
    try {
      setProfile(await getMyProfile(client, user.id));
    } catch {
      setProfile(null);
    }
  }, [supabase, user, resolveCloudClient]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let alive = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!alive) return;
        setSession(data.session ?? null);
        setUser(data.session?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      setSession(nextSession ?? null);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [supabase]);

  // Native-shell runtime injection (Tauri lib.rs eval) can land AFTER the
  // first render evaluated getSupabase() as null. While unconfigured (and
  // not test-overridden), re-resolve on the shell's 'mymusic:env-ready'
  // event plus a short bounded poll, so launching the AppImage WITH
  // MYMUSIC_SUPABASE_* env switches to cloud mode without a restart.
  // envTick is referenced in render below via configDiagnostic's dependency.
  const overrideActive = clientOverride !== undefined;
  useEffect(() => {
    if (overrideActive || configured) return;
    const bump = () => setEnvTick((t) => t + 1);
    window.addEventListener('mymusic:env-ready', bump);
    let tries = 0;
    const iv = window.setInterval(() => {
      tries += 1;
      bump();
      if (tries >= 10) window.clearInterval(iv);
    }, 1000);
    return () => {
      window.removeEventListener('mymusic:env-ready', bump);
      window.clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrideActive, configured]);

  useEffect(() => {
    setProfile(null);
    if (user) void refreshProfile();
    // refreshProfile is memoised on user; run when the user changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const signUp = useCallback<AuthContextValue['signUp']>(
    async ({ email, password, username, displayName }) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      if (!supabase.auth.signUp) throw new Error('Sign-up is not available in this build.');
      const problem = validateUsername(username);
      if (problem) throw new Error(problem);
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          // Read by the 0002 handle_new_user trigger to seed the profile.
          data: {
            username: username.trim().toLowerCase(),
            display_name: displayName.trim(),
          },
        },
      });
      if (error) throw new Error(error.message);
      return { needsEmailConfirmation: !data.session };
    },
    [supabase],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      if (!supabase.auth.signInWithPassword) throw new Error('Password sign-in is not available in this build.');
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(error.message);
    },
    [supabase],
  );

  const signInWithOtp = useCallback(
    async (email: string) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      if (!supabase.auth.signInWithOtp) throw new Error('Magic-link sign-in is not available in this build.');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: `${origin}/settings` },
      });
      if (error) throw new Error(error.message);
    },
    [supabase],
  );

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setPasswordRecovery(false);
    setProfile(null);
  }, [supabase]);

  const resetPassword = useCallback(
    async (email: string) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      if (!supabase.auth.resetPasswordForEmail) throw new Error('Password reset is not available in this build.');
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${origin}/update-password`,
      });
      if (error) throw new Error(error.message);
    },
    [supabase],
  );

  const updatePassword = useCallback(
    async (newPassword: string) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      if (!supabase.auth.updateUser) throw new Error('Password update is not available in this build.');
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
      setPasswordRecovery(false);
    },
    [supabase],
  );

  const deleteAccount = useCallback(async () => {
    if (!supabase) throw new Error('Cloud features are not configured.');
    const client = await resolveCloudClient();
    if (!client) throw new Error('Cloud features are not configured.');
    const { error } = await client.rpc('delete_my_account', {});
    if (error) {
      throw new Error(
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Account could not be deleted.',
      );
    }
    // The auth user is gone server-side; clear the local session too.
    await supabase.auth.signOut().catch(() => undefined);
    setSession(null);
    setUser(null);
    setPasswordRecovery(false);
    setProfile(null);
  }, [supabase, resolveCloudClient]);

  const configDiagnostic = useMemo<ConfigDiagnostic>(() => {
    void envTick; // re-resolve when a shell injects env after first render
    const diagnostic = getConfigDiagnostic();
    if (configured && diagnostic.mode === 'offline-v1') {
      return { ...diagnostic, mode: 'cloud-v2', reason: 'Supabase client configured (injected/override client).' };
    }
    return diagnostic;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured, envTick]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured, configDiagnostic, loading, session, user, profile, signUp, signIn, signInWithOtp, signOut, refreshProfile,
      passwordRecovery, resetPassword, updatePassword, deleteAccount,
    }),
    [configured, configDiagnostic, loading, session, user, profile, signUp, signIn, signInWithOtp, signOut, refreshProfile, passwordRecovery, resetPassword, updatePassword, deleteAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
