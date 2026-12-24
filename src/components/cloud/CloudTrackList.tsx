import { Heart, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { formatBytes, formatTime } from '../../lib/utils';
import { usePlayer } from '../../state/PlayerProvider';
import type { Track } from '../../types';
import { SourceBadge } from '../library/SourceBadge';
import { Artwork } from '../ui/Artwork';

export interface CloudTrackListItem {
  track: Track;
  subtitle?: string;
}

/**
 * Track rows for cloud pages. Deliberately separate from the local
 * TrackList/TrackMenu (which assume IndexedDB ownership); playback goes
 * through the same player queue machinery via `cloud:` ids.
 */
export function CloudTrackList({
  items,
  queueLabel,
  onToggleFavorite,
  renderActions,
}: {
  items: CloudTrackListItem[];
  queueLabel: string;
  onToggleFavorite?: (track: Track) => void;
  renderActions?: (track: Track) => ReactNode;
}) {
  const player = usePlayer();
  const online = useOnlineStatus();
  if (items.length === 0) return null;

  const playFrom = (index: number) => {
    player.playQueue(
      items.map((item) => item.track.id),
      index,
      { label: queueLabel },
    );
  };

  return (
    <div className="w-full">
      <div className="table-head hidden px-3 sm:grid grid-cols-[28px_minmax(0,1fr)_80px_190px]">
        <span className="text-center">#</span>
        <span>Title</span>
        <span className="text-right">Time</span>
        <span />
      </div>
      <ul>
        {items.map((item, index) => {
          const { track } = item;
          const isCurrent = player.currentTrackId === track.id;
          const offlineBlocked = !online && !track.offlineReady;
          return (
            <li
              key={track.id}
              className={`group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-surface sm:grid-cols-[28px_minmax(0,1fr)_80px_190px] ${
                isCurrent ? 'bg-surface' : ''
              } ${offlineBlocked ? 'opacity-55' : ''}`}
            >
              <button
                type="button"
                onClick={() => playFrom(index)}
                aria-label={`Play ${track.title}`}
                className="grid h-7 w-7 place-items-center text-xs text-dim transition-colors hover:text-ink"
              >
                <span className="group-hover:hidden">{index + 1}</span>
                <Play size={13} className="hidden fill-current group-hover:block" />
              </button>
              <div className="flex min-w-0 items-center gap-3">
                <Artwork blob={track.artwork ?? null} url={track.artworkUrl} seed={track.id} alt={track.title} className="h-10 w-10" rounded="rounded-lg" sizeHint="small" />
                <div className="min-w-0">
                  <p className={`truncate text-sm font-medium ${isCurrent ? 'text-accent' : 'text-ink'}`}>{track.title}</p>
                  <p className="flex items-center gap-1.5 truncate text-xs text-dim">
                    <span className="min-w-0 truncate">{item.subtitle ?? `${track.artist} · ${track.album}`}</span>
                    <SourceBadge track={track} />
                    {offlineBlocked && (
                      <span className="shrink-0 text-[10px] font-medium text-amber-300">Offline — not available</span>
                    )}
                  </p>
                </div>
              </div>
              <span className="text-right text-xs tabular-nums text-dim">
                {formatTime(track.duration)}
                <span className="hidden sm:inline"> · {formatBytes(track.fileSize)}</span>
              </span>
              <div className="flex items-center justify-end gap-1">
                {onToggleFavorite && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(track)}
                    aria-label={track.favorite ? 'Remove favorite' : 'Add favorite'}
                    aria-pressed={track.favorite}
                    className={`icon-btn ${track.favorite ? 'text-accent' : 'text-dim'}`}
                  >
                    <Heart size={16} fill={track.favorite ? 'currentColor' : 'none'} />
                  </button>
                )}
                {renderActions?.(track)}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
