import { Clock3, Play, Trash2 } from 'lucide-react';
import { Artwork } from '../components/ui/Artwork';
import { EmptyState } from '../components/ui/EmptyState';
import { TrackMenu } from '../components/library/TrackMenu';
import { formatRelativeTime } from '../lib/utils';
import { clearHistory } from '../lib/library';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

export default function RecentPage() {
  const { recent } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const recentTracks = recent.map((entry) => entry.track);
  const origin = { label: 'Recently played', href: '/recent' };

  const handleClear = async () => {
    const confirmed = await ui.confirm({
      title: 'Clear listening history?',
      description: 'This removes your play history and resets play counts. Your songs, playlists and favourites are kept.',
      confirmLabel: 'Clear history',
      tone: 'danger',
    });
    if (!confirmed) return;
    await clearHistory();
    ui.toast({ title: 'Listening history cleared' });
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">History</p>
          <h1 className="text-[clamp(1.7rem,3.4vw,2.6rem)] font-semibold leading-[1.08] tracking-[-0.03em] text-ink">Recently Played</h1>
          <p className="mt-2 text-[13px] text-dim">{recent.length} {recent.length === 1 ? 'song' : 'songs'} in your history</p>
        </div>
        <div className="flex items-center gap-2">
          {recentTracks.length > 0 && (
            <>
              <button type="button" className="btn btn-ghost h-10 px-4 text-[13px]" onClick={handleClear}>
                <Trash2 size={15} /> Clear history
              </button>
              <button type="button" className="btn btn-primary h-10 px-4 text-[13px]" onClick={() => player.playQueue(recentTracks.map((track) => track.id), 0, origin)}>
                <Play size={15} fill="currentColor" /> Play history
              </button>
            </>
          )}
        </div>
      </div>

      {recent.length === 0 ? (
        <EmptyState
          icon={<Clock3 size={26} />}
          title="Nothing played yet"
          description="Songs you listen to will appear here. History stays in this browser and you can clear it any time."
        />
      ) : (
        <ul className="space-y-0.5">
          {recent.map(({ track, playedAt }) => (
            <li key={track.id} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface">
              <button
                type="button"
                onClick={() => player.playTrack(track, recentTracks, origin)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <Artwork blob={track.artwork} seed={`${track.album} ${track.artist}`} className="h-11 w-11" rounded="rounded-md" sizeHint="small" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-ink">{track.title}</span>
                  <span className="block truncate text-[11.5px] text-dim">{track.artist}</span>
                </span>
                <span className="hidden shrink-0 text-[11px] text-faint sm:block">{formatRelativeTime(playedAt)}</span>
              </button>
              <TrackMenu track={track} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
