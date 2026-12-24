import type { Track } from '../types';
import { publicStorageUrl } from './cloud/adapter';
import { getAudioFile } from './library';
import { cloudUuidOf, sourceOf } from './trackRef';

/**
 * Phase 5 playback resolver: the single place that turns a unified Track
 * into something the one <audio> element can play.
 *
 * - Local tracks (and deduped entries, whose id is the local ref) resolve
 *   to a ref-counted object URL over the IndexedDB blob — the same URL is
 *   shared while references are alive and revoked when the last one goes.
 * - Cloud tracks resolve to a stream URL: first via the injected cloud
 *   resolver (signed URLs for legacy rows, public URLs for the owner
 *   catalogue), falling back to a directly-built public Storage URL when
 *   the track carries a public object key and a base URL is configured.
 *
 * Audio bytes are never fetched by listing code — only the resolved URL
 * handed to the element streams, and only once playback starts.
 */

export type PlayableUrlKind = 'local' | 'cloud';

export interface ResolvedPlayableUrl {
  url: string;
  kind: PlayableUrlKind;
  /** Epoch ms when a signed cloud URL expires; undefined for local/public. */
  expiresAt?: number;
  /** Release this resolution's hold (revokes a local object URL at zero refs). */
  release: () => void;
}

export type PlayableUrlErrorKind = 'local-missing' | 'cloud-unavailable';

export class PlayableUrlError extends Error {
  readonly kind: PlayableUrlErrorKind;
  constructor(kind: PlayableUrlErrorKind, message: string) {
    super(message);
    this.name = 'PlayableUrlError';
    this.kind = kind;
  }
}

/**
 * Reference-counted cache of blob object URLs, keyed by track ref.
 * Re-acquiring the same ref reuses the live URL (fast skip-backs don't
 * re-read IndexedDB); the URL is revoked when the last holder releases.
 */
export class RefCountedObjectUrls {
  private readonly entries = new Map<string, { url: string; refs: number }>();

  constructor(
    private readonly create: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
    private readonly revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
  ) {}

  acquire(ref: string, blob: Blob): string {
    const existing = this.entries.get(ref);
    if (existing) {
      existing.refs += 1;
      return existing.url;
    }
    const url = this.create(blob);
    this.entries.set(ref, { url, refs: 1 });
    return url;
  }

  release(ref: string): void {
    const entry = this.entries.get(ref);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs <= 0) {
      this.entries.delete(ref);
      this.revoke(entry.url);
    }
  }

  /** Live URL for a ref, without taking a hold (diagnostics/tests). */
  peek(ref: string): string | undefined {
    return this.entries.get(ref)?.url;
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Shared cache for local audio object URLs. */
export const localObjectUrls = new RefCountedObjectUrls();

export interface PlaybackResolverDeps {
  /** Load the IndexedDB blob for a local ref. Defaults to the library store. */
  loadLocalBlob?: (ref: string) => Promise<Blob | undefined>;
  /** Resolve a cloud uuid to a stream URL (CloudProvider.resolvePlaybackUrl). */
  resolveCloudUrl?: (uuid: string) => Promise<{ url: string; expiresAt: number }>;
  /**
   * Phase 7: return the downloaded offline blob for a cloud track, if any.
   * Checked before any network resolution so saved songs play offline.
   */
  getCachedAudio?: (track: Track) => Promise<Blob | null>;
  /** Drop a cached cloud URL before a single retry (signed-URL rotation). */
  invalidateCloudUrl?: (uuid: string) => void;
  /** Supabase storage base URL, for direct public-catalogue URLs. */
  storageBaseUrl?: string | null;
  /** Object-URL cache override (tests). */
  objectUrls?: RefCountedObjectUrls;
}

const noop = () => undefined;

function blobEntry(cache: RefCountedObjectUrls, ref: string, blob: Blob): ResolvedPlayableUrl {
  const url = cache.acquire(ref, blob);
  let released = false;
  return {
    url,
    kind: 'local',
    release: () => {
      if (released) return;
      released = true;
      cache.release(ref);
    },
  };
}

/** Public Storage URLs never expire; match CloudProvider's convention. */
const PUBLIC_URL_TTL_MS = 24 * 60 * 60 * 1000;

export async function resolvePlayableUrl(
  track: Track,
  deps: PlaybackResolverDeps = {},
): Promise<ResolvedPlayableUrl> {
  if (sourceOf(track) === 'local') {
    const loadLocalBlob = deps.loadLocalBlob ?? getAudioFile;
    const blob = await loadLocalBlob(track.id);
    if (!blob) {
      throw new PlayableUrlError(
        'local-missing',
        'The audio file is missing from browser storage. Re-import this song to restore playback.',
      );
    }
    return blobEntry(deps.objectUrls ?? localObjectUrls, track.id, blob);
  }

  // Downloaded cloud songs play from the Cache API blob — no network.
  if (deps.getCachedAudio) {
    const cached = await deps.getCachedAudio(track).catch(() => null);
    if (cached) {
      return blobEntry(deps.objectUrls ?? localObjectUrls, track.id, cached);
    }
  }

  const uuid = cloudUuidOf(track.id);
  if (deps.resolveCloudUrl && uuid) {
    try {
      const entry = await deps.resolveCloudUrl(uuid);
      return { url: entry.url, kind: 'cloud', expiresAt: entry.expiresAt, release: noop };
    } catch {
      // One retry after dropping any cached (possibly stale) signed URL.
      deps.invalidateCloudUrl?.(uuid);
      try {
        const entry = await deps.resolveCloudUrl(uuid);
        return { url: entry.url, kind: 'cloud', expiresAt: entry.expiresAt, release: noop };
      } catch {
        // Fall through to the direct public URL / unavailable error below.
      }
    }
  }

  if (track.storagePath && deps.storageBaseUrl) {
    return {
      url: publicStorageUrl(deps.storageBaseUrl, track.storagePath),
      kind: 'cloud',
      expiresAt: Date.now() + PUBLIC_URL_TTL_MS,
      release: noop,
    };
  }

  throw new PlayableUrlError(
    'cloud-unavailable',
    'This cloud song could not be loaded. It may have been unshared or deleted.',
  );
}
