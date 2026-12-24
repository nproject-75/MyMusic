import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getSupabase } from '../lib/cloud/client';
import { getConfigDiagnostic, type ConfigDiagnostic } from '../lib/runtimeConfig';

export interface AuthUser {
  id: string;
  email?: string;
  /**
   * Server-controlled Supabase app_metadata. The public catalogue trusts
   * `app_metadata.role === 'owner'` (see migration 0001_init.sql); users
   * cannot set this themselves.
   */
  app_metadata?: { role?: unknown; [key: string]: unknown };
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
 * Architecture B auth surface: the owner's magic-link session only.
 * Visitors never sign in — the public catalogue is anonymous-readable.
 * (Friend accounts from architecture A — sign-up, passwords, profiles —
 * are archived on `archive/v2-friends-system` per docs/v2/salvage-map.md
 * and can extend this provider later without becoming mandatory.)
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
  /** Sends an email magic link (owner login from Settings). */
  signInWithOtp: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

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
    signInWithOtp?: (args: { email: string; options?: { emailRedirectTo?: string } }) => Promise<{ error: { message: string } | null }>;
    signOut: () => Promise<{ error: unknown }>;
  };
}

/**
 * Session context. Without env configuration it renders an inert,
 * signed-out state so the local app is completely unaffected.
 * `clientOverride` exists for tests.
 */
export function AuthProvider({
  children,
  clientOverride,
}: {
  children: ReactNode;
  clientOverride?: MinimalAuthClient | null;
}) {
  const supabase = clientOverride !== undefined ? clientOverride : getSupabase();
  // getSupabase() already resolves runtime (window.__MYMUSIC_ENV__) over
  // build-time env, so "configured" simply means a client exists.
  const configured = supabase !== null;
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [envTick, setEnvTick] = useState(0);
  const [loading, setLoading] = useState(Boolean(supabase));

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
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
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
  }, [supabase]);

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
    () => ({ configured, configDiagnostic, loading, session, user, signInWithOtp, signOut }),
    [configured, configDiagnostic, loading, session, user, signInWithOtp, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
