import { ListMusic, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn, formatDurationLong } from '../../lib/utils';
import { artistPath } from '../../lib/routes';
import { hasCloudCopy, sourceOf } from '../../lib/trackRef';
import { SourceBadge } from './SourceBadge';
import { usePlayer } from '../../state/PlayerProvider';
import type { AlbumGroup, ArtistGroup, Playlist, Track } from '../../types';
import { Artwork } from '../ui/Artwork';

export function AlbumCard({ album, className }: { album: AlbumGroup; className?: string }) {
  const player = usePlayer();
  // Provenance badge: prefer a deduped (offline-available) track, then any
  // cloud track, else the album is device-only.
  const badgeTrack =
    album.tracks.find((track) => track.availableOffline) ??
    album.tracks.find((track) => hasCloudCopy(track) || sourceOf(track) === 'cloud') ??
    album.tracks[0];
  return (
    <div className={cn('group relative', className)}>
      <div className="relative overflow-hidden rounded-xl">
        <Link to={`/albums/${album.id}`} className="block" aria-label={`${album.title} by ${album.artist}`}>
          <Artwork
            blob={album.artwork}
            url={album.tracks.find((track) => track.artworkUrl)?.artworkUrl}
            seed={`${album.title} ${album.artist}`}
            alt={`${album.title} artwork`}
            className="aspect-square w-full shadow-art transition-transform duration-500 group-hover:scale-[1.02]"
            rounded="rounded-xl"
          />
        </Link>
        {badgeTrack && (
          <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/45 px-1.5 py-0.5 backdrop-blur-sm">
            <SourceBadge track={badgeTrack} />
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            player.playQueue(album.tracks.map((track) => track.id), 0, { label: album.title, href: `/albums/${album.id}` });
          }}
          className="absolute bottom-2.5 right-2.5 grid h-10 w-10 translate-y-2 place-items-center rounded-full bg-white/95 text-black opacity-0 shadow-lg backdrop-blur transition-all duration-300 hover:scale-105 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover:translate-y-0 group-hover:opacity-100"
          aria-label={`Play ${album.title}`}
        >
          <Play size={16} fill="currentColor" className="ml-0.5" />
        </button>
      </div>
      <Link to={`/albums/${album.id}`} className="mt-2.5 block truncate text-[13.5px] font-medium text-ink hover:underline">
        {album.title}
      </Link>
      <Link
        to={artistPath(album.artist)}
        className="mt-0.5 block truncate text-[12px] text-dim transition-colors hover:text-ink hover:underline"
      >
        {album.artist}
      </Link>
    </div>
  );
}

export function ArtistCard({ artist, className }: { artist: ArtistGroup; className?: string }) {
  return (
    <Link to={artistPath(artist.name)} className={cn('group block text-center', className)}>
      <div className="relative mx-auto w-full overflow-hidden rounded-full">
        <Artwork
          blob={artist.artwork}
          seed={artist.name}
          label={artist.name}
          showInitials
          alt={`${artist.name} artwork`}
          className="aspect-square w-full shadow-art transition-transform duration-500 group-hover:scale-[1.03]"
          rounded="rounded-full"
          sizeHint="large"
        />
      </div>
      <p className="mt-3 truncate text-[13.5px] font-medium text-ink group-hover:underline">{artist.name}</p>
      <p className="mt-0.5 truncate text-[11.5px] text-dim">
        {artist.tracks.length} {artist.tracks.length === 1 ? 'song' : 'songs'}
      </p>
    </Link>
  );
}

export function PlaylistCard({ playlist, tracksById }: { playlist: Playlist; tracksById: Map<string, Track> }) {
  const tracks = playlist.trackIds.map((id) => tracksById.get(id)).filter((track): track is Track => Boolean(track));
  const cover = tracks.find((track) => track.artwork) ?? tracks[0];
  return (
    <Link to={`/playlists/${playlist.id}`} className="group block">
      <div className="relative overflow-hidden rounded-xl border border-line bg-surface">
        {cover ? (
          <Artwork
            blob={cover.artwork}
            seed={`${playlist.name} ${playlist.id}`}
            alt={`${playlist.name} cover`}
            className="aspect-square w-full transition-transform duration-500 group-hover:scale-[1.02]"
            rounded="rounded-none"
          />
        ) : (
          <div className="grid aspect-square w-full place-items-center bg-gradient-to-br from-[color-mix(in_srgb,var(--accent)_30%,var(--bg-elev))] to-[var(--bg-elev)]">
            <ListMusic size={38} className="text-white/60" aria-hidden="true" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-80" />
        <div className="absolute inset-x-3 bottom-2.5">
          <p className="truncate text-[13px] font-semibold text-white drop-shadow">{playlist.name}</p>
          <p className="truncate text-[11px] text-white/70">
            {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} · {formatDurationLong(tracks.reduce((sum, track) => sum + track.duration, 0))}
          </p>
        </div>
      </div>
      <p className="mt-2.5 truncate text-[13px] font-medium text-ink group-hover:underline">{playlist.name}</p>
      <p className="mt-0.5 text-[11.5px] text-dim">Playlist</p>
    </Link>
  );
}

export function QuickTile({
  to,
  title,
  subtitle,
  icon,
  gradient,
  onClick,
}: {
  to: string;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  gradient: string;
  onClick?: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="group flex items-center gap-3 overflow-hidden rounded-xl border border-line bg-surface pr-3 transition-all duration-300 hover:border-line-strong hover:bg-surface-strong"
    >
      <span className={cn('grid h-14 w-14 shrink-0 place-items-center text-white shadow-inner', gradient)}>{icon}</span>
      <span className="min-w-0 flex-1 py-2.5">
        <span className="block truncate text-[13px] font-semibold text-ink">{title}</span>
        {subtitle && <span className="mt-0.5 block truncate text-[11px] text-dim">{subtitle}</span>}
      </span>
      <Play size={15} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
    </Link>
  );
}
