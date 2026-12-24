import {
  AudioLines,
  ChevronUp,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { artistPath } from '../../lib/routes';
import { cn, formatTime } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { usePlayer } from '../../state/PlayerProvider';
import { useUI } from '../../state/UIProvider';
import { Artwork } from '../ui/Artwork';
import { Slider } from '../ui/Slider';
import { CloudBufferingIndicator } from './CloudBufferingIndicator';
import { SleepTimerMenu } from './SleepTimerMenu';

export function PlayerBar() {
  const player = usePlayer();
  const { isFavorite, toggleFavorite } = useLibrary();
  const ui = useUI();
  const isDesktop = useMediaQuery('(min-width: 1024px)');

  const track = player.currentTrack;
  if (!track) return null;

  const liked = isFavorite(track.id);
  const progress = player.duration > 0 ? Math.min(100, (player.currentTime / player.duration) * 100) : 0;
  const VolumeIcon = player.muted || player.volume === 0 ? VolumeX : player.volume < 0.5 ? Volume1 : Volume2;
  const RepeatIcon = player.repeat === 'one' ? Repeat1 : Repeat;

  const openQueue = () => {
    if (isDesktop) ui.toggleSidePanel('queue');
    else ui.openNowPlaying('queue');
  };
  const openLyrics = () => {
    if (isDesktop) ui.toggleSidePanel('lyrics');
    else ui.openNowPlaying('lyrics');
  };

  return (
    <div className="relative z-20 shrink-0 border-t border-line bg-[color-mix(in_srgb,var(--bg-elev)_82%,transparent)] backdrop-blur-2xl">
      <div className="absolute inset-x-0 top-0 h-[2px] bg-line md:hidden">
        <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${progress}%` }} />
      </div>

      {/* Desktop player */}
      <div className="hidden items-center gap-4 px-4 py-2.5 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)] md:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={() => ui.openNowPlaying()} className="group relative shrink-0" aria-label="Open now playing">
            <Artwork
              blob={track.artwork}
              seed={`${track.album} ${track.artist}`}
              className="h-14 w-14 shadow-art transition-transform duration-300 group-hover:scale-[1.03]"
              rounded="rounded-lg"
            />
            <span className="absolute inset-0 grid place-items-center rounded-lg bg-black/0 text-white opacity-0 transition-all duration-200 group-hover:bg-black/35 group-hover:opacity-100">
              <ChevronUp size={18} />
            </span>
          </button>
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-ink">{track.title}</p>
            <Link
              to={artistPath(track.artist)}
              className="mt-0.5 block truncate text-xs text-dim transition-colors hover:text-ink hover:underline"
            >
              {track.artist}
            </Link>
            <CloudBufferingIndicator className="mt-0.5" />
          </div>
          <button
            type="button"
            className={cn('icon-btn ml-1 h-8 w-8', liked && 'text-accent hover:text-accent')}
            onClick={() => void toggleFavorite(track.id)}
            aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
            aria-pressed={liked}
          >
            <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
          </button>
        </div>

        <div className="flex min-w-0 flex-col items-center gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={cn('icon-btn h-8 w-8', player.shuffle && 'text-accent hover:text-accent')}
              onClick={player.toggleShuffle}
              aria-label="Shuffle"
              aria-pressed={player.shuffle}
              title="Shuffle (S)"
            >
              <Shuffle size={15} />
            </button>
            <button type="button" className="icon-btn h-8 w-8" onClick={player.previous} aria-label="Previous track" title="Previous (⇧←)">
              <SkipBack size={17} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={player.toggle}
              className="grid h-10 w-10 place-items-center rounded-full bg-ink text-bg shadow-[0_6px_18px_-6px_rgba(0,0,0,.7)] transition-transform duration-150 hover:scale-[1.04] active:scale-95"
              aria-label={player.isPlaying ? 'Pause' : 'Play'}
              title="Play / pause (Space)"
            >
              {player.isBuffering ? (
                <Loader2 size={18} className="animate-spin" />
              ) : player.isPlaying ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" className="ml-0.5" />
              )}
            </button>
            <button type="button" className="icon-btn h-8 w-8" onClick={player.next} aria-label="Next track" title="Next (⇧→)">
              <SkipForward size={17} fill="currentColor" />
            </button>
            <button
              type="button"
              className={cn('icon-btn relative h-8 w-8', player.repeat !== 'off' && 'text-accent hover:text-accent')}
              onClick={player.cycleRepeat}
              aria-label={`Repeat ${player.repeat}`}
              aria-pressed={player.repeat !== 'off'}
              title="Repeat (R)"
            >
              <RepeatIcon size={15} />
              {player.repeat !== 'off' && <span className="absolute bottom-0.5 h-0.5 w-0.5 rounded-full bg-accent" />}
            </button>
          </div>
          <div className="flex w-full max-w-xl items-center gap-2">
            <span className="w-9 shrink-0 text-right text-[10.5px] tabular-nums text-faint">{formatTime(player.currentTime)}</span>
            <Slider
              value={player.currentTime}
              max={player.duration || 0}
              step={1}
              onChange={player.seek}
              ariaLabel="Seek"
              className="flex-1"
            />
            <span className="w-9 shrink-0 text-[10.5px] tabular-nums text-faint">{formatTime(player.duration)}</span>
          </div>
        </div>

        <div className="flex min-w-0 items-center justify-end gap-0.5">
          <button
            type="button"
            className={cn('icon-btn', ui.sidePanel === 'lyrics' && 'text-accent')}
            onClick={openLyrics}
            aria-label="Lyrics"
            aria-pressed={ui.sidePanel === 'lyrics'}
            title="Lyrics"
          >
            <Mic2 size={16} />
          </button>
          <button
            type="button"
            className={cn('icon-btn relative', ui.sidePanel === 'queue' && 'text-accent')}
            onClick={openQueue}
            aria-label="Play queue"
            aria-pressed={ui.sidePanel === 'queue'}
            title="Play queue (Q)"
          >
            <ListMusic size={17} />
            {player.queue.length > 1 && (
              <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-accent" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className={cn('icon-btn', player.visualizerEnabled && 'text-accent')}
            onClick={() => ui.openNowPlaying()}
            aria-label="Open visualizer"
            title="Visualizer"
          >
            <AudioLines size={17} />
          </button>
          <div className="mx-1 hidden items-center gap-1.5 lg:flex">
            <button type="button" className="icon-btn h-8 w-8" onClick={player.toggleMute} aria-label={player.muted ? 'Unmute' : 'Mute'} title="Mute (M)">
              <VolumeIcon size={16} />
            </button>
            <Slider
              value={player.muted ? 0 : player.volume}
              max={1}
              step={0.01}
              onChange={(value) => player.setVolume(value)}
              ariaLabel="Volume"
              size="sm"
              className="w-20"
            />
          </div>
          <SleepTimerMenu />
          <button
            type="button"
            className="icon-btn h-8 w-8"
            onClick={() => ui.openNowPlaying()}
            aria-label="Expand player"
            title="Full player"
          >
            <ChevronUp size={17} />
          </button>
        </div>
      </div>

      {/* Mobile mini player */}
      <div className="flex items-center gap-3 px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2 md:hidden">
        <button type="button" onClick={() => ui.openNowPlaying()} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Artwork blob={track.artwork} seed={`${track.album} ${track.artist}`} className="h-11 w-11" rounded="rounded-lg" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-tight text-ink">{track.title}</span>
            <span className="mt-0.5 block truncate text-[11.5px] text-dim">{track.artist}</span>
            <CloudBufferingIndicator className="mt-0.5" />
          </span>
          <ChevronUp size={14} className="shrink-0 text-faint" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cn('icon-btn', liked && 'text-accent')}
          onClick={() => void toggleFavorite(track.id)}
          aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
          aria-pressed={liked}
        >
          <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          onClick={player.toggle}
          className="grid h-10 w-10 place-items-center rounded-full bg-ink text-bg transition-transform active:scale-95"
          aria-label={player.isPlaying ? 'Pause' : 'Play'}
        >
          {player.isBuffering ? <Loader2 size={18} className="animate-spin" /> : player.isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
        </button>
        <button type="button" className="icon-btn" onClick={player.next} aria-label="Next track">
          <SkipForward size={19} fill="currentColor" />
        </button>
      </div>
    </div>
  );
}
