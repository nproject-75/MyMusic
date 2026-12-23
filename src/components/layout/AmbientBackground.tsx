import { usePlayer } from '../../state/PlayerProvider';

/** Ambient gradient field that subtly follows the current artwork palette. */
export function AmbientBackground() {
  const { currentTrack } = usePlayer();
  const accent = currentTrack?.accent ?? 'var(--accent)';
  const accentAlt = currentTrack?.accentAlt ?? 'var(--accent-2)';

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-bg" aria-hidden="true">
      <div
        className="absolute -left-[18vw] -top-[28vh] h-[78vh] w-[78vh] rounded-full opacity-[0.22] blur-[100px] transition-all duration-[1200ms] animate-drift"
        style={{ background: `radial-gradient(circle at 40% 40%, ${accent}, transparent 68%)` }}
      />
      <div
        className="absolute -right-[16vw] top-[8vh] h-[62vh] w-[62vh] rounded-full opacity-[0.16] blur-[110px] transition-all duration-[1200ms]"
        style={{ background: `radial-gradient(circle at 60% 40%, ${accentAlt}, transparent 70%)` }}
      />
      <div className="absolute bottom-[-30vh] left-[30vw] h-[55vh] w-[55vh] rounded-full bg-accent/10 blur-[130px]" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,transparent_0%,color-mix(in_srgb,var(--bg)_55%,transparent)_65%,var(--bg)_100%)]" />
      <div className="grain absolute inset-0" />
    </div>
  );
}
