import { Heart, Play, Shuffle, UploadCloud } from 'lucide-react';
import { Link } from 'react-router-dom';
import { TrackList } from '../components/library/TrackList';
import { EmptyState } from '../components/ui/EmptyState';
import { formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

export default function LikedPage() {
  const { likedTracks, tracks } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const duration = likedTracks.reduce((sum, track) => sum + track.duration, 0);
  const origin = { label: 'Liked Songs', href: '/liked' };
  const sorted = [...likedTracks].sort((a, b) => (b.lastPlayedAt ?? b.addedAt) - (a.lastPlayedAt ?? a.addedAt));

  return (
    <div>
      <section className="relative -mx-4 -mt-5 mb-6 overflow-hidden px-4 pb-6 pt-6 sm:-mx-6 sm:-mt-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-rose-600/25 to-transparent" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end">
          <div className="grid h-36 w-36 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-rose-400 via-rose-600 to-fuchsia-700 text-white shadow-art sm:h-44 sm:w-44">
            <Heart size={56} fill="currentColor" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">Collection</p>
            <h1 className="mt-1.5 text-[clamp(1.9rem,4.5vw,3rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink">Liked Songs</h1>
            <p className="mt-2 text-sm text-dim">
              {likedTracks.length} {pluralize(likedTracks.length, 'song')} · {formatDurationLong(duration)}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-primary h-10 px-4 text-[13px]"
                onClick={() => player.playQueue(sorted.map((track) => track.id), 0, origin)}
                disabled={sorted.length === 0}
              >
                <Play size={15} fill="currentColor" /> Play
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  if (!player.shuffle) player.toggleShuffle();
                  player.playQueue(sorted.map((track) => track.id), 0, origin);
                }}
                disabled={sorted.length === 0}
              >
                <Shuffle size={15} /> Shuffle
              </button>
            </div>
          </div>
        </div>
      </section>

      {likedTracks.length > 0 ? (
        <TrackList tracks={sorted} origin={origin} emptyState={null} />
      ) : (
        <EmptyState
          icon={<Heart size={26} />}
          title="No liked songs yet"
          description="Tap the heart on any song — or press L while it plays — to collect it here."
          action={
            tracks.length > 0 ? (
              <Link to="/songs" className="btn btn-ghost h-10 px-4 text-sm">
                <Heart size={15} /> Find songs to like
              </Link>
            ) : (
              <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={() => ui.openUpload()}>
                <UploadCloud size={16} /> Import music
              </button>
            )
          }
        />
      )}
    </div>
  );
}
