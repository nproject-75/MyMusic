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
import { cloudRowToTrack, fromCloudTrackId, publicCloudRowToTrack, publicStorageUrl, toCloudTrackId } from '../lib/cloud/adapter';
import { SignedUrlCache } from '../lib/cloud/signedUrlCache';
import { getPlaybackUrl } from '../lib/cloud/streamingService';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { deletePublicCloudTrack } from '../lib/cloud/publicUploadService';
import {
  listMyFavoriteTrackIds,
  listMyTracks,
  listPublicCloudTracks,
  listSharedWithMe,
  logCloudPlay as logPlayRequest,
  setCloudFavorite,
} from '../lib/cloud/sharingService';
import type { CloudClient, CloudTrackRow, PublicCloudTrackRow, SharedTrackRow } from '../lib/cloud/types';
import type { Track } from '../types';
import { useAuthOptional, type AuthSession } from './AuthProvider';

/** Fetch state of the owner-public catalogue (drives skeletons + offline banner). */
export type PublicCloudStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CloudContextValue {
  /** True once a session lookup has settled (signed-out counts as ready). */
  ready: boolean;
  /** True when a complete Supabase URL + anon-key config resolved to a client. */
  isCloudEnabled: boolean;
  /** Current auth session, or null while signed out / in offline mode. */
  session: AuthSession | null;
  /**
   * True when the session JWT carries app_metadata.role = 'owner' (the
   * claim migration 0001_init.sql trusts), or — as a legacy fallback —
   * when the user matches VITE_SUPABASE_OWNER_USER_ID. UI hint only;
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
  ownRows: CloudTrackRow[];
  sharedRows: SharedTrackRow[];
  /** Adapted V1 tracks (local + cloud merged by the player). */
  tracksById: Map<string, Track>;
  favoriteIds: Set<string>;
  /**
   * Refetch the cloud lists (in-memory rows are kept until fresh data
   * lands; concurrent calls share one in-flight request). Resolves true
   * when the public catalogue fetch succeeded, false when cloud is
   * unreachable — never rejects, so the local library can't be broken
   * by a cloud outage.
   */
  refresh: () => Promise<boolean>;
  resolvePlaybackUrl: (cloudTrackUuid: string) => Promise<{ url: string; expiresAt: number }>;
  invalidatePlayback: (cloudTrackUuid: string) => void;
  logCloudPlay: (cloudTrackUuid: string, seconds: number) => void;
  toggleFavorite: (cloudUuid: string) => Promise<void>;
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

export function CloudProvider({ children }: { children: ReactNode }) {
  const auth = useAuthOptional();
  const userId = auth?.user?.id ?? null;
  const clientRef = useRef<CloudClient | null | undefined>(undefined);
  if (clientRef.current === undefined) {
    try {
      clientRef.current = getCloudClient();
    } catch {
      clientRef.current = null;
    }
  }
  const client = clientRef.current;
  const session = auth?.session ?? null;
  const sessionUserId = session?.user.id ?? auth?.user?.id ?? null;
  const isCloudEnabled = auth ? auth.configured : client !== null;
  const configuredOwnerUserId =
    typeof import.meta.env.VITE_SUPABASE_OWNER_USER_ID === 'string'
      ? import.meta.env.VITE_SUPABASE_OWNER_USER_ID.trim()
      : '';
  const isOwner =
    session?.user.app_metadata?.role === 'owner' ||
    Boolean(sessionUserId && configuredOwnerUserId && sessionUserId === configuredOwnerUserId);

  const [publicRows, setPublicRows] = useState<PublicCloudTrackRow[]>([]);
  const [publicStatus, setPublicStatus] = useState<PublicCloudStatus>('idle');
  const [publicError, setPublicError] = useState<string | null>(null);
  const [ownRows, setOwnRows] = useState<CloudTrackRow[]>([]);
  const [sharedRows, setSharedRows] = useState<SharedTrackRow[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  const urlCacheRef = useRef(new SignedUrlCache());
  const rowsByUuidRef = useRef(new Map<string, CloudTrackRow>());
  const publicRowsByUuidRef = useRef(new Map<string, PublicCloudTrackRow>());

  const runRefresh = useCallback(async (): Promise<boolean> => {
    if (!client) {
      setPublicStatus('idle');
      setPublicError(null);
      setPublicRows([]);
      setOwnRows([]);
      setSharedRows([]);
      setFavoriteIds(new Set());
      rowsByUuidRef.current.clear();
      publicRowsByUuidRef.current.clear();
      setReady(true);
      return true;
    }
    // Owner-public catalogue: readable by anon visitors (no login prompt),
    // so it loads whether or not anyone is signed in. A missing table on
    // older projects must never break the signed-in lists below, and a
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
    if (!userId) {
      setOwnRows([]);
      setSharedRows([]);
      setFavoriteIds(new Set());
      rowsByUuidRef.current.clear();
      setReady(true);
      return publicOk;
    }
    try {
      const [own, shared, favorites] = await Promise.all([
        listMyTracks(client, userId),
        listSharedWithMe(client),
        listMyFavoriteTrackIds(client, userId),
      ]);
      setOwnRows(own);
      setSharedRows(shared);
      setFavoriteIds(favorites);
      const map = new Map<string, CloudTrackRow>();
      for (const row of own) map.set(row.id, row);
      for (const row of shared) map.set(row.id, row);
      rowsByUuidRef.current = map;
    } catch {
      // Cloud lists failing must never break the local library.
      setOwnRows([]);
      setSharedRows([]);
    } finally {
      setReady(true);
    }
    return publicOk;
  }, [client, userId]);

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
    urlCacheRef.current.clear();
    setReady(false);
    void refresh();
  }, [refresh]);

  const tracksById = useMemo(() => {
    const map = new Map<string, Track>();
    for (const row of ownRows) {
      map.set(row.id, cloudRowToTrack(row, { favorite: favoriteIds.has(row.id) }));
      map.set(toCloudTrackId(row.id), cloudRowToTrack(row, { favorite: favoriteIds.has(row.id) }));
    }
    for (const row of sharedRows) {
      const track = cloudRowToTrack(row, { favorite: favoriteIds.has(row.id) });
      map.set(row.id, track);
      map.set(toCloudTrackId(row.id), track);
    }
    // Public catalogue rows join the same player-ready map (read-only for
    // visitors). Signed-in own/shared rows win on any id collision.
    for (const row of publicRows) {
      const track = publicCloudRowToTrack(row);
      if (!map.has(row.id) && !map.has(track.id)) {
        map.set(row.id, track);
        map.set(track.id, track);
      }
    }
    return map;
  }, [ownRows, sharedRows, favoriteIds, publicRows]);

  const resolvePlaybackUrl = useCallback(
    async (cloudTrackUuid: string) => {
      if (!client) throw new Error('Cloud features are not configured.');
      const row = rowsByUuidRef.current.get(cloudTrackUuid);
      if (row) {
        return getPlaybackUrl(client, urlCacheRef.current, cloudTrackUuid, row.storage_path);
      }
      // Owner-public rows live in the public-read bucket: stream them
      // directly (no signed URL, no session needed for visitors).
      const publicRow = publicRowsByUuidRef.current.get(cloudTrackUuid);
      if (publicRow) {
        return {
          url: publicStorageUrl(client.storageBaseUrl, publicRow.storage_path),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        };
      }
      throw new Error('This song is no longer available to play. It may have been unshared or deleted.');
    },
    [client],
  );

  const invalidatePlayback = useCallback((cloudTrackUuid: string) => {
    urlCacheRef.current.invalidate(cloudTrackUuid);
  }, []);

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
      invalidatePlayback(row.id);
      await refresh();
      return result;
    },
    [client, isOwner, invalidatePlayback, refresh],
  );

  const logCloudPlay = useCallback(
    (cloudTrackUuid: string, seconds: number) => {
      if (!client) return;
      void logPlayRequest(client, cloudTrackUuid, seconds);
    },
    [client],
  );

  const toggleFavorite = useCallback(
    async (cloudUuid: string) => {
      if (!client) return;
      const uuid = fromCloudTrackId(cloudUuid) ?? cloudUuid;
      const next = !favoriteIds.has(uuid);
      setFavoriteIds((prev) => {
        const copy = new Set(prev);
        if (next) copy.add(uuid);
        else copy.delete(uuid);
        return copy;
      });
      try {
        await setCloudFavorite(client, uuid, next);
      } catch {
        setFavoriteIds((prev) => {
          const copy = new Set(prev);
          if (next) copy.delete(uuid);
          else copy.add(uuid);
          return copy;
        });
        throw new Error('Favorite could not be saved.');
      }
    },
    [client, favoriteIds],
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
      ownRows,
      sharedRows,
      tracksById,
      favoriteIds,
      refresh,
      resolvePlaybackUrl,
      invalidatePlayback,
      logCloudPlay,
      toggleFavorite,
      deletePublicTrack,
    }),
    [ready, isCloudEnabled, session, isOwner, client, publicRows, publicStatus, publicError, ownRows, sharedRows, tracksById, favoriteIds, refresh, resolvePlaybackUrl, invalidatePlayback, logCloudPlay, toggleFavorite, deletePublicTrack],
  );

  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}
