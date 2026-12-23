/**
 * Short-lived signed-URL cache for cloud playback.
 *
 * URLs are minted with a 60s TTL (see streamingService). The cache
 * returns a URL only while it has at least `refreshSkewMs` of life left,
 * so the player refreshes *before* expiry instead of failing mid-song.
 * Concurrency-safe: simultaneous requests for the same track share one
 * in-flight mint.
 */

export interface SignedUrlEntry {
  url: string;
  expiresAt: number; // epoch ms
}

type MintFn = (trackId: string) => Promise<SignedUrlEntry>;

export class SignedUrlCache {
  private entries = new Map<string, SignedUrlEntry>();
  private inflight = new Map<string, Promise<SignedUrlEntry>>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly refreshSkewMs = 15_000,
  ) {}

  private isFresh(entry: SignedUrlEntry): boolean {
    return entry.expiresAt - this.now() > this.refreshSkewMs;
  }

  async get(trackId: string, mint: MintFn): Promise<SignedUrlEntry> {
    const cached = this.entries.get(trackId);
    if (cached && this.isFresh(cached)) return cached;

    const pending = this.inflight.get(trackId);
    if (pending) return pending;

    const promise = mint(trackId)
      .then((entry) => {
        this.entries.set(trackId, entry);
        return entry;
      })
      .finally(() => {
        this.inflight.delete(trackId);
      });
    this.inflight.set(trackId, promise);
    return promise;
  }

  /** Drop a cached URL (e.g. after a 403) so the next get() re-mints. */
  invalidate(trackId: string): void {
    this.entries.delete(trackId);
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }
}
