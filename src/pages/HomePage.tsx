import {
  ArrowRight,
  Clock3,
  Heart,
  Library,
  ListMusic,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  WifiOff,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AlbumCard } from '../components/library/Cards';
import { SectionHeader } from '../components/layout/PageHeader';
import { Artwork } from '../components/ui/Artwork';
import { EmptyState } from '../components/ui/EmptyState';
import { cn, formatCount, formatDurationLong, formatRelativeTime } from '../lib/utils';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';
import type { QueueOrigin, Track } from '../types';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function HomePage() {
  const { tracks, albums, artists, playlists, recent, likedTracks, loading, totalDuration } = useLibrary();
  const player = usePlayer();
  const ui = useUI();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="skeleton h-10 w-56 rounded-xl" />
        <div className="skeleton h-44 rounded-3xl" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="skeleton h-14 rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="skeleton aspect-square rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (tracks.length === 0) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="relative overflow-hidden rounded-[32px] border border-line bg-surface px-6 py-12 text-center shadow-glass sm:px-12 sm:py-16">
          <div className="pointer-events-none absolute inset-0 opacity-60" aria-hidden="true">
            <div className="absolute -left-20 -top-24 h-64 w-64 rounded-full bg-accent/30 blur-[90px]" />
            <div className="absolute -right-16 top-10 h-64 w-64 rounded-full bg-accent-2/20 blur-[100px]" />
          </div>
          <div className="relative">
            <span className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-[22px] bg-gradient-to-br from-accent-2 to-accent text-white shadow-[0_18px_40px_-16px_var(--glow)]">
              <Library size={28} aria-hidden="true" />
            </span>
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">Welcome to MyMusic</p>
            <h1 className="mt-3 text-balance text-[clamp(1.9rem,4vw,2.9rem)] font-semibold leading-[1.08] tracking-[-0.03em] text-ink">
              Your music, beautifully yours.
            </h1>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-dim">
              Import the audio files you already own and build a private, offline-first library. Everything is stored inside this
              browser — no accounts, no uploads, no tracking.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
              <button type="button" className="btn btn-primary h-11 px-6 text-sm" onClick={() => ui.openUpload()}>
                <UploadCloud size={17} aria-hidden="true" /> Import music
              </button>
              <Link to="/settings" className="btn btn-ghost h-11 px-5 text-sm">
                Storage & backups
              </Link>
            </div>
            <p className="mt-4 text-[11.5px] text-faint">MP3 · AAC · M4A · FLAC · WAV · OGG · Opus — up to whatever your browser supports</p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <Feature icon={<ShieldCheck size={18} />} title="Private by design" description="Audio files are stored in this browser's IndexedDB. Nothing is uploaded to a server." />
          <Feature icon={<WifiOff size={18} />} title="Works offline" description="Install MyMusic as an app and keep playing your imported songs with no connection." />
          <Feature icon={<Sparkles size={18} />} title="Organised your way" description="Albums, artists, playlists, favourites, lyrics, queue and play history — all editable." />
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11px] text-faint">
          <span>No copyrighted streaming services</span>
          <span aria-hidden="true">·</span>
          <span>No paid APIs</span>
          <span aria-hidden="true">·</span>
          <span>Your files stay yours</span>
        </div>
      </div>
    );
  }

  const continueTrack = player.currentTrack ?? recent[0]?.track ?? tracks[0];
  const continueOrigin: QueueOrigin = player.origin ?? { label: 'Your library', href: '/songs' };
  const onRepeat = [...tracks]
    .filter((track) => track.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount || b.addedAt - a.addedAt)
    .slice(0, 5);
  const recentAlbums = albums.slice(0, 12);
  const recentTracks = recent.slice(0, 5).map((entry) => entry.track);
  const quickPlaylists = playlists.slice(0, 4);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">{greeting()}</p>
          <h1 className="mt-1.5 text-[clamp(1.8rem,3.6vw,2.7rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink">
            {player.currentTrack ? 'Welcome back' : 'Your library'}
          </h1>
          <p className="mt-1.5 text-[13px] text-dim">
            {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} · {albums.length} {albums.length === 1 ? 'album' : 'albums'} · {artists.length}{' '}
            {artists.length === 1 ? 'artist' : 'artists'} · {formatDurationLong(totalDuration)} of music in your library
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-ghost h-10 px-4 text-[13px]" onClick={() => ui.openNewPlaylist()}>
            <Plus size={15} aria-hidden="true" /> New playlist
          </button>
          <button type="button" className="btn btn-primary h-10 px-4 text-[13px]" onClick={() => ui.openUpload()}>
            <UploadCloud size={15} aria-hidden="true" /> Import music
          </button>
        </div>
      </header>

      {continueTrack && (
        <section
          className="relative overflow-hidden rounded-3xl border border-line p-4 sm:p-6"
          style={{
            background: `linear-gradient(120deg, color-mix(in srgb, ${continueTrack.accent ?? 'var(--accent)'} 26%, var(--bg-elev)), color-mix(in srgb, var(--bg-elev) 88%, transparent) 60%)`,
          }}
        >
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <Artwork
              blob={continueTrack.artwork}
              seed={`${continueTrack.album} ${continueTrack.artist}`}
              alt={`${continueTrack.album} artwork`}
              className="h-32 w-32 shadow-art sm:h-36 sm:w-36"
              rounded="rounded-2xl"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">
                {player.currentTrack
                  ? 'Now playing'
                  : continueTrack.lastPlayedAt
                    ? 'Pick up where you left off'
                    : 'Recently added'}
              </p>
              <h2 className="mt-1.5 truncate text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{continueTrack.title}</h2>
              <p className="mt-1 truncate text-sm text-dim">
                {continueTrack.artist} · {continueTrack.album}
              </p>
              {player.currentTrack?.id === continueTrack.id && (
                <div className="mt-3 flex items-center gap-2">
                  <div className="h-1 w-full max-w-xs overflow-hidden rounded-full bg-line-strong">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${player.duration ? Math.min(100, (player.currentTime / player.duration) * 100) : 0}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-faint">{formatRelativeTime(continueTrack.lastPlayedAt)}</span>
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
              <button
                type="button"
                className="btn btn-primary h-11 px-5 text-sm"
                onClick={() => {
                  if (player.currentTrackId === continueTrack.id) {
                    if (!player.isPlaying) player.play();
                    ui.openNowPlaying();
                  } else {
                    player.playTrack(continueTrack, tracks, continueOrigin);
                  }
                }}
              >
                <Play size={16} fill="currentColor" /> {player.currentTrack ? (player.isPlaying ? 'Open player' : 'Resume') : 'Play'}
              </button>
              <button type="button" className="btn btn-ghost h-10 px-4 text-[12.5px]" onClick={() => ui.openNowPlaying()}>
                Visualizer <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3" aria-label="Quick access">
        <QuickAccess
          to="/liked"
          title="Liked Songs"
          subtitle={`${likedTracks.length} ${likedTracks.length === 1 ? 'song' : 'songs'}`}
          icon={<Heart size={18} fill="currentColor" />}
          gradient="from-rose-500 to-pink-600"
        />
        <QuickAccess
          to="/recent"
          title="Recently Played"
          subtitle={`${recent.length} ${recent.length === 1 ? 'song' : 'songs'} in history`}
          icon={<Clock3 size={18} />}
          gradient="from-indigo-500 to-violet-600"
        />
        {quickPlaylists.map((playlist) => (
          <QuickAccess
            key={playlist.id}
            to={`/playlists/${playlist.id}`}
            title={playlist.name}
            subtitle={`${playlist.trackIds.length} ${playlist.trackIds.length === 1 ? 'song' : 'songs'}`}
            icon={<ListMusic size={18} />}
            gradient="from-amber-500 to-orange-600"
          />
        ))}
      </section>

      {recentAlbums.length > 0 && (
        <section>
          <SectionHeader title="Recently added" subtitle="Fresh albums in your library" href="/albums" />
          <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
            {recentAlbums.map((album) => (
              <AlbumCard key={album.id} album={album} className="w-[148px] shrink-0 snap-start sm:w-[172px]" />
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <SectionHeader title="Recently played" href="/recent" linkLabel="History" />
          {recentTracks.length > 0 ? (
            <ul className="space-y-0.5">
              {recentTracks.map((track) => (
                <MiniTrackRow
                  key={track.id}
                  track={track}
                  subtitle={recent.find((entry) => entry.track.id === track.id) ? formatRelativeTime(recent.find((entry) => entry.track.id === track.id)?.playedAt) : track.artist}
                  onPlay={() => player.playTrack(track, recentTracks, { label: 'Recently played', href: '/recent' })}
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Clock3 size={22} />}
              title="No listening history yet"
              description="Songs you play will show up here so you can jump back in."
              className="py-8"
            />
          )}
        </section>

        <section>
          <SectionHeader title="On repeat" subtitle="Your most played songs" />
          {onRepeat.length > 0 ? (
            <ul className="space-y-0.5">
              {onRepeat.map((track) => (
                <MiniTrackRow
                  key={track.id}
                  track={track}
                  subtitle={`${formatCount(track.playCount)} ${track.playCount === 1 ? 'play' : 'plays'}`}
                  onPlay={() => player.playTrack(track, onRepeat, { label: 'On repeat', href: '/songs' })}
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Sparkles size={22} />}
              title="Nothing on repeat yet"
              description="Play counts build up as you listen, and your most played songs will appear here."
              className="py-8"
            />
          )}
        </section>
      </div>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-line bg-surface px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-bg-elev/60 text-accent">
            <ShieldCheck size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">Your library lives on this device</p>
            <p className="truncate text-[11.5px] text-dim">Back up metadata regularly and request persistent storage to protect your library.</p>
          </div>
        </div>
        <button type="button" className="btn btn-ghost h-9 px-4 text-xs" onClick={() => navigate('/settings')}>
          Manage storage
        </button>
      </section>
    </div>
  );
}

function QuickAccess({
  to,
  title,
  subtitle,
  icon,
  gradient,
}: {
  to: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  gradient: string;
}) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 overflow-hidden rounded-2xl border border-line bg-surface pr-3 transition-all duration-300 hover:border-line-strong hover:bg-surface-strong"
    >
      <span className={cn('grid h-[58px] w-[58px] shrink-0 place-items-center bg-gradient-to-br text-white', gradient)}>{icon}</span>
      <span className="min-w-0 flex-1 py-3">
        <span className="block truncate text-[13.5px] font-semibold text-ink">{title}</span>
        <span className="mt-0.5 block truncate text-[11.5px] text-dim">{subtitle}</span>
      </span>
      <ArrowRight size={15} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
    </Link>
  );
}

function MiniTrackRow({ track, subtitle, onPlay }: { track: Track; subtitle: string; onPlay: () => void }) {
  return (
    <li>
      <button type="button" onClick={onPlay} className="group flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-surface">
        <Artwork blob={track.artwork} seed={`${track.album} ${track.artist}`} className="h-10 w-10" rounded="rounded-md" sizeHint="small" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{track.title}</span>
          <span className="block truncate text-[11.5px] text-dim">
            {track.artist}
            <span className="text-faint"> · {subtitle}</span>
          </span>
        </span>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-strong text-ink opacity-0 transition-opacity group-hover:opacity-100">
          <Play size={13} fill="currentColor" />
        </span>
      </button>
    </li>
  );
}

function Feature({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <span className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-bg-elev/50 text-accent">{icon}</span>
      <p className="mt-3 text-[13px] font-semibold text-ink">{title}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-dim">{description}</p>
    </div>
  );
}
