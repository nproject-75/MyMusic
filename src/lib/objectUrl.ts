import { useEffect, useState } from 'react';

interface Entry {
  url: string;
  refs: number;
  releaseTimer: number | null;
}

/**
 * Ref-counted object URL cache. Blobs are shared between rows, the player and
 * the media-session artwork, so we only create one URL per blob and revoke it
 * once nothing references it any more (with a short grace period to avoid
 * churn while scrolling).
 */
const cache = new WeakMap<Blob, Entry>();

export function acquireObjectUrl(blob: Blob): string {
  const existing = cache.get(blob);
  if (existing) {
    existing.refs += 1;
    if (existing.releaseTimer !== null) {
      window.clearTimeout(existing.releaseTimer);
      existing.releaseTimer = null;
    }
    return existing.url;
  }
  const entry: Entry = { url: URL.createObjectURL(blob), refs: 1, releaseTimer: null };
  cache.set(blob, entry);
  return entry.url;
}

export function releaseObjectUrl(blob: Blob): void {
  const entry = cache.get(blob);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs > 0) return;
  entry.releaseTimer = window.setTimeout(() => {
    if (entry.refs > 0) return;
    URL.revokeObjectURL(entry.url);
    cache.delete(blob);
  }, 1500);
}

/** Returns a stable object URL for a blob, managed automatically. */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const next = acquireObjectUrl(blob);
    setUrl(next);
    return () => releaseObjectUrl(blob);
  }, [blob]);
  return url;
}
