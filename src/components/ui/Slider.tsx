import type { CSSProperties } from 'react';
import { clamp, cn } from '../../lib/utils';

interface SliderProps {
  value: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  onCommit?: () => void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  /** Visual size: the seek bar is slightly taller than the volume bar. */
  size?: 'sm' | 'md';
}

/** Accessible range input styled like Apple Music's thin progress bars. */
export function Slider({
  value,
  max,
  step = 0.1,
  onChange,
  onCommit,
  ariaLabel,
  className,
  disabled,
  size = 'md',
}: SliderProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const safeValue = clamp(Number.isFinite(value) ? value : 0, 0, safeMax);
  const pct = (safeValue / safeMax) * 100;
  const style = { '--pct': `${pct}%` } as CSSProperties;

  return (
    <input
      type="range"
      className={cn('slider', size === 'md' ? 'h-4' : 'h-3', className)}
      style={style}
      min={0}
      max={safeMax}
      step={step}
      value={safeValue}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-valuetext={`${Math.round(pct)} percent`}
      onChange={(event) => onChange(Number(event.target.value))}
      onPointerUp={onCommit}
      onKeyUp={onCommit}
      onBlur={onCommit}
    />
  );
}
