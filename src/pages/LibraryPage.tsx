import {
  ArrowRight,
  Clock3,
  Disc3,
  FolderOpen,
  HardDrive,
  Heart,
  ListMusic,
  Music4,
  Plus,
  ShieldCheck,
  UploadCloud,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useStorageInfo } from '../hooks/useStorageInfo';
import { AlbumCard, PlaylistCard } from '../components/library/Cards';
import { PageHeader, SectionHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { formatBytes, formatDurationLong, formatRelativeTime } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { useUI } from '../state/UIProvider';

export default function LibraryPage() {
  const { tracks, albums, artists, playlists, likedTracks, recent, totalDuration } = useLibrary();
  const { info } = useStorageInfo();
  const ui = useUI();

  const stats = [
    { label: 'Songs', value: tracks.length, icon: Music4, to: '/songs', hint: formatDurationLong(totalDuration) },
    { label: 'Albums', value: albums.length, icon: Disc3, to: '/albums', hint: `${artists.length} artists` },
    { label: 'Playlists', value: playlists.length, icon: ListMusic, to: '/playlists', hint: 'Made by you' },
    { label: 'Liked', value: likedTracks.length, icon: Heart, to: '/liked', hint: 'Favourites' },
  ];

  if (tracks.length === 0) {
    return (
      <div>
        <PageHeader eyebrow="Collection" title="My Library" subtitle="Everything you import lands here — private and offline." />
        <EmptyState
          className="mt-6"
          icon={<FolderOpen size={26} />}
          title="Your library is empty"
          description="Import audio files you already own to start. Nothing is uploaded anywhere — your songs stay in this browser."
          action={
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => ui.openUpload()}>
              <UploadCloud size={16} /> Import music
            </button>
          }
          secondaryAction={
            <Link to="/settings" className="btn btn-ghost h-10 px-4 text-sm">
              Storage & backups
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Collection"
        title="My Library"
        subtitle={`${tracks.length} songs · ${albums.length} albums · ${artists.length} artists · ${formatDurationLong(totalDuration)}`}
        actions={
          <>
            <button type="button" className="btn btn-ghost h-10 px-4 text-[13px]" onClick={() => ui.openNewPlaylist()}>
              <Plus size={15} /> New playlist
            </button>
            <button type="button" className="btn btn-primary h-10 px-4 text-[13px]" onClick={() => ui.openUpload()}>
              <UploadCloud size={15} /> Import music
            </button>
          </>
        }
      />

      <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-label="Library statistics">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <Link
              key={stat.label}
              to={stat.to}
              className="group rounded-2xl border border-line bg-surface p-4 transition-all duration-300 hover:border-line-strong hover:bg-surface-strong"
            >
              <div className="flex items-center justify-between">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-bg-elev/50 text-accent">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <ArrowRight size={14} className="text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
              </div>
              <p className="mt-3 text-2xl font-semibold tabular-nums tracking-tight text-ink">{stat.value}</p>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-faint">{stat.label}</p>
              <p className="mt-1 truncate text-[11.5px] text-dim">{stat.hint}</p>
            </Link>
          );
        })}
      </section>

      <section className="grid gap-2.5 sm:grid-cols-2">
        <Link to="/liked" className="group flex items-center gap-3 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-rose-500/80 to-pink-700/80 px-4 py-4 text-white">
          <Heart size={26} fill="currentColor" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold">Liked Songs</p>
            <p className="text-[11.5px] text-white/70">{likedTracks.length} favourites</p>
          </div>
          <ArrowRight size={16} className="opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
        </Link>
        <Link to="/recent" className="group flex items-center gap-3 overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-indigo-500/80 to-violet-700/80 px-4 py-4 text-white">
          <Clock3 size={26} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold">Recently Played</p>
            <p className="text-[11.5px] text-white/70">
              {recent[0] ? `Last played ${formatRelativeTime(recent[0].playedAt).toLowerCase()}` : 'No history yet'}
            </p>
          </div>
          <ArrowRight size={16} className="opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
        </Link>
      </section>

      {albums.length > 0 && (
        <section>
          <SectionHeader title="Recently added albums" href="/albums" />
          <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
            {albums.slice(0, 10).map((album) => (
              <AlbumCard key={album.id} album={album} className="w-[148px] shrink-0 snap-start sm:w-[172px]" />
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionHeader title="Playlists" subtitle={`${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`} href="/playlists" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
          {playlists.slice(0, 9).map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} tracksById={new Map(tracks.map((track) => [track.id, track]))} />
          ))}
        </div>
      </section>

      {artists.length > 0 && (
        <section>
          <SectionHeader title="Artists in your library" href="/artists" />
          <div className="flex flex-wrap gap-2">
            {artists.slice(0, 12).map((artist) => (
              <Link
                key={artist.id}
                to={`/artists/${artist.id}`}
                className="inline-flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-3 text-[12px] text-dim transition-colors hover:border-line-strong hover:text-ink"
              >
                <span className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-accent-2/70 to-accent/70 text-[9px] font-bold text-white">
                  {artist.name.slice(0, 1).toUpperCase()}
                </span>
                {artist.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-3xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-bg-elev/60 text-accent">
              <HardDrive size={18} aria-hidden="true" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-ink">Browser storage</p>
              <p className="mt-0.5 text-[11.5px] text-dim">
                {info?.supported
                  ? `${formatBytes(info.usage)} used${info.quota ? ` of ~${formatBytes(info.quota)} available` : ''}`
                  : 'Storage estimates are not available in this browser.'}
              </p>
            </div>
          </div>
          <Link to="/settings" className="btn btn-ghost h-9 px-4 text-xs">
            Manage storage
          </Link>
        </div>
        {info?.supported && info.quota > 0 && (
          <div className="mt-4">
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2"
                style={{ width: `${Math.min(100, (info.usage / info.quota) * 100)}%` }}
              />
            </div>
            <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-dim">
              <ShieldCheck size={12} className={info.persisted ? 'text-emerald-400' : 'text-amber-400'} aria-hidden="true" />
              {info.persisted ? 'Persistent storage granted — the browser will not evict your music.' : 'Request persistent storage in Settings so the browser keeps your music.'}
            </p>
          </div>
        )}
        <div className="mt-3 flex items-center gap-2 text-[11px] text-faint">
          <Users size={12} aria-hidden="true" /> Only this browser can see this library.
        </div>
      </section>
    </div>
  );
}
