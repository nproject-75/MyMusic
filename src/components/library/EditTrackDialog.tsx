import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { compressArtwork, extractPalette } from '../../lib/artwork';
import { setLyrics, updateArtwork, updateTrack } from '../../lib/library';
import { useObjectUrl } from '../../lib/objectUrl';
import { useLibrary } from '../../state/LibraryProvider';
import { useUI } from '../../state/UIProvider';
import { Artwork } from '../ui/Artwork';
import { Modal } from '../ui/Modal';

interface FormState {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNo: string;
  discNo: string;
  year: string;
  genre: string;
  lyrics: string;
}

const EMPTY: FormState = {
  title: '',
  artist: '',
  album: '',
  albumArtist: '',
  trackNo: '',
  discNo: '',
  year: '',
  genre: '',
  lyrics: '',
};

export function EditTrackDialog() {
  const { editTrackId, closeTrackEditor, toast } = useUI();
  const { tracksById, requestDeleteTrack } = useLibrary();
  const track = editTrackId ? tracksById.get(editTrackId) : null;
  const [form, setForm] = useState<FormState>(EMPTY);
  const [artwork, setArtwork] = useState<Blob | null>(null);
  const [artworkTouched, setArtworkTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const previewBlob = artworkTouched ? artwork : (track?.artwork ?? null);
  const previewUrl = useObjectUrl(previewBlob);

  useEffect(() => {
    if (!track) return;
    setForm({
      title: track.title,
      artist: track.artist,
      album: track.album,
      albumArtist: track.albumArtist,
      trackNo: track.trackNo ? String(track.trackNo) : '',
      discNo: track.discNo ? String(track.discNo) : '',
      year: track.year ? String(track.year) : '',
      genre: track.genre ?? '',
      lyrics: track.lyrics ?? '',
    });
    setArtwork(track.artwork ?? null);
    setArtworkTouched(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id]);

  if (!track) return null;

  const update = (key: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const handleCover = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file for the cover.');
      return;
    }
    try {
      const compressed = await compressArtwork(file, 640);
      setArtwork(compressed);
      setArtworkTouched(true);
    } catch {
      setError('That image could not be read.');
    }
  };

  const save = async () => {
    if (!form.title.trim()) {
      setError('A title is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateTrack(track.id, {
        title: form.title.trim(),
        artist: form.artist.trim() || 'Unknown Artist',
        album: form.album.trim() || 'Unknown Album',
        albumArtist: (form.albumArtist.trim() || form.artist.trim() || 'Unknown Artist'),
        trackNo: form.trackNo ? Number(form.trackNo) : undefined,
        discNo: form.discNo ? Number(form.discNo) : undefined,
        year: form.year ? Number(form.year) : undefined,
        genre: form.genre.trim() || undefined,
        lyrics: form.lyrics.trim() || undefined,
      });
      if (artworkTouched) {
        const palette = artwork ? await extractPalette(artwork) : null;
        await updateArtwork(track.id, artwork, palette?.accent, palette?.accentAlt);
      }
      const lyricsChanged = (form.lyrics.trim() || undefined) !== (track.lyrics || undefined);
      if (lyricsChanged && form.lyrics.trim()) await setLyrics(track.id, form.lyrics);
      toast({ variant: 'success', title: 'Song details updated', description: `“${form.title.trim()}” was saved.` });
      closeTrackEditor();
    } catch {
      setError('Those changes could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const removeSong = async () => {
    closeTrackEditor();
    await requestDeleteTrack(track.id);
  };

  return (
    <Modal
      open
      onClose={closeTrackEditor}
      title="Edit song details"
      description="Changes are saved locally and update every playlist and album view."
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost mr-auto h-10 px-3 text-sm text-red-300 hover:text-red-200" onClick={() => void removeSong()}>
            <Trash2 size={15} /> Delete song
          </button>
          <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={closeTrackEditor}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="flex flex-col items-center gap-2 sm:w-40">
          <div className="relative">
            {previewUrl ? (
              <img src={previewUrl} alt="Cover preview" className="h-36 w-36 rounded-2xl object-cover shadow-art" />
            ) : (
              <Artwork blob={null} seed={`${form.title} ${form.artist}`} className="h-36 w-36" rounded="rounded-2xl" sizeHint="large" />
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              void handleCover(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <div className="flex gap-1">
            <button type="button" className="btn btn-ghost h-8 px-2.5 text-[11px]" onClick={() => fileRef.current?.click()}>
              <ImagePlus size={13} /> Change
            </button>
            {previewBlob && (
              <button
                type="button"
                className="btn btn-ghost h-8 px-2.5 text-[11px] text-red-300 hover:text-red-200"
                onClick={() => {
                  setArtwork(null);
                  setArtworkTouched(true);
                }}
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3">
          <label className="col-span-2 block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Title</span>
            <input className="field" value={form.title} onChange={update('title')} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Artist</span>
            <input className="field" value={form.artist} onChange={update('artist')} placeholder="Unknown Artist" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Album artist</span>
            <input className="field" value={form.albumArtist} onChange={update('albumArtist')} placeholder="Same as artist" />
          </label>
          <label className="col-span-2 block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Album</span>
            <input className="field" value={form.album} onChange={update('album')} placeholder="Unknown Album" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Track #</span>
            <input className="field" value={form.trackNo} onChange={update('trackNo')} inputMode="numeric" placeholder="—" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Disc #</span>
            <input className="field" value={form.discNo} onChange={update('discNo')} inputMode="numeric" placeholder="—" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Year</span>
            <input className="field" value={form.year} onChange={update('year')} inputMode="numeric" placeholder="—" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Genre</span>
            <input className="field" value={form.genre} onChange={update('genre')} placeholder="—" />
          </label>
        </div>
      </div>

      <label className="mt-4 block">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Lyrics</span>
        <textarea
          className="field min-h-[120px] resize-y text-sm leading-relaxed"
          value={form.lyrics}
          onChange={update('lyrics')}
          placeholder="Add your own lyrics. Stored only on this device."
        />
      </label>

      {error && <p className="mt-3 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
      <p className="mt-3 truncate text-[11px] text-faint">
        {track.fileName} · {Math.round(track.duration / 60)}:{String(Math.floor(track.duration % 60)).padStart(2, '0')} · {track.mimeType}
      </p>
    </Modal>
  );
}
