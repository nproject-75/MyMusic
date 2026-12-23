import { Check, Mic2, Pencil, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { setLyrics } from '../../lib/library';
import { usePlayer } from '../../state/PlayerProvider';
import { useUI } from '../../state/UIProvider';
import { EmptyState } from '../ui/EmptyState';

export function LyricsPanel() {
  const { currentTrack } = usePlayer();
  const { toast } = useUI();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEditing(false);
    setDraft(currentTrack?.lyrics ?? '');
  }, [currentTrack?.id, currentTrack?.lyrics]);

  if (!currentTrack) {
    return (
      <EmptyState
        icon={<Mic2 size={26} />}
        title="No song selected"
        description="Start playing a song to view or add your own lyrics."
        className="border-0"
      />
    );
  }

  const save = async () => {
    setSaving(true);
    try {
      await setLyrics(currentTrack.id, draft);
      toast({ variant: 'success', title: draft.trim() ? 'Lyrics saved' : 'Lyrics removed' });
      setEditing(false);
    } catch {
      toast({ variant: 'error', title: 'Could not save lyrics' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-3 pb-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Lyrics</p>
          <p className="mt-0.5 truncate text-xs text-dim">
            {currentTrack.title} · {currentTrack.artist}
          </p>
        </div>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraft(currentTrack.lyrics ?? '');
              setEditing(true);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink"
          >
            <Pencil size={11} aria-hidden="true" /> {currentTrack.lyrics ? 'Edit' : 'Add'}
          </button>
        )}
      </div>

      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Paste or type the lyrics for this song…"
            className="field min-h-[220px] flex-1 resize-none font-sans text-sm leading-relaxed"
            autoFocus
            aria-label="Lyrics text"
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => setEditing(false)}>
              <X size={14} /> Cancel
            </button>
            <button type="button" className="btn btn-primary h-9 px-3 text-xs" onClick={() => void save()} disabled={saving}>
              <Check size={14} /> Save lyrics
            </button>
          </div>
          <p className="text-[10.5px] leading-relaxed text-faint">
            Lyrics are stored only in this browser and are never uploaded anywhere.
          </p>
        </div>
      ) : currentTrack.lyrics ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <p className="lyrics-text text-ink/90">{currentTrack.lyrics}</p>
        </div>
      ) : (
        <EmptyState
          icon={<Mic2 size={24} />}
          title="No lyrics yet"
          description="Add your own lyrics to keep them with this song. They stay on this device."
          action={
            <button type="button" className="btn btn-primary h-9 px-4 text-xs" onClick={() => setEditing(true)}>
              Add lyrics
            </button>
          }
          className="border-0"
        />
      )}
    </div>
  );
}
