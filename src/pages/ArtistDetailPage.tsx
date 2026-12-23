import { ArrowLeft, ListPlus, Play, Shuffle, User } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { AlbumCard } from '../components/library/Cards';
import { TrackList } from '../components/library/TrackList';
import { SectionHeader } from '../components/layout/PageHeader';
import { Artwork } from '../components/ui/Artwork';
import { EmptyState } from '../components/ui/EmptyState';
import { formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

export default function ArtistDetailPage() {
  const { artistId } = useParams<{ artistId: string }>();
  const { artistsById } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const artist = artistId ? artistsById.get(artistId) : undefined;

  if (!artist) {
    return (
      <div>
        <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => window.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>
        <EmptyState
          className="mt-6"
          icon={<User size={26} />}
          title="Artist not found"
          description="This artist has no songs in your library any more."
          action={
            <Link to="/artists" className="btn btn-primary h-10 px-4 text-sm">
              Browse artists
            </Link>
          }
        />
      </div>
    );
  }

  const trackIds = artist.tracks.map((track) => track.id);
  const origin = { label: artist.name, href: `/artists/${artist.id}` };
  const accent = artist.accent ?? 'var(--accent)';

  return (
    <div>
      <div className="relative -mx-4 -mt-5 overflow-hidden px-4 pb-6 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 lg:-mx-8 lg:px-8">
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${accent} 24%, transparent), transparent 84%)` }}
          aria-hidden="true"
        />
        <button type="button" className="relative mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-dim transition-colors hover:text-ink" onClick={() => window.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>

        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end">
          <Artwork
            blob={artist.artwork}
            seed={artist.name}
            label={artist.name}
            showInitials
            alt={`${artist.name} artwork`}
            className="h-36 w-36 shadow-art sm:h-44 sm:w-44"
            rounded="rounded-full"
            sizeHint="large"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">Artist</p>
            <h1 className="mt-1.5 truncate text-[clamp(1.7rem,4vw,2.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink">{artist.name}</h1>
            <p className="mt-2 text-sm text-dim">
              {artist.tracks.length} {pluralize(artist.tracks.length, 'song')} · {artist.albums.length} {pluralize(artist.albums.length, 'album')} ·{' '}
              {formatDurationLong(artist.duration)}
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
                  ui.toast({ title: 'Added to queue', description: `${artist.tracks.length} songs by ${artist.name}.` });
                }}
              >
                <ListPlus size={15} /> Add to queue
              </button>
            </div>
          </div>
        </div>
      </div>

      {artist.albums.length > 0 && (
        <section className="mb-8">
          <SectionHeader title="Albums" subtitle={`${artist.albums.length} in your library`} />
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {artist.albums.map((album) => (
              <AlbumCard key={album.id} album={album} />
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionHeader title="Songs" subtitle="Everything by this artist" />
        <TrackList tracks={artist.tracks} origin={origin} />
      </section>
    </div>
  );
}
