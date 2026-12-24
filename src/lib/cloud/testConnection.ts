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
 *   - the key is never logged, included in messages, or persisted by
 *     this module. It is only sent as the `apikey` header to the
 *     project the user just entered.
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
}

export type ProbeFetch = (input: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 8000;

function fail(reason: ConnectionProbeReason, message: string): ConnectionProbeResult {
  return { ok: false, reason, message };
}

function withTimeout(): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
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
    return fail('invalid-url', 'That project URL does not parse. Use https://<project-ref>.supabase.co');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail('invalid-url', 'Project URL must start with https:// (or http:// for localhost).');
  }

  // Local format guard first — a secret-shaped key never leaves the device.
  const verdict = checkAnonKey(key);
  if (!verdict.ok) {
    return fail('invalid-key-format', verdict.message);
  }

  const attempt = withTimeout();
  try {
    const res = await fetchFn(`${url}/auth/v1/health`, {
      method: 'GET',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: attempt.signal,
    });
    attempt.cancel();

    if (res.ok || res.status === 200) {
      return {
        ok: true,
        reason: 'ok',
        message: 'Connection OK — project is reachable and accepted the anon key.',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return fail(
        'invalid-key',
        'Invalid API key — the server rejected this key (HTTP ' + res.status + '). Copy the anon/publishable key from Dashboard → Settings → API.',
      );
    }
    if (res.status === 503) {
      return fail(
        'paused',
        'Project paused or unavailable (HTTP 503). Free-tier projects pause after inactivity — open the Supabase Dashboard to restore this project, then test again.',
      );
    }
    if (res.status === 404) {
      return fail(
        'invalid-url',
        'No auth service answered at this URL (HTTP 404). Check the project ref in the URL.',
      );
    }
    return fail(
      'unreachable',
      'Unexpected HTTP ' + res.status + ' from the project. Check the URL and try again.',
    );
  } catch {
    attempt.cancel();
    // The keyed request failed at the network layer. Distinguish a
    // reachable host that blocks the browser (CORS) from a host that
    // cannot be reached at all with a credential-free no-cors ping.
    const ping = withTimeout();
    try {
      await fetchFn(url, { method: 'GET', mode: 'no-cors', signal: ping.signal });
      ping.cancel();
      return fail(
        'cors',
        'Host is reachable, but the browser was blocked (likely CORS or a proxy). Verify the URL and any network policy, then try again.',
      );
    } catch {
      ping.cancel();
      return fail(
        'unreachable',
        'Could not reach that host (DNS, offline, timeout, or wrong ref). Check the URL and your connection.',
      );
    }
  }
}
