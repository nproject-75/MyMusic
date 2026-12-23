import { GripVertical, ListMusic, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { usePlayer } from '../../state/PlayerProvider';
import { Artwork } from '../ui/Artwork';
import { EmptyState } from '../ui/EmptyState';
import { EqualizerBars } from './Visualizer';

export function QueueList({ compact = false }: { compact?: boolean }) {
  const player = usePlayer();
  const { tracksById } = useLibrary();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (player.queue.length === 0) {
    return (
      <EmptyState
        icon={<ListMusic size={26} />}
        title="Your queue is empty"
        description="Play a song or album and it will appear here. You can reorder upcoming tracks by dragging them."
        className="border-0 py-10"
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-3 px-1 pb-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Up next</p>
          {player.origin && <p className="mt-0.5 truncate text-xs text-dim">From {player.origin.label}</p>}
        </div>
        <button
          type="button"
          onClick={player.clearQueue}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink"
        >
          <Trash2 size={12} aria-hidden="true" /> Clear
        </button>
      </div>

      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5" aria-label="Play queue">
        {player.queue.map((id, index) => {
          const track = tracksById.get(id);
          if (!track) return null;
          const isCurrent = index === player.queueIndex;
          return (
            <li
              key={`${id}-${index}`}
              draggable
              onDragStart={(event) => {
                setDragIndex(index);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (overIndex !== index) setOverIndex(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragIndex !== null && dragIndex !== index) player.moveQueueItem(dragIndex, index);
                setDragIndex(null);
                setOverIndex(null);
              }}
              className={cn(
                'group flex items-center gap-1 rounded-xl pr-1 transition-colors',
                isCurrent ? 'bg-accent/10' : 'hover:bg-surface',
                dragIndex === index && 'opacity-50',
                overIndex === index && dragIndex !== null && 'ring-1 ring-accent/60',
              )}
            >
              <button
                type="button"
                onClick={() => player.jumpToQueue(index)}
                className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-1.5 text-left"
                aria-current={isCurrent ? 'true' : undefined}
              >
                <span className="grid w-4 shrink-0 place-items-center text-[10px] tabular-nums text-faint">
                  {isCurrent ? <EqualizerBars /> : index + 1}
                </span>
                <Artwork blob={track.artwork} seed={`${track.album} ${track.artist}`} className="h-9 w-9" rounded="rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[12.5px] font-medium', isCurrent ? 'text-accent' : 'text-ink')}>{track.title}</span>
                  <span className="block truncate text-[11px] text-faint">{track.artist}</span>
                </span>
              </button>
              <GripVertical
                size={13}
                className="shrink-0 cursor-grab text-faint opacity-0 transition-opacity group-hover:opacity-70"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => player.removeFromQueue(index)}
                className="icon-btn h-7 w-7 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
                aria-label={`Remove ${track.title} from queue`}
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>

      {!compact && (
        <p className="pt-3 text-[11px] leading-relaxed text-faint">
          {player.queue.length} {player.queue.length === 1 ? 'track' : 'tracks'} in queue · drag to reorder
        </p>
      )}
    </div>
  );
}
