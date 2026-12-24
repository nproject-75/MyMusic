import { Music2 } from 'lucide-react';
import { useObjectUrl } from '../../lib/objectUrl';
import { cn, initials } from '../../lib/utils';

interface ArtworkProps {
  blob?: Blob | null;
  /** Remote artwork URL (cloud tracks); used when no local blob exists. The service worker caches these stale-while-revalidate. */
  url?: string | null;
  seed: string;
  alt?: string;
  className?: string;
  rounded?: string;
  label?: string;
  /** Show initials instead of the note glyph for artist/playlist covers. */
  showInitials?: boolean;
  sizeHint?: 'small' | 'normal' | 'large';
}

/**
 * Album artwork with a deterministic gradient fallback. Object URLs are
 * reference-counted and revoked automatically.
 */
export function Artwork({
  blob,
  url: remoteUrl,
  seed,
  alt = '',
  className,
  rounded = 'rounded-xl',
  label,
  showInitials = false,
  sizeHint = 'normal',
}: ArtworkProps) {
  const blobUrl = useObjectUrl(blob);
  const url = blobUrl ?? remoteUrl ?? undefined;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const hue = Math.abs(hash) % 360;
  const backgroundImage = `linear-gradient(145deg, hsl(${hue} 62% ${sizeHint === 'small' ? 32 : 38}%), hsl(${(hue + 46) % 360} 66% 24%) 58%, hsl(${(hue + 92) % 360} 58% 16%))`;
  const glyphSize = sizeHint === 'small' ? 16 : sizeHint === 'large' ? 44 : 26;

  return (
    <div
      className={cn('relative shrink-0 overflow-hidden bg-elev', rounded, className)}
      style={url ? undefined : { backgroundImage }}
      aria-label={alt || undefined}
    >
      {url ? (
        <img src={url} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="absolute inset-0 grid place-items-center text-white/70">
          {showInitials && label ? (
            <span className="text-[clamp(0.7rem,28cqw,2.4rem)] font-semibold tracking-tight text-white/85" style={{ fontSize: glyphSize }}>
              {initials(label)}
            </span>
          ) : (
            <Music2 size={glyphSize} strokeWidth={1.6} aria-hidden="true" />
          )}
        </div>
      )}
      <div className={cn('pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/10', rounded)} />
      <div className={cn('pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/25 via-transparent to-white/10 opacity-60', rounded)} />
    </div>
  );
}
