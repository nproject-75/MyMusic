import { GripVertical, Play } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { albumPath, artistPath } from '../../lib/routes';
import { sourceOf } from '../../lib/trackRef';
import { cn, formatTime, pluralize } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { usePlayer } from '../../state/PlayerProvider';
import type { QueueOrigin, Track } from '../../types';
import { EqualizerBars } from '../player/Visualizer';
import { Artwork } from '../ui/Artwork';
import { SourceBadge } from './SourceBadge';
import { TrackMenu } from './TrackMenu';

interface TrackListProps {
  tracks: Track[];
  origin: QueueOrigin;
  showAlbum?: boolean;
  showArtwork?: boolean;
  showHeader?: boolean;
  onRemoveTrack?: (track: Track) => void;
  removeLabel?: string;
  onReorder?: (from: number, to: number) => void;
  /** Extra per-row actions (e.g. owner-only cloud delete) shown before the track menu. */
  renderActions?: (track: Track) => ReactNode;
  emptyState?: ReactNode;
  className?: string;
}

export function TrackList({
  tracks,
  origin,
  showAlbum = true,
  showArtwork = true,
  showHeader = true,
  onRemoveTrack,
  removeLabel,
  onReorder,
  renderActions,
  emptyState,
  className,
}: TrackListProps) {
  const player = usePlayer();
  const { tracksById } = useLibrary();
  const online = useOnlineStatus();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (tracks.length === 0 && emptyState) return <>{emptyState}</>;

  return (
    <div className={cn('w-full', className)}>
      {showHeader && (
        <div
          className={cn(
            'table-head hidden px-3 sm:grid',
            showAlbum
              ? showArtwork
                ? 'grid-cols-[28px_minmax(0,2.1fr)_minmax(0,1.5fr)_64px_72px]'
                : 'grid-cols-[28px_minmax(0,2.1fr)_minmax(0,1.5fr)_64px_72px]'
              : showArtwork
                ? 'grid-cols-[28px_minmax(0,1fr)_64px_72px]'
                : 'grid-cols-[28px_minmax(0,1fr)_64px_72px]',
          )}
        >
          <span className="text-center">#</span>
          <span>Title</span>
          {showAlbum && <span>Album</span>}
          <span className="text-right">Time</span>
          <span className="sr-only">Actions</span>
        </div>
      )}

      <ul className="mt-1 space-y-0.5" role="list">
        {tracks.map((track, index) => {
          const isCurrent = player.currentTrackId === track.id;
          const isPlaying = isCurrent && player.isPlaying;
          const album = tracksById.get(track.id)?.album ?? track.album;
          // Phase 7: cloud songs that aren't downloaded can't play offline.
          const offlineBlocked = !online && sourceOf(track) === 'cloud' && !track.offlineReady;
          return (
            <li
              key={track.id}
              draggable={Boolean(onReorder)}
              onDragStart={
                onReorder
                  ? (event) => {
                      setDragIndex(index);
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', String(index));
                    }
                  : undefined
              }
              onDragEnd={
                onReorder
                  ? () => {
                      setDragIndex(null);
                      setOverIndex(null);
                    }
                  : undefined
              }
              onDragOver={
                onReorder
                  ? (event) => {
                      event.preventDefault();
                      if (overIndex !== index) setOverIndex(index);
                    }
                  : undefined
              }
              onDrop={
                onReorder
                  ? (event) => {
                      event.preventDefault();
                      if (dragIndex !== null && dragIndex !== index) onReorder(dragIndex, index);
                      setDragIndex(null);
                      setOverIndex(null);
                    }
                  : undefined
              }
              className={cn(
                'group row-hover relative grid items-center gap-3 rounded-xl px-2 py-1.5 sm:px-3',
                showAlbum
                  ? showArtwork
                    ? 'grid-cols-[22px_minmax(0,1fr)_52px_36px] sm:grid-cols-[28px_minmax(0,2.1fr)_minmax(0,1.5fr)_64px_72px]'
                    : 'grid-cols-[22px_minmax(0,1fr)_52px_36px] sm:grid-cols-[28px_minmax(0,2.1fr)_minmax(0,1.5fr)_64px_72px]'
                  : showArtwork
                    ? 'grid-cols-[22px_minmax(0,1fr)_52px_36px] sm:grid-cols-[28px_minmax(0,1fr)_64px_72px]'
                    : 'grid-cols-[22px_minmax(0,1fr)_52px_36px] sm:grid-cols-[28px_minmax(0,1fr)_64px_72px]',
                dragIndex === index && 'opacity-50',
                overIndex === index && dragIndex !== null && 'ring-1 ring-accent/60',
                offlineBlocked && 'opacity-55',
              )}
              data-playing={isCurrent}
            >
              <button
                type="button"
                className="grid h-7 w-7 place-items-center rounded-md text-[11px] tabular-nums text-faint transition-colors hover:text-ink"
                onClick={() => player.playTrack(track, tracks, origin)}
                aria-label={`Play ${track.title}`}
              >
                {isCurrent ? (
                  isPlaying ? (
                    <EqualizerBars />
                  ) : (
                    <Play size={12} fill="currentColor" className="text-accent" />
                  )
                ) : (
                  <>
                    <span className="group-hover:hidden">{index + 1}</span>
                    <Play size={13} fill="currentColor" className="hidden group-hover:block" />
                  </>
                )}
              </button>

              <div className="flex min-w-0 items-center gap-3">
                {showArtwork && (
                  <Artwork
                    blob={track.artwork}
                    url={track.artworkUrl}
                    seed={`${track.album} ${track.artist}`}
                    className="h-10 w-10"
                    rounded="rounded-md"
                    sizeHint="small"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => player.playTrack(track, tracks, origin)}
                    className={cn('block max-w-full truncate text-left text-[13.5px] font-medium transition-colors hover:underline', isCurrent ? 'text-accent' : 'text-ink')}
                    title={track.title}
                  >
                    {track.title}
                  </button>
                  <div className="flex items-center gap-1.5 text-[11.5px] text-dim">
                    <Link
                      to={artistPath(track.artist)}
                      onClick={(event) => event.stopPropagation()}
                      className="min-w-0 flex-1 truncate transition-colors hover:text-ink hover:underline"
                    >
                      {track.artist}
                    </Link>
                    <SourceBadge track={track} />
                    {offlineBlocked && (
                      <span className="shrink-0 text-[10px] font-medium text-amber-300">Offline — not available</span>
                    )}
                  </div>
                </div>
              </div>

              {showAlbum && (
                <Link
                  to={albumPath(track)}
                  onClick={(event) => event.stopPropagation()}
                  className="hidden truncate text-[12px] text-dim transition-colors hover:text-ink hover:underline sm:block"
                  title={album}
                >
                  {album}
                </Link>
              )}

              <span className="text-right text-[11px] tabular-nums text-faint sm:text-[11.5px]">{formatTime(track.duration)}</span>

              <div className="flex items-center justify-end">
                {renderActions?.(track)}
                <TrackMenu
                  track={track}
                  onRemoveFromPlaylist={onRemoveTrack ? () => onRemoveTrack(track) : undefined}
                  removeLabel={removeLabel}
                />
                {onReorder && (
                  <GripVertical
                    size={14}
                    className="hidden shrink-0 cursor-grab text-faint opacity-0 group-hover:opacity-70 sm:block"
                    aria-hidden="true"
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <p className="px-3 pt-3 text-[11px] text-faint">
        {tracks.length} {pluralize(tracks.length, 'song')} · {formatTime(tracks.reduce((sum, track) => sum + track.duration, 0))} total
      </p>
    </div>
  );
}
