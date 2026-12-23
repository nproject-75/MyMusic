import { Play } from 'lucide-react';
import { cn } from '../../lib/utils';

export function PlayButton({
  onClick,
  label = 'Play',
  size = 'md',
  variant = 'solid',
  className,
}: {
  onClick: () => void;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'solid' | 'glass';
  className?: string;
}) {
  const dimensions = size === 'sm' ? 'h-9 w-9' : size === 'lg' ? 'h-14 w-14' : 'h-11 w-11';
  const icon = size === 'sm' ? 15 : size === 'lg' ? 22 : 18;
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'grid shrink-0 place-items-center rounded-full transition-all duration-200 hover:scale-[1.04] active:scale-95',
        dimensions,
        variant === 'solid'
          ? 'bg-ink text-bg shadow-[0_12px_30px_-12px_rgba(0,0,0,.7)]'
          : 'border border-white/20 bg-white/10 text-ink backdrop-blur-xl hover:bg-white/20',
        className,
      )}
    >
      <Play size={icon} fill="currentColor" className="ml-0.5" />
    </button>
  );
}
