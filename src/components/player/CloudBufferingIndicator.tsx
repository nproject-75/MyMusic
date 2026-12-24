import { Loader2 } from 'lucide-react';
import { sourceOf } from '../../lib/trackRef';
import { cn } from '../../lib/utils';
import { usePlayer } from '../../state/PlayerProvider';

/**
 * Visible buffering status for cloud streams. The play button already
 * swaps to a spinner for any buffering; this label makes streamed
 * sources ("Buffering…") explicit in PlayerBar and NowPlaying.
 * Deduped tracks play from the local blob, so they never show it.
 */
export function CloudBufferingIndicator({ className }: { className?: string }) {
  const player = usePlayer();
  const track = player.currentTrack;
  if (!player.isBuffering || !track || sourceOf(track) !== 'cloud') return null;
  return (
    <span role="status" className={cn('inline-flex items-center gap-1.5 text-[11px] text-dim', className)}>
      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
      Buffering…
    </span>
  );
}
