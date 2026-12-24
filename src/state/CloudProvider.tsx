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
import { cloudRowToTrack, fromCloudTrackId, toCloudTrackId } from '../lib/cloud/adapter';
import { SignedUrlCache } from '../lib/cloud/signedUrlCache';
import { getPlaybackUrl } from '../lib/cloud/streamingService';
import {
  listMyFavoriteTrackIds,
  listMyTracks,
  listSharedWithMe,
  logCloudPlay as logPlayRequest,
  setCloudFavorite,
} from '../lib/cloud/sharingService';
import type { CloudClient, CloudTrackRow, SharedTrackRow } from '../lib/cloud/types';
import type { Track } from '../types';
import { useAuthOptional, type AuthSession } from './AuthProvider';

interface CloudContextValue {
  /** True once a session lookup has settled (signed-out counts as ready). */
  ready: boolean;
  /** True when a complete Supabase URL + anon-key config resolved to a client. */
  isCloudEnabled: boolean;
  /** Current auth session, or null while signed out / in offline mode. */
  session: AuthSession | null;
  /**
   * True only when the signed-in user matches the optionally configured
   * VITE_SUPABASE_OWNER_USER_ID. This is a UI hint and fails closed when
   * unset; Postgres RLS remains the authorization boundary.
   */
  isOwner: boolean;
  client: CloudClient | null;
  ownRows: CloudTrackRow[];
  sharedRows: SharedTrackRow[];
  /** Adapted V1 tracks (local + cloud merged by the player). */
  tracksById: Map<string, Track>;
  favoriteIds: Set<string>;
  refresh: () => Promise<void>;
  resolvePlaybackUrl: (cloudTrackUuid: string) => Promise<{ url: string; expiresAt: number }>;
  invalidatePlayback: (cloudTrackUuid: string) => void;
  logCloudPlay: (cloudTrackUuid: string, seconds: number) => void;
  toggleFavorite: (cloudUuid: string) => Promise<void>;
}

const CloudContext = createContext<CloudContextValue | null>(null);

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
  const isOwner = Boolean(
    sessionUserId && configuredOwnerUserId && sessionUserId === configuredOwnerUserId,
  );

  const [ownRows, setOwnRows] = useState<CloudTrackRow[]>([]);
  const [sharedRows, setSharedRows] = useState<SharedTrackRow[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  const urlCacheRef = useRef(new SignedUrlCache());
  const rowsByUuidRef = useRef(new Map<string, CloudTrackRow>());

  const refresh = useCallback(async () => {
    if (!client || !userId) {
      setOwnRows([]);
      setSharedRows([]);
      setFavoriteIds(new Set());
      rowsByUuidRef.current.clear();
      setReady(true);
      return;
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
  }, [client, userId]);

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
    return map;
  }, [ownRows, sharedRows, favoriteIds]);

  const resolvePlaybackUrl = useCallback(
    async (cloudTrackUuid: string) => {
      if (!client) throw new Error('Cloud features are not configured.');
      const row = rowsByUuidRef.current.get(cloudTrackUuid);
      if (!row) {
        throw new Error('This song is no longer available to play. It may have been unshared or deleted.');
      }
      return getPlaybackUrl(client, urlCacheRef.current, cloudTrackUuid, row.storage_path);
    },
    [client],
  );

  const invalidatePlayback = useCallback((cloudTrackUuid: string) => {
    urlCacheRef.current.invalidate(cloudTrackUuid);
  }, []);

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
      ownRows,
      sharedRows,
      tracksById,
      favoriteIds,
      refresh,
      resolvePlaybackUrl,
      invalidatePlayback,
      logCloudPlay,
      toggleFavorite,
    }),
    [ready, isCloudEnabled, session, isOwner, client, ownRows, sharedRows, tracksById, favoriteIds, refresh, resolvePlaybackUrl, invalidatePlayback, logCloudPlay, toggleFavorite],
  );

  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}
