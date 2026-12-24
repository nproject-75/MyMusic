import { Cloud, MonitorSmartphone } from 'lucide-react';
import { cn } from '../../lib/utils';
import { hasCloudCopy, sourceOf } from '../../lib/trackRef';
import type { Track } from '../../types';

/**
 * Small provenance badge for unified-library rows/cards (Phase 4):
 * cloud icon for streamed catalogue songs, device icon for on-device
 * files, and “Cloud · Available offline” for deduped entries that exist
 * in both places (played from the local blob).
 */
export function SourceBadge({ track, className }: { track: Track; className?: string }) {
  if (track.availableOffline && hasCloudCopy(track)) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-1.5 py-px text-[10px] font-medium text-dim',
          className,
        )}
        title="In the cloud library and downloaded on this device"
        aria-label="Cloud song, available offline on this device"
      >
        <Cloud size={11} aria-hidden="true" className="text-sky-400" />
        Cloud · Available offline
      </span>
    );
  }

  if (track.offlineReady && sourceOf(track) === 'cloud') {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-px text-[10px] font-medium text-emerald-300',
          className,
        )}
        title="Downloaded on this device — plays offline"
        aria-label="Offline ready — downloaded on this device"
      >
        <Cloud size={11} aria-hidden="true" />
        Offline ready
      </span>
    );
  }

  if (sourceOf(track) === 'cloud') {
    return (
      <span
        className={cn('inline-flex shrink-0 items-center text-sky-400', className)}
        title="Cloud song — streamed, not stored on this device"
        aria-label="Cloud song"
        role="img"
      >
        <Cloud size={13} aria-hidden="true" />
        <span className="sr-only">Cloud</span>
      </span>
    );
  }

  return (
    <span
      className={cn('inline-flex shrink-0 items-center text-faint', className)}
      title="Stored on this device"
      aria-label="On this device"
      role="img"
    >
      <MonitorSmartphone size={13} aria-hidden="true" />
      <span className="sr-only">On this device</span>
    </span>
  );
}
