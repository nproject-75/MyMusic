import { Check, MoonStar, Timer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn, formatTime } from '../../lib/utils';
import { usePlayer } from '../../state/PlayerProvider';

const MINUTE_OPTIONS = [5, 10, 15, 30, 45, 60];

export function SleepTimerMenu({ compact = false }: { compact?: boolean }) {
  const { sleep, sleepRemaining, setSleepTimer } = usePlayer();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const active = sleep.mode !== 'off';

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown as EventListener);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown as EventListener);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        className={cn('icon-btn', active && 'text-accent hover:text-accent')}
        onClick={() => setOpen((value) => !value)}
        aria-label="Sleep timer"
        aria-expanded={open}
        title={active ? 'Sleep timer active' : 'Sleep timer'}
      >
        <MoonStar size={compact ? 18 : 17} />
        {active && <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-accent shadow-[0_0_6px_var(--accent)]" aria-hidden="true" />}
      </button>

      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-3 w-60 origin-bottom-right animate-scale-in overflow-hidden rounded-2xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_96%,transparent)] p-1.5 shadow-glass backdrop-blur-2xl">
          <div className="flex items-center gap-2 px-2.5 pb-2 pt-1.5">
            <Timer size={14} className="text-accent" aria-hidden="true" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Sleep timer</p>
          </div>
          {active && (
            <p className="mx-1.5 mb-1 rounded-lg bg-surface px-2.5 py-2 text-xs text-dim">
              {sleep.mode === 'timer' && sleepRemaining !== null
                ? `Pausing in ${formatTime(Math.ceil(sleepRemaining / 1000))}`
                : 'Pausing at the end of this track'}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setSleepTimer(null);
              setOpen(false);
            }}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] text-dim transition-colors hover:bg-surface hover:text-ink"
          >
            Off
            {!active && <Check size={14} className="text-accent" />}
          </button>
          <div className="divider mx-1 my-1" />
          <div className="grid grid-cols-2 gap-1 px-1 pb-1">
            {MINUTE_OPTIONS.map((minutes) => {
              const isActive = sleep.mode === 'timer' && sleepRemaining !== null && Math.abs(Math.round(sleepRemaining / 60000) - minutes) === 0;
              return (
                <button
                  key={minutes}
                  type="button"
                  onClick={() => {
                    setSleepTimer(minutes);
                    setOpen(false);
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-lg border border-transparent py-2 text-[13px] transition-colors hover:bg-surface',
                    isActive ? 'border-accent/40 bg-accent/10 text-accent' : 'text-dim hover:text-ink',
                  )}
                >
                  {minutes} min
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setSleepTimer('end-of-track');
              setOpen(false);
            }}
            className={cn(
              'mt-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-surface',
              sleep.mode === 'end-of-track' ? 'text-accent' : 'text-dim hover:text-ink',
            )}
          >
            End of track
            {sleep.mode === 'end-of-track' && <Check size={14} />}
          </button>
        </div>
      )}
    </div>
  );
}
