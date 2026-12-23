import { useEffect, useRef } from 'react';
import { cn } from '../../lib/utils';
import { usePlayer } from '../../state/PlayerProvider';

interface VisualizerProps {
  className?: string;
  /** Height in px of the canvas drawing area. */
  height?: number;
  barCount?: number;
}

/**
 * Real spectrum visualizer driven by the Web Audio AnalyserNode.
 * Falls back to a calm animated wave when the analyser has not been enabled
 * (or when the browser blocks Web Audio).
 */
export function Visualizer({ className, height = 96, barCount = 64 }: VisualizerProps) {
  const { analyser, isPlaying } = usePlayer();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let frame = 0;
    let raf = 0;
    let accent = '#ff4060';
    let accent2 = '#ff965a';
    const frequency = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const readColors = () => {
      const styles = getComputedStyle(document.documentElement);
      accent = styles.getPropertyValue('--accent').trim() || accent;
      accent2 = styles.getPropertyValue('--accent-2').trim() || accent2;
    };
    readColors();

    const draw = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth;
      const canvasHeight = height;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(canvasHeight * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(canvasHeight * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, canvasHeight);

      if (frame % 45 === 0) readColors();

      const gap = width / barCount > 6 ? 3 : 2;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);
      const gradient = context.createLinearGradient(0, canvasHeight, 0, 0);
      gradient.addColorStop(0, accent);
      gradient.addColorStop(1, accent2);

      for (let i = 0; i < barCount; i += 1) {
        let magnitude = 0;
        if (analyser && frequency) {
          analyser.getByteFrequencyData(frequency);
          const start = Math.floor((i / barCount) ** 1.4 * frequency.length * 0.72);
          const end = Math.max(start + 1, Math.floor(((i + 1) / barCount) ** 1.4 * frequency.length * 0.72));
          let sum = 0;
          for (let bin = start; bin < end && bin < frequency.length; bin += 1) sum += frequency[bin];
          magnitude = sum / (end - start) / 255;
        } else if (isPlaying) {
          const phase = frame * 0.045;
          magnitude = 0.14 + Math.abs(Math.sin(phase + i * 0.28)) * 0.24 * (0.6 + Math.sin(i * 0.15) * 0.4);
        } else {
          magnitude = 0.05 + Math.abs(Math.sin(i * 0.2)) * 0.02;
        }

        const eased = Math.pow(magnitude, 0.8);
        const barHeight = Math.max(3, eased * canvasHeight * 0.96);
        const x = i * (barWidth + gap);
        const y = canvasHeight - barHeight;
        context.fillStyle = gradient;
        context.globalAlpha = 0.4 + eased * 0.6;
        context.beginPath();
        const radius = Math.min(barWidth / 2, 4);
        context.roundRect(x, y, barWidth, barHeight, radius);
        context.fill();
      }
      context.globalAlpha = 1;
      frame += 1;
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analyser, isPlaying, barCount, height]);

  return (
    <div className={cn('relative w-full', className)} aria-hidden="true">
      <canvas ref={canvasRef} style={{ height, width: '100%' }} />
    </div>
  );
}

/** Tiny animated equalizer used to mark the currently playing row. */
export function EqualizerBars({ className }: { className?: string }) {
  const { isPlaying } = usePlayer();
  return (
    <span className={cn('inline-flex h-3.5 items-end gap-[2px]', className)} aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className={cn('w-[2px] rounded-full bg-accent', isPlaying ? 'h-full eq-bar' : 'h-[35%]')}
          style={
            isPlaying
              ? { animationDelay: `${index * 0.16}s`, animationDuration: `${0.7 + index * 0.12}s` }
              : undefined
          }
        />
      ))}
    </span>
  );
}
