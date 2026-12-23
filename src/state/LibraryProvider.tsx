import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { db } from '../lib/db';
import {
  addTracksToPlaylist,
  deleteTrack,
  groupAlbums,
  groupArtists,
  recordPlay,
  restoreTrack,
  recentlyPlayedTracks,
  toggleFavorite as toggleFavoriteRecord,
} from '../lib/library';
import type { AlbumGroup, ArtistGroup, PlayRecord, Playlist, Track } from '../types';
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

  const tracks = useMemo(() => {
    if (!rawTracks) return [];
    return [...rawTracks].sort((a, b) => b.addedAt - a.addedAt);
  }, [rawTracks]);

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

  const isFavorite = useCallback((id: string) => Boolean(tracksById.get(id)?.favorite), [tracksById]);

  const toggleFavorite = useCallback(async (id: string) => {
    try {
      await toggleFavoriteRecord(id);
    } catch {
      toast({ variant: 'error', title: 'Could not update favourites', description: 'The song may have been deleted.' });
    }
  }, [toast]);

  const requestDeleteTrack = useCallback(
    async (id: string) => {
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
    [confirm, settings.confirmBeforeDelete, toast, tracksById],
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
