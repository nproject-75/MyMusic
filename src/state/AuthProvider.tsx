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
import { validateUsername } from '../lib/cloud/username';
import type { FriendProfile } from '../lib/cloud/types';
import { getMyProfile } from '../lib/cloud/profileService';
import type { CloudClient } from '../lib/cloud/types';

export interface AuthUser {
  id: string;
  email?: string;
}

interface AuthContextValue {
  configured: boolean;
  /** True while the initial session lookup is running. */
  loading: boolean;
  user: AuthUser | null;
  profile: FriendProfile | null;
  signUp: (args: { email: string; password: string; username: string; displayName: string }) => Promise<{ needsEmailConfirmation: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** True between a PASSWORD_RECOVERY event and completing the reset. */
  passwordRecovery: boolean;
  /** Sends the recovery email (link lands on /update-password). */
  resetPassword: (email: string) => Promise<void>;
  /** Sets a new password for the recovery (or signed-in) session. */
  updatePassword: (newPassword: string) => Promise<void>;
  /** Deletes the caller's own account via delete_my_account() RPC. */
  deleteAccount: () => Promise<void>;
}

export const MIN_PASSWORD_LENGTH = 6;

const AuthContext = createContext<AuthContextValue | null>(null);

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
    getSession: () => Promise<{ data: { session: { user: AuthUser } | null } }>;
    onAuthStateChange: (
      cb: (event: string, session: { user: AuthUser } | null) => void,
    ) => { data: { subscription: { unsubscribe: () => void } } };
    signUp: (args: unknown) => Promise<{ data: { session: unknown }; error: { message: string } | null }>;
    signInWithPassword: (args: { email: string; password: string }) => Promise<{ error: { message: string } | null }>;
    signOut: () => Promise<{ error: unknown }>;
    resetPasswordForEmail?: (email: string, opts?: { redirectTo?: string }) => Promise<{ error: { message: string } | null }>;
    updateUser?: (attrs: { password: string }) => Promise<{ error: { message: string } | null }>;
  };
}

/**
 * Session context. Without env configuration it renders an inert,
 * signed-out state so the local V1 app is completely unaffected.
 * `clientOverride` exists for tests.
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
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [profile, setProfile] = useState<FriendProfile | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const cloudRef = useRef<CloudClient | null>(cloudClientOverride ?? null);

  const refreshProfile = useCallback(async () => {
    if (!supabase || !user) {
      setProfile(null);
      return;
    }
    if (!cloudRef.current) {
      try {
        const { getCloudClient } = await import('../lib/cloud/client');
        cloudRef.current = getCloudClient();
      } catch {
        cloudRef.current = null;
      }
    }
    if (!cloudRef.current) return;
    try {
      setProfile(await getMyProfile(cloudRef.current, user.id));
    } catch {
      setProfile(null);
    }
  }, [supabase, user]);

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
        setUser(data.session?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      setUser(session?.user ?? null);
      setLoading(false);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    setProfile(null);
    if (user) void refreshProfile();
    // refreshProfile is memoised on user; run when the user changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const signUp = useCallback<AuthContextValue['signUp']>(
    async ({ email, password, username, displayName }) => {
      if (!supabase) throw new Error('Cloud features are not configured.');
      const problem = validateUsername(username);
      if (problem) throw new Error(problem);
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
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
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
    },
    [supabase],
  );

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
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
    if (!cloudRef.current) {
      try {
        const { getCloudClient } = await import('../lib/cloud/client');
        cloudRef.current = getCloudClient();
      } catch {
        cloudRef.current = null;
      }
    }
    if (!cloudRef.current) throw new Error('Cloud features are not configured.');
    const { error } = await cloudRef.current.rpc('delete_my_account', {});
    if (error) {
      throw new Error(
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Account could not be deleted.',
      );
    }
    // The auth user is gone server-side; clear the local session too.
    await supabase.auth.signOut().catch(() => undefined);
    setUser(null);
    setPasswordRecovery(false);
    setProfile(null);
  }, [supabase]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured, loading, user, profile, signUp, signIn, signOut, refreshProfile,
      passwordRecovery, resetPassword, updatePassword, deleteAccount,
    }),
    [configured, loading, user, profile, signUp, signIn, signOut, refreshProfile, passwordRecovery, resetPassword, updatePassword, deleteAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
