import { ArrowDownAZ, ArrowUpDown, Cloud, Heart, MonitorSmartphone, Music4, Play, RotateCw, Search, Shuffle, Trash2, UploadCloud, WifiOff, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TrackList } from '../components/library/TrackList';
import { PageHeader } from '../components/layout/PageHeader';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useCloudOptional } from '../state/CloudProvider';
import { EmptyState } from '../components/ui/EmptyState';
import { matchesSourceFilter, searchTracks, sortTracks, type SourceFilter, type SortDirection, type SortKey } from '../lib/library';
import { hasCloudCopy } from '../lib/trackRef';
import { cn, formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'addedAt', label: 'Date added' },
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
  { value: 'album', label: 'Album' },
  { value: 'duration', label: 'Duration' },
  { value: 'playCount', label: 'Play count' },
];

const SOURCE_FILTERS: { value: SourceFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'device', label: 'On this device' },
];

export default function SongsPage() {
  // Unified library (Phase 4): local + cloud tracks merged by
  // LibraryProvider, deduped by fingerprint with the local blob preferred.
  const { tracks, loading, totalDuration, requestDeleteTrack } = useLibrary();
  const cloud = useCloudOptional();
  const player = usePlayer();
  const ui = useUI();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('addedAt');
  const [direction, setDirection] = useState<SortDirection>('desc');
  const [likedOnly, setLikedOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [artistFilter, setArtistFilter] = useState('all');
  const [albumFilter, setAlbumFilter] = useState('all');
  // Filtering runs on the debounced query so typing doesn't re-slice the
  // whole library (local + cloud) on every keystroke.
  const debouncedQuery = useDebouncedValue(query, 250);
  const [refreshingCloud, setRefreshingCloud] = useState(false);

  const handleRefreshCloud = async () => {
    if (!cloud || refreshingCloud) return;
    setRefreshingCloud(true);
    const ok = await cloud.refresh();
    setRefreshingCloud(false);
    if (ok) {
      ui.toast({ variant: 'success', title: 'Cloud library updated' });
    } else {
      ui.toast({
        variant: 'error',
        title: 'Cloud library couldn’t be refreshed',
        description: cloud.publicError ?? 'The cloud service is unreachable right now. Songs on this device still work.',
      });
    }
  };

  const artistOptions = useMemo(() => [...new Set(tracks.map((track) => track.albumArtist || track.artist))].sort(), [tracks]);
  const albumOptions = useMemo(
    () => [...new Set(tracks.map((track) => track.album))].filter((album) => album !== 'Unknown Album').sort(),
    [tracks],
  );

  const filtered = useMemo(() => {
    let result = searchTracks(tracks, debouncedQuery);
    if (sourceFilter !== 'all') result = result.filter((track) => matchesSourceFilter(track, sourceFilter));
    if (likedOnly) result = result.filter((track) => track.favorite);
    if (artistFilter !== 'all') result = result.filter((track) => (track.albumArtist || track.artist) === artistFilter);
    if (albumFilter !== 'all') result = result.filter((track) => track.album === albumFilter);
    return sortTracks(result, sort, direction);
  }, [tracks, debouncedQuery, sourceFilter, likedOnly, artistFilter, albumFilter, sort, direction]);

  const hasFilters = query.trim() !== '' || likedOnly || sourceFilter !== 'all' || artistFilter !== 'all' || albumFilter !== 'all';
  const clearFilters = () => {
    setQuery('');
    setLikedOnly(false);
    setSourceFilter('all');
    setArtistFilter('all');
    setAlbumFilter('all');
  };

  const cloudConfigured = Boolean(cloud?.client);
  const cloudLoading = cloud?.publicStatus === 'loading';
  const showSkeletons = (loading || cloudLoading) && tracks.length === 0;
  const showCloudBanner = cloudConfigured && cloud?.publicStatus === 'error';

  if (!showSkeletons && tracks.length === 0) {
    return (
      <div>
        <PageHeader eyebrow="Library" title="All Songs" />
        {showCloudBanner && (
          <CloudOfflineBanner onRetry={() => void handleRefreshCloud()} className="mt-5" />
        )}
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
            {tracks.length} {pluralize(tracks.length, 'song')} · {formatDurationLong(totalDuration)}
            {hasFilters && ` · showing ${filtered.length}`}
          </>
        }
        actions={
          <>
            {cloudConfigured && cloud?.isCloudEnabled && (
              <button
                type="button"
                className="btn btn-ghost h-10 px-3 text-[13px]"
                onClick={() => void handleRefreshCloud()}
                disabled={refreshingCloud || cloudLoading}
                aria-label="Refresh cloud library"
                title="Refresh cloud library"
              >
                <RotateCw size={15} aria-hidden="true" className={cn(refreshingCloud && 'animate-spin')} /> Refresh
              </button>
            )}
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

      {showCloudBanner && <CloudOfflineBanner onRetry={() => void handleRefreshCloud()} className="mt-4" />}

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
              className="h-10 appearance-none rounded-xl border border-line bg-surface pl-8 pr-8 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/60"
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
              className="h-10 max-w-[150px] appearance-none rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/60"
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
              className="hidden h-10 max-w-[150px] appearance-none rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/60 sm:block"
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

      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by source">
        {SOURCE_FILTERS.map((option) => {
          const active = sourceFilter === option.value;
          const Icon = option.value === 'cloud' ? Cloud : option.value === 'device' ? MonitorSmartphone : null;
          return (
            <button
              key={option.value}
              type="button"
              className="chip h-9"
              data-active={active}
              aria-pressed={active}
              aria-label={option.label}
              onClick={() => setSourceFilter(option.value)}
            >
              {Icon && <Icon size={13} aria-hidden="true" />}
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        {showSkeletons ? (
          <div aria-busy="true">
            <span className="sr-only">Loading your library…</span>
            <div className="space-y-0.5" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <div key={index} className="skeleton h-[52px] rounded-xl" />
              ))}
            </div>
          </div>
        ) : filtered.length > 0 ? (
          <TrackList
            tracks={filtered}
            origin={{ label: 'All songs', href: '/songs' }}
            renderActions={(track) =>
              cloud?.isOwner && hasCloudCopy(track) ? (
                <button
                  type="button"
                  className="icon-btn text-dim hover:text-red-300"
                  aria-label={`Delete cloud song ${track.title}`}
                  title="Delete from cloud"
                  onClick={() => void requestDeleteTrack(track.cloudRef ?? track.id)}
                >
                  <Trash2 size={15} />
                </button>
              ) : null
            }
          />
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
    </div>
  );
}

/**
 * Shown when the cloud catalogue cannot be reached. The local library
 * stays fully usable — this only explains why cloud songs are missing.
 */
function CloudOfflineBanner({ onRetry, className }: { onRetry: () => void; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-[12.5px] text-amber-200',
        className,
      )}
    >
      <WifiOff size={16} className="shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 leading-relaxed">
        Cloud library couldn’t be loaded — you may be offline. Songs on this device are still available.
      </p>
      <button type="button" className="btn btn-ghost h-8 px-3 text-xs" onClick={onRetry}>
        <RotateCw size={13} aria-hidden="true" /> Retry
      </button>
    </div>
  );
}
