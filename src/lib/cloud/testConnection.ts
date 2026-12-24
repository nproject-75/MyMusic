import { checkAnonKey } from './anonKeyGuard';

/**
 * “Test connection” probe for Settings → Supabase project.
 *
 * Uses a lightweight health check (`GET <url>/auth/v1/health` with the
 * entered key) instead of `supabase.auth.getSession()`: on a freshly
 * created client getSession() performs no network I/O, so it cannot
 * distinguish a dead host from a bad key.
 *
 * Fail-closed contract:
 *   - the URL and key format are validated locally first (a secret /
 *     service-role shaped key is rejected without any network call);
 *   - every failure path returns a FAIL verdict with a plain reason —
 *     invalid key / unreachable host / paused project / CORS;
 *   - the exact underlying error is surfaced for on-device diagnosis:
 *     the HTTP status code when the server answered, otherwise the
 *     thrown error's name + message (e.g. `TypeError: Failed to fetch`,
 *     `AbortError` on timeout, WebKitGTK's `Load failed` on Linux);
 *   - the key is never logged, included in messages or details, or
 *     persisted by this module. It is only sent as the `apikey` header
 *     to the project the user just entered, and is redacted from any
 *     error text before display.
 */

export type ConnectionProbeReason =
  | 'ok'
  | 'invalid-url'
  | 'invalid-key-format'
  | 'invalid-key'
  | 'paused'
  | 'unreachable'
  | 'cors';

export interface ConnectionProbeResult {
  ok: boolean;
  reason: ConnectionProbeReason;
  message: string;
  /** HTTP status when the server answered; null for local/network failures. */
  status: number | null;
  /** Exact underlying error text (`HTTP 401 Unauthorized`, `TypeError: …`). */
  detail: string;
}

export type ProbeFetch = (input: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 8000;

function fail(
  reason: ConnectionProbeReason,
  message: string,
  status: number | null = null,
  detail = '',
): ConnectionProbeResult {
  return { ok: false, reason, message, status, detail };
}

function withTimeout(): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

/** Name + message of a thrown error, key-redacted and length-capped. */
function describeError(error: unknown, key: string): string {
  let text: string;
  if (error instanceof Error) {
    text = `${error.name}: ${error.message}`;
  } else if (error && typeof error === 'object' && 'message' in error) {
    text = String((error as { message: unknown }).message ?? 'unknown error');
  } else {
    text = String(error ?? 'unknown error');
  }
  if (key) text = text.split(key).join('[redacted]');
  return text.length > 180 ? `${text.slice(0, 180)}…` : text;
}

function httpDetail(res: Response): string {
  const statusText = (res.statusText ?? '').trim();
  return statusText ? `HTTP ${res.status} ${statusText}` : `HTTP ${res.status}`;
}

/** Probe a Supabase project URL + anon key pair. Never throws. */
export async function probeSupabaseConnection(
  rawUrl: string,
  rawKey: string,
  fetchFn: ProbeFetch = (input, init) => fetch(input, init),
): Promise<ConnectionProbeResult> {
  const url = rawUrl.trim().replace(/\/+$/, '');
  const key = rawKey.trim();

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return fail(
      'invalid-url',
      'That project URL does not parse. Use https://<project-ref>.supabase.co',
      null,
      'URL parse failed',
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail(
      'invalid-url',
      'Project URL must start with https:// (or http:// for localhost).',
      null,
      `Unsupported protocol: ${parsed.protocol}`,
    );
  }

  // Local format guard first — a secret-shaped key never leaves the device.
  const verdict = checkAnonKey(key);
  if (!verdict.ok) {
    return fail('invalid-key-format', verdict.message, null, 'Key format check failed locally (no network call made)');
  }

  const attempt = withTimeout();
  try {
    const res = await fetchFn(`${url}/auth/v1/health`, {
      method: 'GET',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: attempt.signal,
    });
    attempt.cancel();
    const detail = httpDetail(res);

    if (res.ok || res.status === 200) {
      return {
        ok: true,
        reason: 'ok',
        message: 'Connection OK — project is reachable and accepted the anon key.',
        status: res.status,
        detail,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return fail(
        'invalid-key',
        'Invalid API key — the server rejected this key (HTTP ' + res.status + '). Copy the anon/publishable key from Dashboard → Settings → API.',
        res.status,
        detail,
      );
    }
    if (res.status === 503) {
      return fail(
        'paused',
        'Project paused or unavailable (HTTP 503). Free-tier projects pause after inactivity — open the Supabase Dashboard to restore this project, then test again.',
        res.status,
        detail,
      );
    }
    if (res.status === 404) {
      return fail(
        'invalid-url',
        'No auth service answered at this URL (HTTP 404). Check the project ref in the URL.',
        res.status,
        detail,
      );
    }
    return fail(
      'unreachable',
      'Unexpected HTTP ' + res.status + ' from the project. Check the URL and try again.',
      res.status,
      detail,
    );
  } catch (error) {
    attempt.cancel();
    const firstDetail = describeError(error, key);
    const timedOut =
      (error instanceof Error && error.name === 'AbortError') ||
      (error && typeof error === 'object' && 'name' in error &&
        String((error as { name: unknown }).name) === 'AbortError');
    // The keyed request failed at the network layer. Distinguish a
    // reachable host that blocks the browser (CORS) from a host that
    // cannot be reached at all with a credential-free no-cors ping.
    const ping = withTimeout();
    try {
      await fetchFn(url, { method: 'GET', mode: 'no-cors', signal: ping.signal });
      ping.cancel();
      return fail(
        'cors',
        `Host is reachable, but the browser was blocked (likely CORS or a proxy). Exact error: ${firstDetail}. Verify the URL and any network policy, then try again.`,
        null,
        firstDetail,
      );
    } catch (pingError) {
      ping.cancel();
      const pingDetail = describeError(pingError, key);
      const exact = timedOut ? `${firstDetail} (timed out after ${TIMEOUT_MS / 1000}s)` : pingDetail;
      return fail(
        'unreachable',
        `Could not reach that host. Exact error: ${exact}. Check the URL (project ref), your connection, and TLS/certificates, then try again.`,
        null,
        exact,
      );
    }
  }
}
