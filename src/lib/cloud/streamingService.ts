import { SignedUrlCache, type SignedUrlEntry } from './signedUrlCache';
import type { CloudClient } from './types';

/**
 * Signed playback URL minting.
 *
 * Preferred path: the `playback-url` Edge Function re-checks visibility
 * with a user-scoped client and mints a 60s URL server-side, so the app
 * never issues long-lived URLs. If the function is not deployed yet
 * (local development), we fall back to a direct 60s createSignedUrl —
 * Storage RLS still denies minting for tracks the caller cannot read,
 * so revoked users cannot obtain *new* URLs either way. Already-issued
 * URLs stay valid until their ≤60s expiry; that residual window is
 * documented in docs/v2/phase2-architecture.md.
 */

export const PLAYBACK_URL_TTL_SECONDS = 60;

export async function mintPlaybackUrl(
  client: CloudClient,
  trackId: string,
  storagePath: string,
  now: () => number = () => Date.now(),
): Promise<SignedUrlEntry> {
  try {
    const { data, error } = await client.functions.invoke('playback-url', {
      body: { trackId },
    });
    if (!error && data && typeof data === 'object') {
      const payload = data as { url?: unknown; expiresIn?: unknown };
      if (typeof payload.url === 'string' && payload.url) {
        const ttl =
          typeof payload.expiresIn === 'number' && payload.expiresIn > 0
            ? payload.expiresIn
            : PLAYBACK_URL_TTL_SECONDS;
        return { url: payload.url, expiresAt: now() + ttl * 1000 };
      }
    }
  } catch {
    // fall through to direct minting
  }

  const { data, error } = await client.storage
    .from('music')
    .createSignedUrl(storagePath, PLAYBACK_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    throw new Error('This song is no longer available to play. It may have been unshared or deleted.');
  }
  return {
    url: data.signedUrl as string,
    expiresAt: now() + PLAYBACK_URL_TTL_SECONDS * 1000,
  };
}

/** Resolve a playback URL through the shared cache. */
export async function getPlaybackUrl(
  client: CloudClient,
  cache: SignedUrlCache,
  trackId: string,
  storagePath: string,
): Promise<SignedUrlEntry> {
  return cache.get(trackId, (id) => mintPlaybackUrl(client, id, storagePath));
}
