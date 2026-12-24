import { describe, expect, it } from 'vitest';
import { describeConfig, getSupabaseConfig, resolveSupabaseConfig } from '../src/lib/runtimeConfig';

/**
 * Runtime config resolution (kept from the archived architecture-A suite:
 * this machinery is part of architecture B — native shells inject
 * window.__MYMUSIC_ENV__, then Settings-saved config, then build-time env).
 */
describe('runtime config resolution (native shells + build-time)', () => {
  it('runtime values win per-field over build-time values', () => {
    expect(
      resolveSupabaseConfig(
        { supabaseUrl: 'https://runtime.example', supabaseAnonKey: 'runtime-key' },
        { url: 'https://build.example', anonKey: 'build-key' },
      ),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'runtime-key', source: 'window' });
    expect(
      resolveSupabaseConfig({ supabaseUrl: 'https://runtime.example' }, { url: 'https://build.example', anonKey: 'build-key' }),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'build-key', source: 'mixed' });
    expect(resolveSupabaseConfig(undefined, { url: 'https://build.example', anonKey: 'build-key' })).toEqual({
      url: 'https://build.example', anonKey: 'build-key', source: 'build',
    });
    expect(resolveSupabaseConfig(undefined, {})).toEqual({ url: null, anonKey: null, source: 'none' });
    expect(resolveSupabaseConfig({ supabaseUrl: '  ', supabaseAnonKey: 42 }, { url: '', anonKey: null })).toEqual({
      url: null, anonKey: null, source: 'none',
    });
  });

  it('Settings-saved local config beats build-time but loses to runtime injection', () => {
    expect(
      resolveSupabaseConfig(undefined, { url: 'https://build.example', anonKey: 'build-key' },
        { supabaseUrl: 'https://local.example', supabaseAnonKey: 'local-key' }),
    ).toEqual({ url: 'https://local.example', anonKey: 'local-key', source: 'local' });
    expect(
      resolveSupabaseConfig({ supabaseUrl: 'https://runtime.example', supabaseAnonKey: 'runtime-key' },
        { url: 'https://build.example', anonKey: 'build-key' },
        { supabaseUrl: 'https://local.example', supabaseAnonKey: 'local-key' }),
    ).toEqual({ url: 'https://runtime.example', anonKey: 'runtime-key', source: 'window' });
    expect(describeConfig({ url: 'https://local.example', anonKey: 'k', source: 'local' }).reason).toMatch(/Settings/);
  });

  it('describeConfig reports Cloud V2 with source, or Offline V1 with the exact missing piece', () => {
    const cloud = describeConfig({ url: 'https://x.co', anonKey: 'k', source: 'window' });
    expect(cloud.mode).toBe('cloud-v2');
    expect(cloud.reason).toMatch(/runtime/);
    const neither = describeConfig({ url: null, anonKey: null, source: 'none' });
    expect(neither.mode).toBe('offline-v1');
    expect(neither.reason).toMatch(/MYMUSIC_SUPABASE_URL/);
    expect(neither.reason).toMatch(/MYMUSIC_SUPABASE_ANON_KEY/);
    const noKey = describeConfig({ url: 'https://x.co', anonKey: null, source: 'build' });
    expect(noKey.mode).toBe('offline-v1');
    expect(noKey.reason).toMatch(/anon key missing/);
    expect(noKey.reason).not.toMatch(/URL missing/);
  });

  it('getSupabaseConfig reads window.__MYMUSIC_ENV__ when a shell injects it', () => {
    const g = globalThis as { __MYMUSIC_ENV__?: unknown };
    g.__MYMUSIC_ENV__ = { supabaseUrl: 'https://shell.example', supabaseAnonKey: 'shell-key' };
    try {
      const cfg = getSupabaseConfig();
      expect(cfg.url).toBe('https://shell.example');
      expect(cfg.anonKey).toBe('shell-key');
    } finally {
      delete g.__MYMUSIC_ENV__;
    }
  });
});
