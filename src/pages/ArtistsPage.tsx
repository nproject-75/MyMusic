import { Search, UploadCloud, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ArtistCard } from '../components/library/Cards';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { useLibrary } from '../state/LibraryProvider';
import { useUI } from '../state/UIProvider';

export default function ArtistsPage() {
  const { artists } = useLibrary();
  const ui = useUI();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const lower = query.trim().toLowerCase();
    if (!lower) return artists;
    return artists.filter((artist) => artist.name.toLowerCase().includes(lower) || artist.albums.some((album) => album.title.toLowerCase().includes(lower)));
  }, [artists, query]);

  return (
    <div>
      <PageHeader
        eyebrow="Library"
        title="Artists"
        subtitle={`${artists.length} ${artists.length === 1 ? 'artist' : 'artists'} in your collection`}
        actions={
          artists.length > 0 ? (
            <div className="relative w-full sm:w-64">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                className="field pl-9 pr-9"
                placeholder="Search artists"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search artists"
                type="search"
              />
              {query && (
                <button type="button" className="icon-btn absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2" onClick={() => setQuery('')} aria-label="Clear search">
                  <X size={14} />
                </button>
              )}
            </div>
          ) : undefined
        }
      />

      {artists.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Users size={26} />}
          title="No artists yet"
          description="Artists come from your files' tags. Import music and they will appear automatically."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => ui.openUpload()}>
              <UploadCloud size={16} /> Import music
            </button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Search size={24} />}
          title={`No artists match “${query}”`}
          description="Try a shorter search term."
          action={
            <button type="button" className="btn btn-ghost h-9 px-4 text-xs" onClick={() => setQuery('')}>
              Clear search
            </button>
          }
        />
      ) : (
        <div className="mt-7 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {filtered.map((artist) => (
            <ArtistCard key={artist.id} artist={artist} />
          ))}
        </div>
      )}
    </div>
  );
}
