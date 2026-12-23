import {
  ArrowLeft,
  Download,
  FileJson,
  ListMusic,
  ListPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Trash2,
  Music4,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { TrackPickerDialog } from '../components/library/PlaylistDialogs';
import { TrackList } from '../components/library/TrackList';
import { Artwork } from '../components/ui/Artwork';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { buildM3U, buildPlaylistExport, downloadFile, safeFileName } from '../lib/backup';
import { deletePlaylist, reorderPlaylistTracks, updatePlaylist } from '../lib/library';
import { formatDurationLong, pluralize } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';
import type { Track } from '../types';

export default function PlaylistDetailPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  const { playlistsById, tracksById, tracks } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const navigate = useNavigate();
  const playlist = playlistId ? playlistsById.get(playlistId) : undefined;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!playlist) return;
    setName(playlist.name);
    setDescription(playlist.description ?? '');
  }, [playlist?.id, playlist?.name, playlist?.description]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  if (!playlist) {
    return (
      <div>
        <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => window.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>
        <EmptyState
          className="mt-6"
          icon={<ListMusic size={26} />}
          title="Playlist not found"
          description="This playlist may have been deleted."
          action={
            <Link to="/playlists" className="btn btn-primary h-10 px-4 text-sm">
              Browse playlists
            </Link>
          }
        />
      </div>
    );
  }

  const playlistTracks = playlist.trackIds.map((id) => tracksById.get(id)).filter((track): track is Track => Boolean(track));
  const cover = playlistTracks.find((track) => track.artwork) ?? playlistTracks[0];
  const duration = playlistTracks.reduce((sum, track) => sum + track.duration, 0);
  const origin = { label: playlist.name, href: `/playlists/${playlist.id}` };

  const saveDetails = async () => {
    await updatePlaylist(playlist.id, { name, description });
    setRenameOpen(false);
    ui.toast({ variant: 'success', title: 'Playlist updated' });
  };

  const removeTrack = async (track: Track) => {
    const index = playlist.trackIds.indexOf(track.id);
    const previous = playlist.trackIds;
    await updatePlaylist(playlist.id, { trackIds: previous.filter((id) => id !== track.id) });
    ui.toast({
      title: 'Removed from playlist',
      description: `“${track.title}” was removed. Your library copy is untouched.`,
      action: {
        label: 'Undo',
        onClick: () => {
          const restored = [...previous];
          restored.splice(Math.max(0, index), 0, track.id);
          void updatePlaylist(playlist.id, { trackIds: restored });
        },
      },
    });
  };

  const handleDelete = async () => {
    const confirmed = await ui.confirm({
      title: `Delete “${playlist.name}”?`,
      description: 'The playlist will be removed. The songs themselves stay in your library.',
      confirmLabel: 'Delete playlist',
      tone: 'danger',
    });
    if (!confirmed) return;
    await deletePlaylist(playlist.id);
    ui.toast({ title: 'Playlist deleted', description: `“${playlist.name}” was removed.` });
    navigate('/playlists');
  };

  const exportJson = () => {
    const payload = buildPlaylistExport([playlist], tracks);
    downloadFile(`${safeFileName(playlist.name)}.json`, JSON.stringify(payload, null, 2), 'application/json');
    ui.toast({ variant: 'success', title: 'Playlist exported', description: 'JSON file downloaded.' });
  };

  const exportM3u = () => {
    downloadFile(`${safeFileName(playlist.name)}.m3u8`, buildM3U(playlist, tracks), 'audio/x-mpegurl');
    ui.toast({ variant: 'success', title: 'M3U playlist exported', description: 'Open it in any desktop music player.' });
  };

  return (
    <div>
      <div className="relative -mx-4 -mt-5 overflow-hidden px-4 pb-6 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 lg:-mx-8 lg:px-8">
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${cover?.accent ?? 'var(--accent)'} 26%, transparent), transparent 84%)` }}
          aria-hidden="true"
        />
        <div className="relative mb-5 flex items-center justify-between">
          <button type="button" className="inline-flex items-center gap-1.5 text-xs font-medium text-dim transition-colors hover:text-ink" onClick={() => window.history.back()}>
            <ArrowLeft size={14} /> Back
          </button>
          <div className="relative" ref={menuRef}>
            <button type="button" className="icon-btn border border-line bg-surface" onClick={() => setMenuOpen((open) => !open)} aria-label="Playlist options" aria-expanded={menuOpen}>
              <MoreHorizontal size={18} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full z-40 mt-2 w-52 animate-scale-in rounded-2xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_96%,transparent)] p-1.5 shadow-glass backdrop-blur-2xl">
                <MenuButton
                  icon={<Pencil size={14} />}
                  onClick={() => {
                    setMenuOpen(false);
                    setRenameOpen(true);
                  }}
                >
                  Rename & edit
                </MenuButton>
                <MenuButton
                  icon={<Plus size={14} />}
                  onClick={() => {
                    setMenuOpen(false);
                    setPickerOpen(true);
                  }}
                >
                  Add songs
                </MenuButton>
                <div className="divider mx-1 my-1" />
                <MenuButton
                  icon={<FileJson size={14} />}
                  onClick={() => {
                    setMenuOpen(false);
                    exportJson();
                  }}
                >
                  Export playlist (JSON)
                </MenuButton>
                <MenuButton
                  icon={<Download size={14} />}
                  onClick={() => {
                    setMenuOpen(false);
                    exportM3u();
                  }}
                >
                  Export as M3U
                </MenuButton>
                <div className="divider mx-1 my-1" />
                <MenuButton
                  icon={<Trash2 size={14} />}
                  tone="danger"
                  onClick={() => {
                    setMenuOpen(false);
                    void handleDelete();
                  }}
                >
                  Delete playlist
                </MenuButton>
              </div>
            )}
          </div>
        </div>

        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end">
          {cover ? (
            <Artwork
              blob={cover.artwork}
              seed={`${playlist.name} ${playlist.id}`}
              alt={`${playlist.name} cover`}
              className="h-36 w-36 shadow-art sm:h-44 sm:w-44"
              rounded="rounded-2xl"
              sizeHint="large"
            />
          ) : (
            <div className="grid h-36 w-36 place-items-center rounded-2xl bg-gradient-to-br from-accent/40 to-bg-elev shadow-art sm:h-44 sm:w-44">
              <ListMusic size={44} className="text-white/60" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">Playlist</p>
            <h1 className="mt-1.5 text-balance text-[clamp(1.7rem,4vw,2.6rem)] font-semibold leading-[1.06] tracking-[-0.03em] text-ink">{playlist.name}</h1>
            {playlist.description && <p className="mt-2 max-w-xl text-sm leading-relaxed text-dim">{playlist.description}</p>}
            <p className="mt-2 text-sm text-dim">
              {playlistTracks.length} {pluralize(playlistTracks.length, 'song')} · {formatDurationLong(duration)}
              {playlist.trackIds.length !== playlistTracks.length && ' · some songs are missing'}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-primary h-10 px-4 text-[13px]"
                onClick={() => player.playQueue(playlistTracks.map((track) => track.id), 0, origin)}
                disabled={playlistTracks.length === 0}
              >
                <Play size={15} fill="currentColor" /> Play
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  if (!player.shuffle) player.toggleShuffle();
                  player.playQueue(playlistTracks.map((track) => track.id), 0, origin);
                }}
                disabled={playlistTracks.length === 0}
              >
                <Shuffle size={15} /> Shuffle
              </button>
              <button type="button" className="btn btn-ghost h-10 px-4 text-[13px]" onClick={() => setPickerOpen(true)}>
                <Plus size={15} /> Add songs
              </button>
              <button
                type="button"
                className="btn btn-ghost h-10 px-4 text-[13px]"
                onClick={() => {
                  player.addToQueue(playlistTracks.map((track) => track.id));
                  ui.toast({ title: 'Added to queue', description: `${playlistTracks.length} songs from “${playlist.name}”.` });
                }}
                disabled={playlistTracks.length === 0}
              >
                <ListPlus size={15} /> Add to queue
              </button>
            </div>
          </div>
        </div>
      </div>

      {playlistTracks.length > 0 ? (
        <TrackList
          tracks={playlistTracks}
          origin={origin}
          onRemoveTrack={(track) => void removeTrack(track)}
          removeLabel="Remove from playlist"
          onReorder={(from, to) => void reorderPlaylistTracks(playlist.id, from, to)}
        />
      ) : (
        <EmptyState
          icon={<Music4 size={26} />}
          title="This playlist is empty"
          description="Add songs from your library. You can also use the song menu in any list to add tracks here."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => setPickerOpen(true)}>
              <Plus size={16} /> Add songs
            </button>
          }
        />
      )}

      <TrackPickerDialog open={pickerOpen} onClose={() => setPickerOpen(false)} playlist={playlist} />

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Playlist details"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={() => setRenameOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => void saveDetails()} disabled={!name.trim()}>
              Save
            </button>
          </>
        }
      >
        <div className="space-y-3 pb-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Name</span>
            <input className="field" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Description</span>
            <textarea className="field min-h-[80px] resize-y" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} />
          </label>
        </div>
      </Modal>
    </div>
  );
}

function MenuButton({
  icon,
  children,
  onClick,
  tone = 'default',
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  tone?: 'default' | 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        tone === 'danger'
          ? 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-red-400 transition-colors hover:bg-red-500/10'
          : 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-dim transition-colors hover:bg-surface hover:text-ink'
      }
    >
      <span className="opacity-80">{icon}</span>
      {children}
    </button>
  );
}
