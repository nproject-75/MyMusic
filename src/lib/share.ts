/**
 * "Share this app" helpers (Phase 6 friend-side UX).
 *
 * The copied message carries the app URL plus a short explanation of what
 * a friend sees when they open it: the shared cloud songs (streamed,
 * read-only) alongside their own device-local library.
 */

/** Absolute URL of the running app (origin + path, no query/hash). */
export function appShareUrl(): string {
  if (typeof window === 'undefined') return '';
  const { location } = window;
  const origin = location.origin && location.origin !== 'null' ? location.origin : '';
  return `${origin}${location.pathname || '/'}`;
}

export function buildShareMessage(url: string = appShareUrl()): string {
  return (
    `Check out MyMusic, a shared music library. Open this link to stream the cloud songs — ` +
    `any songs you import are saved on your device only, and likes or playlists you make stay private in your browser: ${url}`
  );
}

/**
 * Copy text via the async clipboard API. Returns false (rather than
 * throwing) when clipboard access is unavailable — e.g. a non-secure
 * context — so callers can show the text for manual copying.
 */
export async function copyTextToClipboard(
  text: string,
  clipboard: Pick<Clipboard, 'writeText'> | undefined =
    typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
