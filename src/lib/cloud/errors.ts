/**
 * Human-readable messages for Supabase/cloud failures.
 *
 * Raw SDK, storage and fetch errors ("Failed to fetch", "403", RLS
 * violations, paused-project pages) mean nothing to library visitors, so
 * every cloud operation maps its failures through here before showing
 * them. The local (IndexedDB) library is never affected by cloud errors.
 */

/**
 * Extract a Supabase error's message, falling back when it has none.
 * Kept under this name for the upload services that already import it.
 */
export function serviceErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message ?? '');
    return message || fallback;
  }
  return fallback;
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message ?? '');
  }
  return error == null ? '' : String(error);
}

function statusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  for (const value of [record.status, record.statusCode, record.code]) {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(numeric) && numeric >= 100 && numeric < 600) return Math.round(numeric);
  }
  // Supabase errors often embed "(403)" style codes in the message.
  const match = errorMessageOf(error).match(/\((\d{3})\)/);
  return match ? Number(match[1]) : null;
}

export interface HumanizeOptions {
  /** Shown when nothing specific can be detected. */
  fallback?: string;
}

/**
 * Map any cloud failure to a sentence a visitor can act on. Detects, in
 * order: cancellation, network unreachable, paused/unavailable project,
 * quota exceeded, payload too large, permission/RLS denial, not found.
 */
export function humanizeSupabaseError(error: unknown, options: HumanizeOptions = {}): string {
  const fallback = options.fallback ?? 'The cloud request failed. Please try again.';
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'The request was cancelled.';
  }

  const message = errorMessageOf(error);
  const lower = message.toLowerCase();
  const status = statusOf(error);

  // Anchored to the start of the message: real network failures ARE the
  // whole message ("Failed to fetch"), while wrapped errors like
  // "Cover artwork upload failed: …" must keep their context.
  const isNetworkFailure =
    error instanceof TypeError ||
    /^(failed to fetch|networkerror|load failed|fetch failed|network request failed|request timed out|timed out|timeout|connection refused|connection reset|connection closed|econnrefused|enotfound)\b/i.test(
      message.trim(),
    );
  if (isNetworkFailure) {
    return 'Couldn’t reach the cloud service. Check your connection and try again — songs on this device still work.';
  }

  if (
    status === 503 ||
    /project (?:is )?paused|paused project|service unavailable|temporarily unavailable/i.test(lower)
  ) {
    return 'The cloud service is unavailable or paused right now. Your local library still works — please try again later.';
  }

  if (
    status === 402 ||
    /quota|exceeded.*(?:limit|quota|storage)|storage.*(?:full|limit)|plan.*limit|billing/i.test(lower)
  ) {
    return 'The cloud storage quota has been reached. Free up space in the cloud library (or raise the plan limit), then try again.';
  }

  if (status === 413 || /payload too large|request entity too large|file too large|too large/i.test(lower)) {
    return 'That file is too large for the cloud library (50 MB limit). Choose a smaller file.';
  }

  if (
    status === 401 ||
    status === 403 ||
    /row-level security|row level security|permission denied|unauthorized|forbidden|not authorized/i.test(lower)
  ) {
    return 'The cloud denied that action. Only the library owner (signed in with an owner account) can change the shared cloud library.';
  }

  if (status === 404 || /not found|no such object|object not found/i.test(lower)) {
    return 'That cloud item no longer exists. It may have been deleted or moved.';
  }

  if (status !== null && status >= 500) {
    return 'The cloud service hit an error. Please try again in a moment — your local library is unaffected.';
  }

  return message.trim() ? message : fallback;
}
