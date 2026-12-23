/**
 * Static invariants for the Phase 2 migration (friends system) and the
 * playback-url Edge Function source. Behavioural proof lives in
 * tests/database/run_local_tests.py.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase', 'migrations');

function sqlOf(fragment: string): string {
  const file = readdirSync(MIGRATIONS_DIR).find((name) => name.includes(fragment));
  if (!file) throw new Error(`migration containing ${fragment} not found`);
  return readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
}

describe('MyMusic V2 Phase 2 migration (static invariants)', () => {
  it('creates friendships, friend requests, blocks and selected-friend shares with RLS', () => {
    const sql = sqlOf('friends_and_sharing').toLowerCase();
    for (const table of ['friendships', 'friend_requests', 'blocks', 'friend_song_access']) {
      expect(sql).toContain(`create table public.${table} (`);
      expect(sql).toContain(`alter table public.${table} enable row level security`);
    }
  });

  it('adds unique usernames and tightens profile visibility (no more USING (true))', () => {
    const sql = sqlOf('friends_and_sharing');
    expect(sql).toContain('profiles_username_unique_idx');
    expect(sql).toContain("username ~ '^[a-z0-9][a-z0-9_]{2,19}$'");
    expect(sql).toContain('drop policy profiles_select_authenticated on public.profiles');
    expect(sql).toContain('function public.search_users_by_username');
  });

  it('extends can_read_track with friendship and block semantics, still no admin bypass', () => {
    const sql = sqlOf('friends_and_sharing');
    const canRead = sql.slice(sql.indexOf('create or replace function public.can_read_track'));
    const body = canRead.split('$$;')[0];
    expect(body).toContain('is_blocked_between');
    expect(body).toContain('are_friends');
    expect(body).toContain("friend_visibility = 'all_friends'");
    expect(body).toContain('friend_song_access');
    expect(body).not.toContain('is_platform_admin');
  });

  it('creates friendships only through the atomic respond RPC', () => {
    const sql = sqlOf('friends_and_sharing');
    expect(sql).toContain('function public.respond_to_friend_request');
    expect(sql).toContain('insert into public.friendships');
    const policies = sql.split(/create policy /i).slice(1).map((c) => c.split(';')[0]);
    const friendshipInsert = policies.filter(
      (p) => p.includes('friendships') && p.includes('for insert'),
    );
    expect(friendshipInsert).toHaveLength(0);
  });

  it('refreshes reservation TTL on idempotent re-reserve', () => {
    const sql = sqlOf('friends_and_sharing');
    expect(sql).toContain('set expires_at = now() + make_interval');
  });

  it('creates a private 2 MiB avatars bucket with no anon/update policies', () => {
    const sql = sqlOf('friends_and_sharing');
    expect(sql).toContain("'avatars'");
    expect(sql).toContain('2097152');
    expect(sql).toMatch(/insert into storage\.buckets[\s\S]*?'avatars',\s*'avatars',\s*false/);
    const policies = sql.split(/create policy /i).slice(1).map((c) => c.split(';')[0].toLowerCase());
    const avatarPolicies = policies.filter((p) => p.includes('avatars_objects'));
    expect(avatarPolicies.some((p) => p.includes('for insert'))).toBe(true);
    expect(avatarPolicies.some((p) => p.includes('for update'))).toBe(false);
    expect(avatarPolicies.some((p) => p.includes('to anon'))).toBe(false);
  });

  it('S6: revokes direct EXECUTE on expire_stale_reservations from authenticated (migration 07)', () => {
    const sql = sqlOf('revoke_expire_stale_reservations');
    expect(sql).toContain('revoke execute on function public.expire_stale_reservations() from authenticated');
  });

  it('S5: playback-url uses an Origin allowlist (never *), auth+RLS checks preserved', () => {
    const fnPath = path.join(process.cwd(), 'supabase', 'functions', 'playback-url', 'index.ts');
    const source = readFileSync(fnPath, 'utf8');
    expect(source).toContain('ALLOWED_ORIGINS');
    expect(source).toContain('isAllowedOrigin');
    // Native shell origins are built in; deployed web origins still need the secret.
    expect(source).toContain('capacitor://localhost');
    expect(source).toContain('tauri.localhost');
    expect(source).not.toContain("?? '*'");
    expect(source).not.toContain('Access-Control-Allow-Origin\': \'*\'');
    // Authorization gate must remain: bearer token required, visibility
    // re-checked as the user before minting.
    expect(source).toContain("startsWith('Bearer ')");
    expect(source).toContain('403');
    expect(source).toContain('SUPABASE_SERVICE_ROLE_KEY');
  });

  it('ships the playback-url Edge Function with a 60s server-side TTL', () => {
    const fnPath = path.join(process.cwd(), 'supabase', 'functions', 'playback-url', 'index.ts');
    expect(existsSync(fnPath)).toBe(true);
    const source = readFileSync(fnPath, 'utf8');
    expect(source).toContain('TTL_SECONDS = 60');
    expect(source).toContain("createSignedUrl(track.storage_path, TTL_SECONDS)");
    expect(source).toContain('SUPABASE_SERVICE_ROLE_KEY');
    // The service-role key must never appear in browser code.
    const clientSource = readFileSync(path.join(process.cwd(), 'src', 'lib', 'cloud', 'client.ts'), 'utf8');
    expect(clientSource).not.toContain('SERVICE_ROLE');
  });
});
