import { describe, expect, it, vi } from 'vitest';
import { probeSupabaseConnection, type ProbeFetch } from '../src/lib/cloud/testConnection';

const URL_OK = 'https://abcdefghijklmnopqrst.supabase.co';
const KEY_OK = 'sb_publishable_TestKey1234567890';

function fakeResponse(status: number): Response {
  return { ok: status >= 200 && status < 300, status } as Response;
}

describe('probeSupabaseConnection', () => {
  it('PASSes when the health endpoint answers 200', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(200)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result).toMatchObject({ ok: true, reason: 'ok' });
    const [calledUrl, init] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(calledUrl).toBe(`${URL_OK}/auth/v1/health`);
    expect((init.headers as Record<string, string>).apikey).toBe(KEY_OK);
  });

  it('FAILs with invalid-key on HTTP 401', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(401)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid-key');
    expect(result.message).toContain('Invalid API key');
  });

  it('FAILs with paused on HTTP 503', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(503)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('paused');
    expect(result.message).toContain('paused');
  });

  it('FAILs with invalid-url on HTTP 404', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(404)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.reason).toBe('invalid-url');
  });

  it('rejects secret-shaped keys locally without any network call', async () => {
    const fetchFn = vi.fn() as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, 'sb_secret_doNotSend12345', fetchFn);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid-key-format');
    expect(result.message).toContain('publishable/anon');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects an unparseable URL without any network call', async () => {
    const fetchFn = vi.fn() as unknown as ProbeFetch;
    const result = await probeSupabaseConnection('not-a-url', KEY_OK, fetchFn);
    expect(result.reason).toBe('invalid-url');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('classifies CORS when the host answers a no-cors ping but the keyed call fails', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(fakeResponse(0)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('cors');
    const [, pingInit] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[1];
    expect(pingInit.mode).toBe('no-cors');
  });

  it('classifies unreachable when both attempts fail at the network layer', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('unreachable');
  });

  it('never echoes the key back in any verdict message', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(401)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.message).not.toContain(KEY_OK);
  });

  it('surfaces the exact HTTP status + status text on server answers', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized' } as Response) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.status).toBe(401);
    expect(result.detail).toBe('HTTP 401 Unauthorized');
    expect(result.message).toContain('HTTP 401');
  });

  it('surfaces the exact network error (name + message) when unreachable', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError('Load failed')) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.reason).toBe('unreachable');
    expect(result.status).toBeNull();
    expect(result.detail).toContain('TypeError: Load failed');
    expect(result.message).toContain('TypeError: Load failed');
    expect(result.detail).not.toContain(KEY_OK);
  });

  it('surfaces the exact error on the CORS path too', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(fakeResponse(0)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.reason).toBe('cors');
    expect(result.status).toBeNull();
    expect(result.detail).toContain('TypeError: Failed to fetch');
    expect(result.message).toContain('TypeError: Failed to fetch');
  });

  it('reports HTTP 200 in status/detail on PASS', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK' } as Response) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.detail).toBe('HTTP 200 OK');
  });

  it('redacts the key if it ever appears inside a thrown error message', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError(`fetch failed for key ${KEY_OK}`)) as unknown as ProbeFetch;
    const result = await probeSupabaseConnection(URL_OK, KEY_OK, fetchFn);
    expect(result.detail).not.toContain(KEY_OK);
    expect(result.message).not.toContain(KEY_OK);
    expect(result.detail).toContain('[redacted]');
  });
});
