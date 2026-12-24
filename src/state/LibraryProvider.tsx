import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { db } from '../lib/db';
import { fromCloudTrackId, publicCloudRowToTrack, publicStorageUrl } from '../lib/cloud/adapter';
import {
  addTracksToPlaylist,
  deleteTrack,
  groupAlbums,
  groupArtists,
  mergeUnifiedTracks,
  recordPlay,
  restoreTrack,
  recentlyPlayedTracks,
  setFavoriteRef,
  toggleFavorite as toggleFavoriteRecord,
} from '../lib/library';
import { isCloudTrackRef } from '../lib/trackRef';
import type { AlbumGroup, ArtistGroup, PlayRecord, Playlist, Track } from '../types';
import { useCloudOptional } from './CloudProvider';
import { useUI } from './UIProvider';
import { useSettings } from './SettingsProvider';

interface LibraryContextValue {
  tracks: Track[];
  tracksById: Map<string, Track>;
  albums: AlbumGroup[];
  albumsById: Map<string, AlbumGroup>;
  artists: ArtistGroup[];
  artistsById: Map<string, ArtistGroup>;
  playlists: Playlist[];
  playlistsById: Map<string, Playlist>;
  plays: PlayRecord[];
  likedTracks: Track[];
  recent: { track: Track; playedAt: number }[];
  loading: boolean;
  totalDuration: number;
  isFavorite: (id: string) => boolean;
  toggleFavorite: (id: string) => Promise<void>;
  requestDeleteTrack: (id: string) => Promise<void>;
  addTracksToPlaylist: (playlistId: string, trackIds: string[]) => Promise<number>;
  logPlay: (id: string) => Promise<void>;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { toast, confirm } = useUI();
  const { settings } = useSettings();
  const rawTracks = useLiveQuery(() => db.tracks.toArray(), []);
  const rawPlaylists = useLiveQuery(() => db.playlists.toArray(), []);
  const rawPlays = useLiveQuery(() => db.plays.orderBy('playedAt').toArray(), []);
  const cloud = useCloudOptional();
  const favoriteRefs = useLiveQuery(() => db.favorites.toArray(), []);

  const cloudFavoriteRefs = useMemo(() => new Set((favoriteRefs ?? []).map((row) => row.ref)), [favoriteRefs]);
  const offlineRefs = useLiveQuery(() => db.offlineTracks.toArray(), []);
  const offlineRefSet = useMemo(() => new Set((offlineRefs ?? []).map((row) => row.ref)), [offlineRefs]);
  const storageBaseUrl = cloud?.client?.storageBaseUrl ?? null;
  const cloudTracks = useMemo(
    () =>
      (cloud?.publicRows ?? []).map((row) => {
        const track = publicCloudRowToTrack(row);
        return row.artwork_path && storageBaseUrl
          ? { ...track, artworkUrl: publicStorageUrl(storageBaseUrl, row.artwork_path) }
          : track;
      }),
    [cloud?.publicRows, storageBaseUrl],
  );

  // Unified library: on-device tracks + the cloud catalogue in one list,
  // deduped by fingerprint (the local blob wins so playback works
  // offline). Cloud rows are metadata only — audio is fetched lazily by
  // the player, never for listing.
  const tracks = useMemo(
    () => mergeUnifiedTracks(rawTracks ?? [], cloudTracks, cloudFavoriteRefs, offlineRefSet),
    [rawTracks, cloudTracks, cloudFavoriteRefs, offlineRefSet],
  );

  const tracksById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);

  const albums = useMemo(() => {
    const groups = groupAlbums(tracks);
    return groups.sort((a, b) => b.addedAt - a.addedAt);
  }, [tracks]);

  const albumsById = useMemo(() => new Map(albums.map((album) => [album.id, album])), [albums]);

  const artists = useMemo(() => groupArtists(tracks, albums), [tracks, albums]);
  const artistsById = useMemo(() => new Map(artists.map((artist) => [artist.id, artist])), [artists]);

  const playlists = useMemo(() => {
    if (!rawPlaylists) return [];
    return [...rawPlaylists].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [rawPlaylists]);
  const playlistsById = useMemo(() => new Map(playlists.map((playlist) => [playlist.id, playlist])), [playlists]);

  const plays = useMemo(() => rawPlays ?? [], [rawPlays]);
  const likedTracks = useMemo(() => tracks.filter((track) => track.favorite), [tracks]);
  const recent = useMemo(() => recentlyPlayedTracks(tracks, plays, 100), [tracks, plays]);
  const totalDuration = useMemo(() => tracks.reduce((sum, track) => sum + track.duration, 0), [tracks]);

  const isFavorite = useCallback(
    (id: string) => Boolean(tracksById.get(id)?.favorite) || cloudFavoriteRefs.has(id),
    [tracksById, cloudFavoriteRefs],
  );

  const toggleFavorite = useCallback(async (id: string) => {
    try {
      // Cloud songs have no local row to flag; their likes live in the
      // device-local favorites table keyed by ref.
      if (isCloudTrackRef(id)) {
        await setFavoriteRef(id, !isFavorite(id));
        return;
      }
      await toggleFavoriteRecord(id);
    } catch {
      toast({ variant: 'error', title: 'Could not update favourites', description: 'The song may have been deleted.' });
    }
  }, [toast, isFavorite]);

  const requestDeleteTrack = useCallback(
    async (id: string) => {
      // Cloud songs are removed from the shared catalogue, not this
      // device. Owner-only; the row lookup also covers deduped entries
      // when called with their `cloudRef`.
      if (isCloudTrackRef(id)) {
        const uuid = fromCloudTrackId(id);
        const row = uuid ? cloud?.publicRows.find((entry) => entry.id === uuid) : undefined;
        if (!cloud?.isOwner || !row) {
          toast({ variant: 'error', title: 'Only the library owner can delete cloud songs' });
          return;
        }
        const confirmed = await confirm({
          title: 'Delete cloud song?',
          description: `“${row.title}” will be removed from the cloud library for everyone, including its audio file. This cannot be undone.`,
          confirmLabel: 'Delete from cloud',
          tone: 'danger',
        });
        if (!confirmed) return;
        try {
          const result = await cloud.deletePublicTrack(row);
          toast(
            result.failedPaths.length > 0
              ? {
                  variant: 'error',
                  title: 'Song removed, files left behind',
                  description: 'The catalogue entry is gone, but some storage files could not be removed. You can retry deleting the song entry to clean up.',
                }
              : { variant: 'success', title: 'Cloud song deleted', description: `“${row.title}” was removed from the cloud library.` },
          );
        } catch (error) {
          toast({
            variant: 'error',
            title: 'Cloud song could not be deleted',
            description: error instanceof Error ? error.message : 'Please try again.',
          });
        }
        return;
      }
      const track = tracksById.get(id);
      if (!track) return;
      if (settings.confirmBeforeDelete) {
        const confirmed = await confirm({
          title: `Delete “${track.title}”?`,
          description: `The audio file will be removed from this browser, along with its playlists and play history. Your original file on disk is not affected.`,
          confirmLabel: 'Delete song',
          tone: 'danger',
        });
        if (!confirmed) return;
      }
      const snapshot = await deleteTrack(id);
      if (!snapshot) {
        toast({ variant: 'error', title: 'Could not delete this song' });
        return;
      }
      toast({
        title: 'Song deleted',
        description: `“${track.title}” was removed from your library.`,
        action: {
          label: 'Undo',
          onClick: () => {
            void restoreTrack(snapshot).then(
              () => toast({ variant: 'success', title: 'Song restored', description: `“${track.title}” is back in your library.` }),
              () => toast({ variant: 'error', title: 'Could not restore the song' }),
            );
          },
        },
      });
    },
    [confirm, settings.confirmBeforeDelete, toast, tracksById, cloud],
  );

  const addTracksToPlaylistAction = useCallback(
    async (playlistId: string, trackIds: string[]) => {
      const playlist = playlistsById.get(playlistId);
      try {
        const added = await addTracksToPlaylist(playlistId, trackIds);
        if (added === 0) {
          toast({
            title: 'Already in this playlist',
            description: `${trackIds.length === 1 ? 'That song is' : 'Those songs are'} already in “${playlist?.name ?? 'the playlist'}”.`,
          });
        } else {
          toast({
            variant: 'success',
            title: `Added to “${playlist?.name ?? 'playlist'}”`,
            description: `${added} ${added === 1 ? 'song' : 'songs'} added.`,
          });
        }
        return added;
      } catch {
        toast({ variant: 'error', title: 'Could not update the playlist' });
        return 0;
      }
    },
    [playlistsById, toast],
  );

  const logPlay = useCallback(async (id: string) => {
    try {
      await recordPlay(id);
    } catch {
      /* history is non-critical */
    }
  }, []);

  const value = useMemo<LibraryContextValue>(
    () => ({
      tracks,
      tracksById,
      albums,
      albumsById,
      artists,
      artistsById,
      playlists,
      playlistsById,
      plays,
      likedTracks,
      recent,
      loading: rawTracks === undefined || rawPlaylists === undefined,
      totalDuration,
      isFavorite,
      toggleFavorite,
      requestDeleteTrack,
      addTracksToPlaylist: addTracksToPlaylistAction,
      logPlay,
    }),
    [
      tracks,
      tracksById,
      albums,
      albumsById,
      artists,
      artistsById,
      playlists,
      playlistsById,
      plays,
      likedTracks,
      recent,
      rawTracks,
      rawPlaylists,
      totalDuration,
      isFavorite,
      toggleFavorite,
      requestDeleteTrack,
      addTracksToPlaylistAction,
      logPlay,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary must be used inside LibraryProvider');
  return context;
}
