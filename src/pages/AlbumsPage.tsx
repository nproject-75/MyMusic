import { Disc3, UploadCloud } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AlbumCard } from '../components/library/Cards';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { formatDurationLong } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { useUI } from '../state/UIProvider';

type AlbumSort = 'recent' | 'title' | 'artist' | 'year';

const SORTS: { value: AlbumSort; label: string }[] = [
  { value: 'recent', label: 'Recently added' },
  { value: 'title', label: 'Album title' },
  { value: 'artist', label: 'Artist' },
  { value: 'year', label: 'Year' },
];

export default function AlbumsPage() {
  const { albums, tracks, totalDuration } = useLibrary();
  const ui = useUI();
  const [sort, setSort] = useState<AlbumSort>('recent');

  const sorted = useMemo(() => {
    const copy = [...albums];
    switch (sort) {
      case 'title':
        return copy.sort((a, b) => a.title.localeCompare(b.title));
      case 'artist':
        return copy.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
      case 'year':
        return copy.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
      case 'recent':
      default:
        return copy.sort((a, b) => b.addedAt - a.addedAt);
    }
  }, [albums, sort]);

  return (
    <div>
      <PageHeader
        eyebrow="Library"
        title="Albums"
        subtitle={`${albums.length} ${albums.length === 1 ? 'album' : 'albums'} across ${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'} · ${formatDurationLong(totalDuration)}`}
        actions={
          <label className="flex items-center gap-2 text-[11.5px] text-dim">
            <span className="hidden sm:inline">Sort</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as AlbumSort)}
              className="h-10 rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none transition-colors hover:border-line-strong"
              aria-label="Sort albums"
            >
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        }
      />

      {albums.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Disc3 size={26} />}
          title="No albums yet"
          description="Albums are created automatically from the tags in your files. Import some music to see them here."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => ui.openUpload()}>
              <UploadCloud size={16} /> Import music
            </button>
          }
        />
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {sorted.map((album) => (
            <AlbumCard key={album.id} album={album} />
          ))}
        </div>
      )}
    </div>
  );
}
