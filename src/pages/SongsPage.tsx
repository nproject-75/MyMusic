import { ArrowDownAZ, ArrowUpDown, Heart, Music4, Play, Search, Shuffle, Trash2, UploadCloud, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TrackList } from '../components/library/TrackList';
import { CloudTrackList } from '../components/cloud/CloudTrackList';
import { PageHeader } from '../components/layout/PageHeader';
import { fromCloudTrackId, publicCloudRowToTrack } from '../lib/cloud/adapter';
import type { PublicCloudTrackRow } from '../lib/cloud/types';
import { useCloudOptional } from '../state/CloudProvider';
import { EmptyState } from '../components/ui/EmptyState';
import { searchTracks, sortTracks, type SortDirection, type SortKey } from '../lib/library';
import { cn, formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

const EMPTY_PUBLIC_ROWS: PublicCloudTrackRow[] = [];

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'addedAt', label: 'Date added' },
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
  { value: 'album', label: 'Album' },
  { value: 'duration', label: 'Duration' },
  { value: 'playCount', label: 'Play count' },
];

export default function SongsPage() {
  const { tracks } = useLibrary();
  const cloud = useCloudOptional();
  const publicRows = cloud?.publicRows ?? EMPTY_PUBLIC_ROWS;
  const cloudTracks = useMemo(() => publicRows.map(publicCloudRowToTrack), [publicRows]);
  const player = usePlayer();
  const ui = useUI();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('addedAt');
  const [direction, setDirection] = useState<SortDirection>('desc');
  const [likedOnly, setLikedOnly] = useState(false);
  const [artistFilter, setArtistFilter] = useState('all');
  const [albumFilter, setAlbumFilter] = useState('all');

  const artistOptions = useMemo(() => [...new Set(tracks.map((track) => track.albumArtist || track.artist))].sort(), [tracks]);
  const albumOptions = useMemo(
    () => [...new Set(tracks.map((track) => track.album))].filter((album) => album !== 'Unknown Album').sort(),
    [tracks],
  );

  const filtered = useMemo(() => {
    let result = searchTracks(tracks, query);
    if (likedOnly) result = result.filter((track) => track.favorite);
    if (artistFilter !== 'all') result = result.filter((track) => (track.albumArtist || track.artist) === artistFilter);
    if (albumFilter !== 'all') result = result.filter((track) => track.album === albumFilter);
    return sortTracks(result, sort, direction);
  }, [tracks, query, likedOnly, artistFilter, albumFilter, sort, direction]);

  const hasFilters = query.trim() !== '' || likedOnly || artistFilter !== 'all' || albumFilter !== 'all';
  const clearFilters = () => {
    setQuery('');
    setLikedOnly(false);
    setArtistFilter('all');
    setAlbumFilter('all');
  };

  const deleteCloudTrack = async (row: PublicCloudTrackRow) => {
    if (!cloud?.isOwner) return;
    const confirmed = await ui.confirm({
      title: 'Delete cloud song?',
      description: `“${row.title}” will be removed from the cloud library for everyone, including its audio file. This cannot be undone.`,
      confirmLabel: 'Delete from cloud',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      const result = await cloud.deletePublicTrack(row);
      ui.toast(
        result.failedPaths.length > 0
          ? {
              variant: 'error',
              title: 'Song removed, files left behind',
              description: 'The catalogue entry is gone, but some storage files could not be removed. You can retry deleting the song entry to clean up.',
            }
          : { variant: 'success', title: 'Cloud song deleted', description: `“${row.title}” was removed from the cloud library.` },
      );
    } catch (error) {
      ui.toast({
        variant: 'error',
        title: 'Cloud song could not be deleted',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  if (tracks.length === 0 && cloudTracks.length === 0) {
    return (
      <div>
        <PageHeader eyebrow="Library" title="All Songs" />
        <EmptyState
          className="mt-6"
          icon={<Music4 size={26} />}
          title="No songs yet"
          description="Import audio files from your computer to start building your library. Your files stay on this device."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => ui.openUpload()}>
              <UploadCloud size={16} /> Import music
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Library"
        title="All Songs"
        subtitle={
          <>
            {tracks.length + cloudTracks.length} {pluralize(tracks.length + cloudTracks.length, 'song')} · {formatDurationLong(tracks.reduce((sum, track) => sum + track.duration, 0) + cloudTracks.reduce((sum, track) => sum + track.duration, 0))}
            {hasFilters && ` · showing ${filtered.length}`}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost h-10 px-4 text-[13px]"
              onClick={() => {
                if (!player.shuffle) player.toggleShuffle();
                player.playQueue(filtered.map((track) => track.id), 0, { label: 'All songs', href: '/songs' });
              }}
              disabled={filtered.length === 0}
            >
              <Shuffle size={15} aria-hidden="true" /> Shuffle
            </button>
            <button
              type="button"
              className="btn btn-primary h-10 px-4 text-[13px]"
              onClick={() => player.playQueue(filtered.map((track) => track.id), 0, { label: 'All songs', href: '/songs' })}
              disabled={filtered.length === 0}
            >
              <Play size={15} fill="currentColor" aria-hidden="true" /> Play all
            </button>
          </>
        }
      />

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            className="field pl-9 pr-9"
            placeholder="Search songs, artists, albums"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search songs"
            type="search"
          />
          {query && (
            <button type="button" className="icon-btn absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="sr-only" htmlFor="sort-songs">
            Sort by
          </label>
          <div className="relative">
            <ArrowDownAZ size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
            <select
              id="sort-songs"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              className="h-10 appearance-none rounded-xl border border-line bg-surface pl-8 pr-8 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="icon-btn border border-line"
            onClick={() => setDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
            aria-label={direction === 'asc' ? 'Sort descending' : 'Sort ascending'}
            title={direction === 'asc' ? 'Ascending' : 'Descending'}
          >
            <ArrowUpDown size={15} className={cn('transition-transform', direction === 'desc' && 'rotate-180')} />
          </button>

          {artistOptions.length > 1 && (
            <select
              value={artistFilter}
              onChange={(event) => setArtistFilter(event.target.value)}
              aria-label="Filter by artist"
              className="h-10 max-w-[150px] appearance-none rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong"
            >
              <option value="all">All artists</option>
              {artistOptions.map((artist) => (
                <option key={artist} value={artist}>
                  {artist}
                </option>
              ))}
            </select>
          )}
          {albumOptions.length > 1 && (
            <select
              value={albumFilter}
              onChange={(event) => setAlbumFilter(event.target.value)}
              aria-label="Filter by album"
              className="hidden h-10 max-w-[150px] appearance-none rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong sm:block"
            >
              <option value="all">All albums</option>
              {albumOptions.map((album) => (
                <option key={album} value={album}>
                  {album}
                </option>
              ))}
            </select>
          )}

          <button type="button" className="chip h-10" data-active={likedOnly} onClick={() => setLikedOnly((current) => !current)} aria-pressed={likedOnly}>
            <Heart size={13} fill={likedOnly ? 'currentColor' : 'none'} /> Liked
          </button>
          {hasFilters && (
            <button type="button" className="chip h-10" onClick={clearFilters}>
              <X size={13} /> Clear
            </button>
          )}
        </div>
      </div>

      <div className="mt-4">
        {filtered.length > 0 ? (
          <TrackList tracks={filtered} origin={{ label: 'All songs', href: '/songs' }} />
        ) : tracks.length > 0 ? (
          <EmptyState
            icon={<Search size={24} />}
            title="No songs match those filters"
            description="Try a different search term or clear the filters to see your whole library."
            action={
              <button type="button" className="btn btn-ghost h-9 px-4 text-xs" onClick={clearFilters}>
                Clear filters
              </button>
            }
          />
        ) : null}
      </div>

      {cloudTracks.length > 0 && (
        <section className="mt-8" aria-label="Cloud library">
          <h2 className="text-sm font-semibold">Cloud library</h2>
          <p className="mt-1 text-xs leading-relaxed text-dim">
            Songs shared by the library owner. Read-only for visitors — songs you import yourself stay on this device.
          </p>
          <div className="mt-3">
            <CloudTrackList
              items={cloudTracks.map((track) => ({ track }))}
              queueLabel="Cloud library"
              renderActions={
                cloud?.isOwner
                  ? (track) => {
                      const row = publicRows.find((entry) => entry.id === fromCloudTrackId(track.id));
                      if (!row) return null;
                      return (
                        <button
                          type="button"
                          className="icon-btn text-dim hover:text-red-300"
                          aria-label={`Delete cloud song ${row.title}`}
                          title="Delete from cloud"
                          onClick={() => void deleteCloudTrack(row)}
                        >
                          <Trash2 size={15} />
                        </button>
                      );
                    }
                  : undefined
              }
            />
          </div>
        </section>
      )}
    </div>
  );
}
