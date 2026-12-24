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
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { runSyncCycle } from '../lib/cloud/syncLocal';
import { useAuthOptional } from './AuthProvider';
import { useCloudOptional } from './CloudProvider';
import { useUI } from './UIProvider';

/**
 * Sync lifecycle for OPTIONAL friend accounts (migration 0002 tables).
 * Dexie stays the local source of truth; this provider only decides
 * WHEN cycles run:
 *   - first sign-in for a user: full merge + "Synced X likes, Y playlists"
 *     toast (non-destructive union/LWW — see syncEngine);
 *   - 2s-debounced push after local mutations (dirty queue changes);
 *   - pull on window focus / visibility return, on `online`, and every
 *     5 minutes;
 *   - manual "Sync now" (also works while paused — explicit user action);
 *   - pause toggle, persisted on this device.
 * Signed out: completely inert — local data untouched, cloud rows
 * preserved, and the dirty queue simply waits for the next sign-in.
 * Failures are silent (queue retained, badge shows "will sync").
 */

interface SyncContextValue {
  lastSyncedAt: number | null;
  pendingCount: number;
  syncing: boolean;
  paused: boolean;
  isOffline: boolean;
  syncNow: () => Promise<void>;
  setPaused: (paused: boolean) => void;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync must be used within SyncProvider');
  return ctx;
}

export function useSyncOptional(): SyncContextValue | null {
  return useContext(SyncContext);
}

const STORAGE_KEY = 'mymusic-sync-state';
const PULL_INTERVAL_MS = 5 * 60 * 1000;
const PUSH_DEBOUNCE_MS = 2000;

interface PersistedSyncState {
  paused?: boolean;
  lastSyncedAt?: number | null;
}

function loadPersisted(): Required<PersistedSyncState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedSyncState;
      return {
        paused: parsed.paused === true,
        lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : null,
      };
    }
  } catch {
    /* corrupted storage: fall through to defaults */
  }
  return { paused: false, lastSyncedAt: null };
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const auth = useAuthOptional();
  const cloud = useCloudOptional();
  const { toast } = useUI();
  const client = cloud?.client ?? null;
  const userId = auth?.user?.id ?? null;

  const [persisted, setPersisted] = useState(loadPersisted);
  const [syncing, setSyncing] = useState(false);
  const [isOffline, setIsOffline] = useState(
    () => typeof navigator !== 'undefined' && !navigator.onLine,
  );
  const syncingRef = useRef(false);
  const prevUserIdRef = useRef<string | null>(null);

  const pendingCount = useLiveQuery(() => db.syncQueue.count(), [], 0);

  const persist = useCallback((patch: PersistedSyncState) => {
    setPersisted((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* private mode: state still works in-memory */
      }
      return next;
    });
  }, []);

  const setPaused = useCallback(
    (paused: boolean) => persist({ paused }),
    [persist],
  );

  const runCycle = useCallback(
    async (reason: 'first-login' | 'debounce' | 'focus' | 'online' | 'interval' | 'manual') => {
      if (!client || !userId || syncingRef.current) return;
      if (persisted.paused && reason !== 'manual') return;
      syncingRef.current = true;
      setSyncing(true);
      try {
        const result = await runSyncCycle(client, userId);
        persist({ lastSyncedAt: Date.now() });
        if (reason === 'first-login') {
          toast({ title: `Synced ${result.likes} likes, ${result.playlists} playlists` });
        }
      } catch {
        // Offline or transient failure: queue is retained and the next
        // trigger (debounce/focus/online/interval) retries silently.
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [client, userId, persisted.paused, persist, toast],
  );

  // First sign-in for a user: full non-destructive merge.
  useEffect(() => {
    const previous = prevUserIdRef.current;
    prevUserIdRef.current = userId;
    if (userId && userId !== previous) {
      void runCycle('first-login');
    }
  }, [userId, runCycle]);

  // Debounced push: 2s after the dirty queue changes.
  useEffect(() => {
    if (!userId || persisted.paused || isOffline || pendingCount === 0) return;
    const timer = window.setTimeout(() => void runCycle('debounce'), PUSH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [pendingCount, userId, persisted.paused, isOffline, runCycle]);

  // Pull triggers + online/offline tracking.
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      void runCycle('online');
    };
    const onOffline = () => setIsOffline(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void runCycle('focus');
    };
    const onFocus = () => void runCycle('focus');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runCycle]);

  // Periodic pull every 5 minutes.
  useEffect(() => {
    if (!userId) return;
    const iv = window.setInterval(() => void runCycle('interval'), PULL_INTERVAL_MS);
    return () => window.clearInterval(iv);
  }, [userId, runCycle]);

  const value = useMemo<SyncContextValue>(
    () => ({
      lastSyncedAt: persisted.lastSyncedAt,
      pendingCount: pendingCount ?? 0,
      syncing,
      paused: persisted.paused,
      isOffline,
      syncNow: () => runCycle('manual'),
      setPaused,
    }),
    [persisted.lastSyncedAt, persisted.paused, pendingCount, syncing, isOffline, runCycle, setPaused],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
