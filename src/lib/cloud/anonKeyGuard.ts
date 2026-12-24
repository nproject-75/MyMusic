/**
 * Client-side guard for the anon-key field in Settings → “Supabase
 * project (this device)”.
 *
 * Users routinely paste the wrong key on phones/desktops (service_role
 * JWT, `sb_secret_…`, or a personal access token `sbp_…`) and then hit a
 * cryptic “Invalid API key” from Supabase. This module classifies the
 * pasted key locally and rejects anything that is not a public
 * publishable/anon key, with an actionable message.
 *
 * Accepted formats:
 *   - legacy anon JWT:  `eyJ…` whose payload carries `"role":"anon"`
 *   - publishable key:  `sb_publishable_…`
 *
 * Rejected (always with the “publishable/anon key only” message):
 *   - `sb_secret_…`           (server-side secret key)
 *   - `sbp_…`                 (personal access / management token)
 *   - legacy JWTs whose role is `service_role` (or anything not `anon`)
 *   - empty / malformed / unrecognized strings
 *
 * Pure function, no I/O. It never logs the key and never sends it
 * anywhere; the key itself stays out of the verdict.
 */

export type AnonKeyFormat = 'legacy-jwt' | 'publishable';

export type AnonKeyRejection =
  | 'empty'
  | 'secret-key'
  | 'service-role'
  | 'malformed'
  | 'unknown-format';

export type AnonKeyVerdict =
  | { ok: true; format: AnonKeyFormat }
  | { ok: false; reason: AnonKeyRejection; message: string };

const PUBLISHABLE_ONLY =
  'Use the publishable/anon (public) key only — Dashboard → Settings → API → “anon public” / publishable key. Never paste a secret or service-role key into an app.';

function reject(reason: AnonKeyRejection, message: string): AnonKeyVerdict {
  return { ok: false, reason, message };
}

function decodeJwtPayload(segment: string): Record<string, unknown> | null {
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== 'object') return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Classify a user-pasted Supabase key for the anon-key field. */
export function checkAnonKey(raw: string): AnonKeyVerdict {
  const key = raw.trim();

  if (!key) {
    return reject('empty', `Enter the project anon key. ${PUBLISHABLE_ONLY}`);
  }

  // Server-side secret keys and personal access tokens must never be
  // entered into a client app.
  if (key.startsWith('sb_secret_') || key.startsWith('sbp_')) {
    return reject(
      'secret-key',
      'That looks like a secret / personal-access key, not an app key. ' + PUBLISHABLE_ONLY,
    );
  }

  // New publishable key format.
  if (key.startsWith('sb_publishable_')) {
    const rest = key.slice('sb_publishable_'.length);
    if (/^[A-Za-z0-9_-]{8,}$/.test(rest)) {
      return { ok: true, format: 'publishable' };
    }
    return reject('malformed', 'That publishable key looks truncated or malformed. ' + PUBLISHABLE_ONLY);
  }

  // Legacy JWT keys: the payload role decides. `anon` is the public
  // client role; `service_role` bypasses RLS and must be rejected here.
  if (key.startsWith('eyJ')) {
    const parts = key.split('.');
    if (parts.length !== 3) {
      return reject('malformed', 'That JWT looks malformed (expected three segments). ' + PUBLISHABLE_ONLY);
    }
    const payload = decodeJwtPayload(parts[1] ?? '');
    if (!payload) {
      return reject('malformed', 'That JWT payload could not be read — it is probably not a Supabase key. ' + PUBLISHABLE_ONLY);
    }
    if (payload.role === 'service_role') {
      return reject(
        'service-role',
        'That is the service_role key — it bypasses security rules and must never be used in an app. ' + PUBLISHABLE_ONLY,
      );
    }
    if (payload.role === 'anon') {
      return { ok: true, format: 'legacy-jwt' };
    }
    return reject(
      'unknown-format',
      'That key’s role is not “anon”, so it is not the public client key. ' + PUBLISHABLE_ONLY,
    );
  }

  return reject(
    'unknown-format',
    'That does not look like a Supabase anon/publishable key. ' + PUBLISHABLE_ONLY,
  );
}
