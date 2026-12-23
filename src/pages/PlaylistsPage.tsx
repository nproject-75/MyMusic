import { ListMusic, Plus } from 'lucide-react';
import { PlaylistCard } from '../components/library/Cards';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { useLibrary } from '../state/LibraryProvider';
import { useUI } from '../state/UIProvider';

export default function PlaylistsPage() {
  const { playlists, tracks } = useLibrary();
  const ui = useUI();
  const tracksById = new Map(tracks.map((track) => [track.id, track]));

  return (
    <div>
      <PageHeader
        eyebrow="Collection"
        title="Playlists"
        subtitle={`${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'} — build your own sets from your library`}
        actions={
          <button type="button" className="btn btn-primary h-10 px-4 text-[13px]" onClick={() => ui.openNewPlaylist()}>
            <Plus size={15} /> New playlist
          </button>
        }
      />

      {playlists.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<ListMusic size={26} />}
          title="No playlists yet"
          description="Create a playlist, then add songs from anywhere in your library using the song menu."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => ui.openNewPlaylist()}>
              <Plus size={16} /> Create playlist
            </button>
          }
        />
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <button
            type="button"
            onClick={() => ui.openNewPlaylist()}
            className="group flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface/50 text-dim transition-colors hover:border-accent/50 hover:bg-surface hover:text-ink"
          >
            <span className="grid h-11 w-11 place-items-center rounded-full border border-line-strong transition-transform group-hover:scale-105">
              <Plus size={20} />
            </span>
            <span className="text-[12.5px] font-medium">New playlist</span>
          </button>
          {playlists.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} tracksById={tracksById} />
          ))}
        </div>
      )}
    </div>
  );
}
