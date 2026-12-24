import {
  ChevronDown,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  MoreHorizontal,
  Pause,
  Pencil,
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
import { useEffect, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useObjectUrl } from '../../lib/objectUrl';
import { albumPath, artistPath } from '../../lib/routes';
import { cn, formatTime } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { usePlayer } from '../../state/PlayerProvider';
import { useUI } from '../../state/UIProvider';
import { CloudBufferingIndicator } from './CloudBufferingIndicator';
import { LyricsPanel } from './LyricsPanel';
import { QueueList } from './QueueList';
import { SleepTimerMenu } from './SleepTimerMenu';
import { Visualizer } from './Visualizer';

export function NowPlayingOverlay() {
  const ui = useUI();
  const player = usePlayer();
  const { isFavorite, toggleFavorite } = useLibrary();
  const navigate = useNavigate();
  const open = ui.nowPlayingOpen;
  const track = player.currentTrack;
  const artworkUrl = useObjectUrl(track?.artwork ?? null);

  useEffect(() => {
    if (!open) return;
    player.enableVisualizer();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') ui.closeNowPlaying();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || !track) return null;

  const liked = isFavorite(track.id);
  const VolumeIcon = player.muted || player.volume === 0 ? VolumeX : player.volume < 0.5 ? Volume1 : Volume2;
  const RepeatIcon = player.repeat === 'one' ? Repeat1 : Repeat;
  const accent = track.accent ?? 'var(--accent)';
  const accentAlt = track.accentAlt ?? 'var(--accent-2)';

  const openAlbum = () => {
    ui.closeNowPlaying();
    navigate(albumPath(track));
  };
  const editTrack = () => {
    ui.closeNowPlaying();
    ui.openTrackEditor(track.id);
  };

  return createPortal(
    <div className="fixed inset-0 z-[75] animate-fade-in overflow-hidden bg-bg" data-theme="dark" role="dialog" aria-modal="true" aria-label="Now playing">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(120% 85% at 15% 0%, color-mix(in srgb, ${accent} 42%, transparent), transparent 62%), radial-gradient(110% 70% at 90% 10%, color-mix(in srgb, ${accentAlt} 30%, transparent), transparent 58%), var(--bg)`,
        }}
      />
      {artworkUrl && (
        <img src={artworkUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-[0.14] blur-3xl" />
      )}
      <div className="grain pointer-events-none absolute inset-0" />

      <div className="relative flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)] sm:px-6">
          <button type="button" className="icon-btn text-ink" onClick={ui.closeNowPlaying} aria-label="Close now playing">
            <ChevronDown size={22} />
          </button>
          <div className="min-w-0 text-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">Now playing</p>
            <p className="truncate text-xs text-white/70">{player.origin?.label ?? 'Your library'}</p>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" className="icon-btn text-ink" onClick={editTrack} aria-label="Edit track details" title="Edit details">
              <Pencil size={18} />
            </button>
            <button type="button" className="icon-btn text-ink" onClick={openAlbum} aria-label="Go to album" title="Go to album">
              <MoreHorizontal size={18} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6 lg:overflow-hidden">
          <div className="mx-auto grid w-full max-w-6xl gap-6 pb-2 lg:h-full lg:grid-cols-[minmax(0,1.1fr)_minmax(320px,380px)]">
            <section className="flex min-h-0 flex-col items-center gap-5 py-2 text-center lg:items-start lg:justify-center lg:text-left">
              <div className="relative w-[min(70vw,320px)] shrink-0 lg:w-full lg:max-w-[min(100%,400px)]">
                <div className="absolute -inset-6 rounded-full bg-white/10 opacity-40 blur-3xl" aria-hidden="true" />
                {artworkUrl ? (
                  <img
                    src={artworkUrl}
                    alt={`${track.album} artwork`}
                    className="relative aspect-square w-full rounded-[26px] object-cover shadow-art ring-1 ring-white/15"
                  />
                ) : (
                  <div
                    className="relative grid aspect-square w-full place-items-center rounded-[26px] text-white/60 shadow-art ring-1 ring-white/15"
                    style={{ backgroundImage: `linear-gradient(145deg, ${accent}, ${accentAlt})` }}
                  >
                    <Mic2 size={54} aria-hidden="true" />
                  </div>
                )}
              </div>

              <div className="w-full">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{track.title}</h2>
                    <Link to={artistPath(track.artist)} onClick={ui.closeNowPlaying} className="mt-1 block truncate text-sm text-ink/65 hover:text-ink">
                      {track.artist}
                    </Link>
                    <button type="button" onClick={openAlbum} className="mt-0.5 block w-full max-w-full truncate text-center text-xs text-ink/45 hover:text-ink/70 lg:text-left">
                      {track.album}
                    </button>
                    <CloudBufferingIndicator className="mt-1.5 text-white/60" />
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleFavorite(track.id)}
                    className={cn('icon-btn mt-1 shrink-0 text-white/70 hover:text-white', liked && 'text-accent hover:text-accent')}
                    aria-label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
                    aria-pressed={liked}
                  >
                    <Heart size={22} fill={liked ? 'currentColor' : 'none'} />
                  </button>
                </div>

                <Visualizer height={64} className="mt-4 opacity-90" />

                <div className="mt-2">
                  <input
                    type="range"
                    className="slider w-full"
                    style={{ '--pct': `${player.duration ? Math.min(100, (player.currentTime / player.duration) * 100) : 0}%` } as CSSProperties}
                    min={0}
                    max={player.duration || 1}
                    step={0.5}
                    value={Math.min(player.currentTime, player.duration || 1)}
                    onChange={(event) => player.seek(Number(event.target.value))}
                    aria-label="Seek"
                  />
                  <div className="flex justify-between text-[11px] tabular-nums text-white/50">
                    <span>{formatTime(player.currentTime)}</span>
                    <span>-{formatTime(Math.max(0, player.duration - player.currentTime))}</span>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-center gap-4 lg:justify-start">
                  <button
                    type="button"
                    onClick={player.toggleShuffle}
                    className={cn('icon-btn text-white/70 hover:text-white', player.shuffle && 'text-accent hover:text-accent')}
                    aria-label="Shuffle"
                    aria-pressed={player.shuffle}
                  >
                    <Shuffle size={18} />
                  </button>
                  <button type="button" className="icon-btn text-white/90 hover:text-white" onClick={player.previous} aria-label="Previous track">
                    <SkipBack size={26} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={player.toggle}
                    className="grid h-16 w-16 place-items-center rounded-full bg-white text-black shadow-[0_16px_40px_-12px_rgba(0,0,0,.8)] transition-transform hover:scale-[1.03] active:scale-95"
                    aria-label={player.isPlaying ? 'Pause' : 'Play'}
                  >
                    {player.isBuffering ? <Loader2 size={26} className="animate-spin" /> : player.isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="ml-1" />}
                  </button>
                  <button type="button" className="icon-btn text-white/90 hover:text-white" onClick={player.next} aria-label="Next track">
                    <SkipForward size={26} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    onClick={player.cycleRepeat}
                    className={cn('icon-btn text-white/70 hover:text-white', player.repeat !== 'off' && 'text-accent hover:text-accent')}
                    aria-label={`Repeat ${player.repeat}`}
                    aria-pressed={player.repeat !== 'off'}
                  >
                    <RepeatIcon size={18} />
                  </button>
                </div>

                <div className="mt-4 flex items-center gap-3">
                  <button type="button" className="icon-btn text-white/60 hover:text-white" onClick={player.toggleMute} aria-label={player.muted ? 'Unmute' : 'Mute'}>
                    <VolumeIcon size={16} />
                  </button>
                  <div className="flex-1">
                    <input
                      type="range"
                      className="slider w-full"
                      style={{ '--pct': `${(player.muted ? 0 : player.volume) * 100}%` } as CSSProperties}
                      min={0}
                      max={1}
                      step={0.01}
                      value={player.muted ? 0 : player.volume}
                      onChange={(event) => player.setVolume(Number(event.target.value))}
                      aria-label="Volume"
                    />
                  </div>
                  <SleepTimerMenu compact />
                  {player.sleep.mode !== 'off' && (
                    <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-white/80">
                      {player.sleep.mode === 'end-of-track'
                        ? 'Stops at end'
                        : player.sleepRemaining !== null
                          ? formatTime(Math.ceil(player.sleepRemaining / 1000))
                          : 'Sleep timer'}
                    </span>
                  )}
                </div>
                {player.error && (
                  <p className="mt-3 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-left text-xs text-red-200">{player.error}</p>
                )}
              </div>
            </section>

            <aside className="glass flex h-[min(52vh,420px)] shrink-0 flex-col rounded-3xl p-3 lg:mb-2 lg:h-full lg:min-h-0">
              <div className="flex items-center gap-1 pb-2">
                <button
                  type="button"
                  onClick={() => ui.setNowPlayingTab('queue')}
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                    ui.nowPlayingTab === 'queue' ? 'bg-surface-strong text-ink' : 'text-dim hover:bg-surface hover:text-ink',
                  )}
                  aria-pressed={ui.nowPlayingTab === 'queue'}
                >
                  <ListMusic size={14} aria-hidden="true" /> Up next
                </button>
                <button
                  type="button"
                  onClick={() => ui.setNowPlayingTab('lyrics')}
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                    ui.nowPlayingTab === 'lyrics' ? 'bg-surface-strong text-ink' : 'text-dim hover:bg-surface hover:text-ink',
                  )}
                  aria-pressed={ui.nowPlayingTab === 'lyrics'}
                >
                  <Mic2 size={14} aria-hidden="true" /> Lyrics
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">{ui.nowPlayingTab === 'queue' ? <QueueList compact /> : <LyricsPanel />}</div>
            </aside>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
