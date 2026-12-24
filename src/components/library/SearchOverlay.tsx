import { ArrowDown, ArrowUp, CornerDownLeft, Disc3, ListMusic, Music4, Search, User, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { searchTracks } from '../../lib/library';
import { artistPath, playlistPath } from '../../lib/routes';
import { cn } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { usePlayer } from '../../state/PlayerProvider';
import { useUI } from '../../state/UIProvider';
import type { AlbumGroup, ArtistGroup, Playlist, Track } from '../../types';
import { Artwork } from '../ui/Artwork';

type ResultItem =
  | { kind: 'song'; id: string; track: Track }
  | { kind: 'album'; id: string; album: AlbumGroup }
  | { kind: 'artist'; id: string; artist: ArtistGroup }
  | { kind: 'playlist'; id: string; playlist: Playlist };

export function SearchOverlay() {
  const { searchOpen, closeSearch } = useUI();
  const { tracks, albums, artists, playlists, recent } = useLibrary();
  const player = usePlayer();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!searchOpen) return;
    setQuery('');
    setActive(0);
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [searchOpen]);

  // Results filter on the debounced query (250 ms) so fast typing does
  // not re-filter the whole library on every keystroke.
  const trimmed = useDebouncedValue(query, 250).trim();
  const songs = useMemo(() => (trimmed ? searchTracks(tracks, trimmed).slice(0, 7) : recent.slice(0, 5).map((entry) => entry.track)), [tracks, trimmed, recent]);
  const albumResults = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLowerCase();
    return albums.filter((album) => album.title.toLowerCase().includes(lower) || album.artist.toLowerCase().includes(lower)).slice(0, 4);
  }, [albums, trimmed]);
  const artistResults = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLowerCase();
    return artists.filter((artist) => artist.name.toLowerCase().includes(lower)).slice(0, 4);
  }, [artists, trimmed]);
  const playlistResults = useMemo(() => {
    if (!trimmed) return playlists.slice(0, 4);
    const lower = trimmed.toLowerCase();
    return playlists.filter((playlist) => playlist.name.toLowerCase().includes(lower)).slice(0, 4);
  }, [playlists, trimmed]);

  const items: ResultItem[] = useMemo(
    () => [
      ...songs.map((track) => ({ kind: 'song' as const, id: `song-${track.id}`, track })),
      ...albumResults.map((album) => ({ kind: 'album' as const, id: `album-${album.id}`, album })),
      ...artistResults.map((artist) => ({ kind: 'artist' as const, id: `artist-${artist.id}`, artist })),
      ...playlistResults.map((playlist) => ({ kind: 'playlist' as const, id: `playlist-${playlist.id}`, playlist })),
    ],
    [songs, albumResults, artistResults, playlistResults],
  );

  useEffect(() => {
    setActive(0);
  }, [trimmed]);

  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSearch();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((current) => (items.length === 0 ? 0 : (current + 1) % items.length));
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((current) => (items.length === 0 ? 0 : (current - 1 + items.length) % items.length));
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        activate(items[active]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, items, active, closeSearch]);

  if (!searchOpen) return null;

  function activate(item: ResultItem | undefined) {
    if (!item) return;
    closeSearch();
    if (item.kind === 'song') {
      const contextTracks = songs.length > 0 ? songs : [item.track];
      player.playTrack(item.track, contextTracks, { label: trimmed ? `Search: ${trimmed}` : 'Recently played', href: '/songs' });
      return;
    }
    if (item.kind === 'album') navigate(`/albums/${item.album.id}`);
    if (item.kind === 'artist') navigate(artistPath(item.artist.name));
    if (item.kind === 'playlist') navigate(playlistPath(item.playlist.id));
  }

  const songOffset = 0;
  const albumOffset = songs.length;
  const artistOffset = albumOffset + albumResults.length;
  const playlistOffset = artistOffset + artistResults.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/55 px-3 pt-[10vh] backdrop-blur-md sm:px-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeSearch();
      }}
    >
      <div className="w-full max-w-2xl animate-scale-in overflow-hidden rounded-3xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_96%,transparent)] shadow-glass backdrop-blur-2xl" role="dialog" aria-modal="true" aria-label="Search library">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Search size={18} className="shrink-0 text-faint" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search songs, albums, artists, playlists"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-faint"
            aria-label="Search your library"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="icon-btn h-7 w-7" onClick={closeSearch} aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-dim">
              {trimmed ? `No results for “${trimmed}”.` : 'Your library is empty. Import some music to get started.'}
            </p>
          ) : (
            <>
              <ResultGroupLabel icon={<Music4 size={12} />} label={trimmed ? 'Songs' : 'Recently played'} count={songs.length} />
              {songs.map((track, index) => (
                <ResultRow
                  key={`song-${track.id}`}
                  active={active === songOffset + index}
                  onHover={() => setActive(songOffset + index)}
                  onClick={() => activate(items[songOffset + index])}
                  artwork={<Artwork blob={track.artwork} seed={`${track.album} ${track.artist}`} className="h-9 w-9" rounded="rounded-md" sizeHint="small" />}
                  title={track.title}
                  subtitle={track.artist}
                  trailing={track.album}
                />
              ))}

              {albumResults.length > 0 && (
                <>
                  <ResultGroupLabel icon={<Disc3 size={12} />} label="Albums" count={albumResults.length} />
                  {albumResults.map((album, index) => (
                    <ResultRow
                      key={`album-${album.id}`}
                      active={active === albumOffset + index}
                      onHover={() => setActive(albumOffset + index)}
                      onClick={() => activate(items[albumOffset + index])}
                      artwork={<Artwork blob={album.artwork} seed={`${album.title} ${album.artist}`} className="h-9 w-9" rounded="rounded-md" sizeHint="small" />}
                      title={album.title}
                      subtitle={album.artist}
                      trailing={`${album.tracks.length} songs`}
                    />
                  ))}
                </>
              )}

              {artistResults.length > 0 && (
                <>
                  <ResultGroupLabel icon={<User size={12} />} label="Artists" count={artistResults.length} />
                  {artistResults.map((artist, index) => (
                    <ResultRow
                      key={`artist-${artist.id}`}
                      active={active === artistOffset + index}
                      onHover={() => setActive(artistOffset + index)}
                      onClick={() => activate(items[artistOffset + index])}
                      artwork={<Artwork blob={artist.artwork} seed={artist.name} label={artist.name} showInitials className="h-9 w-9" rounded="rounded-full" sizeHint="small" />}
                      title={artist.name}
                      subtitle={`${artist.tracks.length} songs`}
                    />
                  ))}
                </>
              )}

              {playlistResults.length > 0 && (
                <>
                  <ResultGroupLabel icon={<ListMusic size={12} />} label="Playlists" count={playlistResults.length} />
                  {playlistResults.map((playlist, index) => (
                    <ResultRow
                      key={`playlist-${playlist.id}`}
                      active={active === playlistOffset + index}
                      onHover={() => setActive(playlistOffset + index)}
                      onClick={() => activate(items[playlistOffset + index])}
                      artwork={
                        <span className="grid h-9 w-9 place-items-center rounded-md bg-gradient-to-br from-accent-2/70 to-accent/70 text-white">
                          <ListMusic size={15} aria-hidden="true" />
                        </span>
                      }
                      title={playlist.name}
                      subtitle={`${playlist.trackIds.length} songs`}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-[10.5px] text-faint">
          <span className="inline-flex items-center gap-1">
            <ArrowUp size={11} />
            <ArrowDown size={11} /> navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft size={11} /> open
          </span>
          <span className="ml-auto inline-flex items-center gap-1">
            <kbd className="rounded border border-line px-1">esc</kbd> close
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ResultGroupLabel({ icon, label, count }: { icon: React.ReactNode; label: string; count: number }) {
  if (count === 0) return null;
  return (
    <p className="flex items-center gap-1.5 px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">
      {icon}
      {label}
    </p>
  );
}

function ResultRow({
  active,
  onHover,
  onClick,
  artwork,
  title,
  subtitle,
  trailing,
}: {
  active: boolean;
  onHover: () => void;
  onClick: () => void;
  artwork: React.ReactNode;
  title: string;
  subtitle?: string;
  trailing?: string;
}) {
  return (
    <button
      type="button"
      onMouseEnter={onHover}
      onClick={onClick}
      className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors', active ? 'bg-surface-strong' : 'hover:bg-surface')}
    >
      {artwork}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-ink">{title}</span>
        {subtitle && <span className="block truncate text-[11px] text-faint">{subtitle}</span>}
      </span>
      {trailing && <span className="hidden max-w-[28%] shrink-0 truncate text-[11px] text-faint sm:block">{trailing}</span>}
    </button>
  );
}
