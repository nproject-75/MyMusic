import { Check, ListMusic, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPlaylist, searchTracks, updatePlaylist } from '../../lib/library';
import { cn, formatDurationLong } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { useUI } from '../../state/UIProvider';
import type { Playlist } from '../../types';
import { Artwork } from '../ui/Artwork';
import { Modal } from '../ui/Modal';

export function AddToPlaylistDialog() {
  const { addToPlaylistTrackIds, closeAddToPlaylist, openNewPlaylist } = useUI();
  const { playlists, addTracksToPlaylist, tracksById } = useLibrary();
  const trackIds = addToPlaylistTrackIds ?? [];
  const open = addToPlaylistTrackIds !== null;

  return (
    <Modal
      open={open}
      onClose={closeAddToPlaylist}
      title="Add to playlist"
      description={
        trackIds.length === 1
          ? 'Choose a playlist for this song.'
          : `Choose a playlist for these ${trackIds.length} songs.`
      }
      size="sm"
      footer={
        <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={closeAddToPlaylist}>
          Cancel
        </button>
      }
    >
      <div className="-mx-2 space-y-1">
        {playlists.map((playlist) => {
          const count = playlist.trackIds.length;
          return (
            <button
              key={playlist.id}
              type="button"
              onClick={() => {
                closeAddToPlaylist();
                if (trackIds.length > 0) void addTracksToPlaylist(playlist.id, trackIds);
              }}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-accent-2/70 to-accent/70 text-white">
                <ListMusic size={16} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink">{playlist.name}</span>
                <span className="block text-[11px] text-faint">
                  {count} {count === 1 ? 'song' : 'songs'} · {formatDurationLong(playlist.trackIds.reduce((sum, id) => sum + (tracksById.get(id)?.duration ?? 0), 0))}
                </span>
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            closeAddToPlaylist();
            openNewPlaylist(trackIds);
          }}
          className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-dashed border-line-strong text-accent">
            <Plus size={16} aria-hidden="true" />
          </span>
          <span className="text-[13px] font-medium text-ink">New playlist…</span>
        </button>

        {playlists.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-dim">You have no playlists yet. Create one to start collecting songs.</p>
        )}
      </div>
    </Modal>
  );
}

export function NewPlaylistDialog() {
  const { newPlaylistRequest, closeNewPlaylist, toast } = useUI();
  const { tracksById } = useLibrary();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const open = newPlaylistRequest !== null;
  const trackIds = newPlaylistRequest?.trackIds ?? [];

  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
    }
  }, [open]);

  const create = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const playlist = await createPlaylist(name, trackIds);
      if (description.trim()) await updatePlaylist(playlist.id, { description });
      toast({
        variant: 'success',
        title: 'Playlist created',
        description: `“${playlist.name}” ${trackIds.length > 0 ? `with ${trackIds.length} ${trackIds.length === 1 ? 'song' : 'songs'}` : 'is ready for music'}.`,
      });
      closeNewPlaylist();
      setName('');
      navigate(`/playlists/${playlist.id}`);
    } catch {
      toast({ variant: 'error', title: 'Could not create the playlist' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={closeNewPlaylist}
      title="New playlist"
      description={trackIds.length > 0 ? `${trackIds.length} selected ${trackIds.length === 1 ? 'song' : 'songs'} will be added.` : 'Give your playlist a name.'}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={closeNewPlaylist}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => void create()} disabled={!name.trim() || saving}>
            {saving ? 'Creating…' : 'Create playlist'}
          </button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Name</span>
          <input
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Late night drive"
            autoFocus
            maxLength={80}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Description (optional)</span>
          <input className="field" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What is this playlist for?" maxLength={160} />
        </label>
        {trackIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-2">
            {trackIds.slice(0, 3).map((id) => {
              const track = tracksById.get(id);
              return track ? (
                <span key={id} className="inline-flex max-w-[48%] items-center gap-1.5 rounded-full bg-bg-elev/60 py-0.5 pl-0.5 pr-2 text-[11px] text-dim">
                  <Artwork blob={track.artwork} seed={track.title} className="h-5 w-5" rounded="rounded-full" sizeHint="small" />
                  <span className="truncate">{track.title}</span>
                </span>
              ) : null;
            })}
            {trackIds.length > 3 && <span className="self-center px-1 text-[11px] text-faint">+{trackIds.length - 3} more</span>}
          </div>
        )}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}

export function TrackPickerDialog({ open, onClose, playlist }: { open: boolean; onClose: () => void; playlist: Playlist }) {
  const { tracks, addTracksToPlaylist } = useLibrary();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(new Set());
    }
  }, [open]);

  const existing = useMemo(() => new Set(playlist.trackIds), [playlist.trackIds]);
  const results = useMemo(() => searchTracks(tracks, query).slice(0, 300), [tracks, query]);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addSelected = async () => {
    if (selected.size === 0) return;
    await addTracksToPlaylist(playlist.id, [...selected]);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add songs"
      description={`Pick songs from your library to add to “${playlist.name}”.`}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => void addSelected()} disabled={selected.size === 0}>
            Add {selected.size > 0 ? `${selected.size} ` : ''}
            {selected.size === 1 ? 'song' : 'songs'}
          </button>
        </>
      }
    >
      <div className="relative mb-3">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
        <input
          className="field pl-9"
          placeholder="Search your library"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </div>
      <ul className="max-h-[46vh] space-y-0.5 overflow-y-auto pr-1">
        {results.map((track) => {
          const inPlaylist = existing.has(track.id);
          const isSelected = selected.has(track.id);
          return (
            <li key={track.id}>
              <button
                type="button"
                disabled={inPlaylist}
                onClick={() => toggle(track.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors',
                  inPlaylist ? 'opacity-50' : 'hover:bg-surface',
                )}
              >
                <span
                  className={cn(
                    'grid h-5 w-5 shrink-0 place-items-center rounded-md border transition-colors',
                    isSelected ? 'border-accent bg-accent text-white' : 'border-line-strong',
                  )}
                >
                  {isSelected && <Check size={12} />}
                </span>
                <Artwork blob={track.artwork} seed={track.title} className="h-9 w-9" rounded="rounded-md" sizeHint="small" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-ink">{track.title}</span>
                  <span className="block truncate text-[11px] text-faint">{track.artist}</span>
                </span>
                {inPlaylist && <span className="shrink-0 text-[10px] uppercase tracking-wide text-faint">In playlist</span>}
              </button>
            </li>
          );
        })}
        {results.length === 0 && <li className="px-2 py-8 text-center text-sm text-dim">No songs match “{query}”.</li>}
      </ul>
    </Modal>
  );
}
