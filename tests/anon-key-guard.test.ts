import { describe, expect, it } from 'vitest';
import { checkAnonKey } from '../src/lib/cloud/anonKeyGuard';

/** Build an unsigned JWT-shaped string with the given payload (test only). */
function fakeJwt(payload: Record<string, unknown>): string {
  const b64url = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.testsignature`;
}

const PUBLISHABLE_ONLY_PHRASE = 'publishable/anon';

describe('checkAnonKey', () => {
  it('accepts a legacy anon JWT (role=anon)', () => {
    const key = fakeJwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'anon', iat: 1, exp: 2 });
    expect(checkAnonKey(key)).toEqual({ ok: true, format: 'legacy-jwt' });
  });

  it('accepts a new sb_publishable_ key', () => {
    expect(checkAnonKey('sb_publishable_AbC123xYz9_-def456')).toEqual({ ok: true, format: 'publishable' });
  });

  it('trims surrounding whitespace before classifying', () => {
    expect(checkAnonKey('  sb_publishable_AbC123xYz9_def456  ')).toEqual({ ok: true, format: 'publishable' });
    expect(checkAnonKey(`\n ${fakeJwt({ role: 'anon' })} `)).toEqual({ ok: true, format: 'legacy-jwt' });
  });

  it('rejects a service_role legacy JWT with a publishable-only message', () => {
    const key = fakeJwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'service_role', iat: 1, exp: 2 });
    const verdict = checkAnonKey(key);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe('service-role');
      expect(verdict.message).toContain(PUBLISHABLE_ONLY_PHRASE);
    }
  });

  it('rejects sb_secret_ keys', () => {
    const verdict = checkAnonKey('sb_secret_AbC123xYz9_def456secret');
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe('secret-key');
      expect(verdict.message).toContain(PUBLISHABLE_ONLY_PHRASE);
    }
  });

  it('rejects sbp_ personal access tokens', () => {
    const verdict = checkAnonKey('sbp_0123456789abcdef0123456789abcdef');
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toBe('secret-key');
  });

  it('rejects JWTs whose role is not anon', () => {
    for (const payload of [{ role: 'authenticated' }, { iss: 'supabase' }, { role: 42 }]) {
      const verdict = checkAnonKey(fakeJwt(payload));
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.message).toContain(PUBLISHABLE_ONLY_PHRASE);
    }
  });

  it('rejects malformed/truncated keys', () => {
    expect(checkAnonKey('sb_publishable_short').ok).toBe(false);
    expect(checkAnonKey('eyJnot-a-real-jwt.two').ok).toBe(false);
    expect(checkAnonKey('eyJhbGciOiJIUzI1NiJ9.eyJub3QganNvbiJ9.sig').ok).toBe(false);
  });

  it('rejects empty and unrecognized strings', () => {
    expect(checkAnonKey('').ok).toBe(false);
    expect(checkAnonKey('   ').ok).toBe(false);
    const verdict = checkAnonKey('just some random text');
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.message).toContain(PUBLISHABLE_ONLY_PHRASE);
  });
});
