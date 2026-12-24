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
import { getCloudClient } from '../lib/cloud/client';
import { publicStorageUrl } from '../lib/cloud/adapter';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { listPublicCloudTracks } from '../lib/cloud/publicCatalogueService';
import { deletePublicCloudTrack } from '../lib/cloud/publicUploadService';
import type { CloudClient, PublicCloudTrackRow } from '../lib/cloud/types';
import { useAuthOptional, type AuthSession } from './AuthProvider';

/** Fetch state of the owner-public catalogue (drives skeletons + offline banner). */
export type PublicCloudStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Architecture B cloud state: the owner-public catalogue, readable by
 * anonymous visitors and writable only by the owner. There are no
 * per-user cloud libraries here — likes/playlists for cloud songs are
 * device-local (LibraryProvider), and local imports never leave the
 * device. Friend accounts (architecture A) may be added later without
 * changing this contract's anonymous-read behaviour.
 */
export interface CloudContextValue {
  /** True once a session lookup has settled (signed-out counts as ready). */
  ready: boolean;
  /** True when a complete Supabase URL + anon-key config resolved to a client. */
  isCloudEnabled: boolean;
  /** Current auth session, or null while signed out / in offline mode. */
  session: AuthSession | null;
  /**
   * True ONLY when the session JWT carries app_metadata.role = 'owner'
   * (the claim migration 0001_init.sql trusts). Fail-closed: user_metadata
   * claims, email addresses and env vars never grant owner. UI hint only;
   * Postgres RLS remains the authorization boundary.
   */
  isOwner: boolean;
  client: CloudClient | null;
  /** Owner-public catalogue rows; loaded read-only for visitors too. */
  publicRows: PublicCloudTrackRow[];
  /**
   * 'idle' when cloud is not configured, 'loading' during the first fetch,
   * 'ready' after a successful fetch, 'error' when the catalogue could not
   * be reached (the local library keeps working; UI shows a banner).
   */
  publicStatus: PublicCloudStatus;
  /** Human-readable reason the last catalogue fetch failed, or null. */
  publicError: string | null;
  /**
   * Refetch the public catalogue (in-memory rows are kept until fresh
   * data lands; concurrent calls share one in-flight request). Resolves
   * true when the fetch succeeded, false when cloud is unreachable —
   * never rejects, so the local library can't be broken by a cloud outage.
   */
  refresh: () => Promise<boolean>;
  /**
   * Direct public-bucket streaming URL for a catalogue song — no session
   * or signed URL needed, and the URL does not expire.
   */
  resolvePlaybackUrl: (cloudTrackUuid: string) => Promise<{ url: string; expiresAt: number }>;
  /** Owner-only: delete a public catalogue row + its storage objects. */
  deletePublicTrack: (row: PublicCloudTrackRow) => Promise<{ removedPaths: string[]; failedPaths: string[] }>;
}

export const CloudContext = createContext<CloudContextValue | null>(null);

export function useCloudOptional(): CloudContextValue | null {
  return useContext(CloudContext);
}

export function useCloud(): CloudContextValue {
  const ctx = useContext(CloudContext);
  if (!ctx) throw new Error('useCloud must be used within CloudProvider');
  return ctx;
}

export function CloudProvider({
  children,
  clientOverride,
}: {
  children: ReactNode;
  /** Test seam (mirrors AuthProvider.clientOverride): inject a fake
   *  CloudClient instead of resolving the real Supabase client. */
  clientOverride?: CloudClient | null;
}) {
  const auth = useAuthOptional();
  const clientRef = useRef<CloudClient | null | undefined>(undefined);
  if (clientRef.current === undefined) {
    if (clientOverride !== undefined) {
      clientRef.current = clientOverride;
    } else {
      try {
        clientRef.current = getCloudClient();
      } catch {
        clientRef.current = null;
      }
    }
  }
  const client = clientRef.current;
  const session = auth?.session ?? null;
  const isCloudEnabled = auth ? auth.configured : client !== null;
  // Fail-closed owner detection: ONLY the server-set app_metadata claim
  // counts. user_metadata is user-editable and must never grant owner.
  const isOwner = session?.user.app_metadata?.role === 'owner';

  const [publicRows, setPublicRows] = useState<PublicCloudTrackRow[]>([]);
  const [publicStatus, setPublicStatus] = useState<PublicCloudStatus>('idle');
  const [publicError, setPublicError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const publicRowsByUuidRef = useRef(new Map<string, PublicCloudTrackRow>());

  const runRefresh = useCallback(async (): Promise<boolean> => {
    if (!client) {
      setPublicStatus('idle');
      setPublicError(null);
      setPublicRows([]);
      publicRowsByUuidRef.current.clear();
      setReady(true);
      return true;
    }
    // Owner-public catalogue: readable by anon visitors (no login
    // prompt), so it loads whether or not anyone is signed in. A
    // blackholed network must not leave `ready` pending forever.
    setPublicStatus('loading');
    let publicTimer: ReturnType<typeof setTimeout> | undefined;
    let publicOk = false;
    let publicFailure: unknown = null;
    const publicWithTimeout = await Promise.race([
      listPublicCloudTracks(client)
        .then((rows) => {
          publicOk = true;
          return rows;
        })
        .catch((error: unknown) => {
          publicFailure = error;
          return [] as PublicCloudTrackRow[];
        }),
      new Promise<PublicCloudTrackRow[]>((resolve) => {
        publicTimer = setTimeout(() => resolve([]), 3000);
      }),
    ]);
    if (publicTimer) clearTimeout(publicTimer);
    // A failed/timed-out fetch empties the catalogue but must surface as
    // 'error' so the UI can show its offline banner instead of a silently
    // empty cloud library. The local library is unaffected either way.
    setPublicStatus(publicOk ? 'ready' : 'error');
    setPublicError(
      publicOk
        ? null
        : humanizeSupabaseError(publicFailure ?? new Error('Request timed out'), {
            fallback: 'The cloud library couldn’t be loaded. Please try again.',
          }),
    );
    setPublicRows(publicWithTimeout);
    publicRowsByUuidRef.current = new Map(publicWithTimeout.map((row) => [row.id, row]));
    setReady(true);
    return publicOk;
  }, [client]);

  // Rate-limit friendly: concurrent refreshes (banner retry + manual
  // button + post-upload) share a single in-flight request.
  const refreshInFlightRef = useRef<Promise<boolean> | null>(null);
  const refresh = useCallback((): Promise<boolean> => {
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const promise = runRefresh().finally(() => {
      refreshInFlightRef.current = null;
    });
    refreshInFlightRef.current = promise;
    return promise;
  }, [runRefresh]);

  useEffect(() => {
    setReady(false);
    void refresh();
  }, [refresh]);

  const resolvePlaybackUrl = useCallback(
    async (cloudTrackUuid: string) => {
      if (!client) throw new Error('Cloud features are not configured.');
      // Owner-public rows live in the public-read bucket: stream them
      // directly (no signed URL, no session needed for visitors).
      const publicRow = publicRowsByUuidRef.current.get(cloudTrackUuid);
      if (publicRow) {
        return {
          url: publicStorageUrl(client.storageBaseUrl, publicRow.storage_path),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        };
      }
      throw new Error('This song is no longer available to play. It may have been deleted from the cloud library.');
    },
    [client],
  );

  const deletePublicTrack = useCallback(
    async (row: PublicCloudTrackRow) => {
      if (!client) throw new Error('Cloud features are not configured.');
      if (!isOwner) throw new Error('Only the library owner can delete cloud songs.');
      let result: Awaited<ReturnType<typeof deletePublicCloudTrack>>;
      try {
        result = await deletePublicCloudTrack(client, row);
      } catch (error) {
        throw new Error(
          humanizeSupabaseError(error, { fallback: 'The cloud song could not be deleted. Please try again.' }),
        );
      }
      await refresh();
      return result;
    },
    [client, isOwner, refresh],
  );

  const value = useMemo<CloudContextValue>(
    () => ({
      ready,
      isCloudEnabled,
      session,
      isOwner,
      client,
      publicRows,
      publicStatus,
      publicError,
      refresh,
      resolvePlaybackUrl,
      deletePublicTrack,
    }),
    [ready, isCloudEnabled, session, isOwner, client, publicRows, publicStatus, publicError, refresh, resolvePlaybackUrl, deletePublicTrack],
  );

  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}
