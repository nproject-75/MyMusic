import { ArrowLeft, Disc3, ListEnd, ListPlus, Play, Shuffle } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { TrackList } from '../components/library/TrackList';
import { Artwork } from '../components/ui/Artwork';
import { EmptyState } from '../components/ui/EmptyState';
import { artistPath } from '../lib/routes';
import { formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

export default function AlbumDetailPage() {
  const { albumId } = useParams<{ albumId: string }>();
  const { albumsById, albums } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const album = albumId ? albumsById.get(albumId) : undefined;

  if (!album) {
    return (
      <div>
        <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => window.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>
        <EmptyState
          className="mt-6"
          icon={<Disc3 size={26} />}
          title="Album not found"
          description="This album may have been removed when its songs were deleted."
          action={
            <Link to="/albums" className="btn btn-primary h-10 px-4 text-sm">
              Browse albums
            </Link>
          }
        />
      </div>
    );
  }

  const trackIds = album.tracks.map((track) => track.id);
  const origin = { label: album.title, href: `/albums/${album.id}` };
  const accent = album.accent ?? 'var(--accent)';

  return (
    <div>
      <div className="relative -mx-4 -mt-5 overflow-hidden px-4 pb-6 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 lg:-mx-8 lg:px-8">
        <div
          className="pointer-events-none absolute inset-0 -z-0"
          style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${accent} 26%, transparent), transparent 82%)` }}
          aria-hidden="true"
        />
        <button type="button" className="relative mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-dim transition-colors hover:text-ink" onClick={() => window.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>

        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end">
          <Artwork
            blob={album.artwork}
            seed={`${album.title} ${album.artist}`}
            alt={`${album.title} artwork`}
            className="h-40 w-40 shadow-art sm:h-48 sm:w-48"
            rounded="rounded-2xl"
            sizeHint="large"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">Album</p>
            <h1 className="mt-1.5 text-balance text-[clamp(1.7rem,4vw,2.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink">{album.title}</h1>
            <p className="mt-2 truncate text-sm text-dim">
              <Link to={artistPath(album.artist)} className="font-medium text-ink hover:underline">
                {album.artist}
              </Link>
              {album.year ? ` · ${album.year}` : ''} · {album.tracks.length} {pluralize(album.tracks.length, 'song')} · {formatDurationLong(album.duration)}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary h-10 px-4 text-[13px]" onClick={() => player.playQueue(trackIds, 0, origin)}>
                <Play size={15} fill="currentColor" /> Play
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  if (!player.shuffle) player.toggleShuffle();
                  player.playQueue(trackIds, 0, origin);
                }}
              >
                <Shuffle size={15} /> Shuffle
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  player.addToQueue(trackIds);
                  ui.toast({ title: 'Added to queue', description: `${album.tracks.length} songs from “${album.title}”.` });
                }}
              >
                <ListPlus size={15} /> Add to queue
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  player.playNext(trackIds);
                  ui.toast({ title: 'Playing next', description: `“${album.title}” will follow the current song.` });
                }}
              >
                <ListEnd size={15} /> Play next
              </button>
            </div>
          </div>
        </div>
      </div>

      <TrackList tracks={album.tracks} origin={origin} showAlbum={false} />

      <div className="mt-6 flex flex-wrap items-center gap-2 text-[11.5px] text-faint">
        <span>{albums.length} albums in your library</span>
        <Link to="/albums" className="text-dim hover:text-ink hover:underline">
          Browse all
        </Link>
      </div>
    </div>
  );
}
