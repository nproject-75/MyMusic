/**
 * Static security audit for migrations 0002/0003 + client key hygiene.
 * Behavioural proof against real PostgreSQL lives in
 * tests/database/test_cloud_rls.py; tests/rls-invariants.test.ts covers
 * 0001 (the public catalogue). This file asserts the hybrid invariants:
 *
 * - anon has NO grants and NO policies on any friend-account table/RPC;
 *   every policy is `to authenticated` and own-rows scoped;
 * - the `avatars` bucket is PRIVATE (public = false) and its storage
 *   policies only ever touch bucket_id = 'avatars' for authenticated;
 * - every 0002/0003 RPC is SECURITY DEFINER with EXECUTE revoked from
 *   anon/public and granted only to authenticated;
 * - delete_my_account() is self-only by construction (acts on auth.uid());
 * - client code never mentions a service-role key (anon key only).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');
/** Strip `--` comment lines so prose mentioning grants/anon can't
 *  produce false positives in statement-level scans. */
const stripComments = (sql: string) =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .toLowerCase();

// Storage DDL for the avatars bucket lives in 0002_storage.sql (guarded
// supabase_storage_admin DO block); audit the concatenated pair.
const sql2 = stripComments(
  read(path.join('supabase', 'migrations', '0002_friend_accounts.sql')) +
    '\n' +
    read(path.join('supabase', 'migrations', '0002_storage.sql')),
);
const sql3 = stripComments(read(path.join('supabase', 'migrations', '0003_friend_social.sql')));
const both = sql2 + '\n' + sql3;

const USER_TABLES = [
  'profiles',
  'user_favorites',
  'user_playlists',
  'listening_history',
  'friendships',
  'friend_requests',
  'blocks',
];

function policyChunks(sql: string): string[] {
  return sql.split('create policy ').slice(1).map((c) => c.split(';')[0]);
}

function rolesOf(chunk: string): string {
  return /to ([a-z_, ]+)/.exec(chunk)?.[1].trim() ?? '';
}

/** The segment of SQL right after a function definition starts. */
function functionSegment(sql: string, name: string): string {
  const idx = sql.indexOf(`function public.${name}`);
  expect(idx, `function ${name} missing`).toBeGreaterThanOrEqual(0);
  return sql.slice(idx, idx + 600);
}

describe('0002 user tables: RLS on, anon revoked, own-rows policies', () => {
  for (const table of USER_TABLES) {
    it(`${table}: RLS enabled and ALL revoked from anon`, () => {
      expect(sql2).toContain(`alter table public.${table} enable row level security`);
      expect(sql2).toContain(`revoke all on table public.${table} from anon`);
    });
  }

  it('no policy in 0002/0003 addresses anon at all', () => {
    for (const chunk of [...policyChunks(sql2), ...policyChunks(sql3)]) {
      expect(rolesOf(chunk)).not.toContain('anon');
      expect(rolesOf(chunk)).toContain('authenticated');
    }
  });

  it('no GRANT in 0002/0003 mentions anon (revokes only)', () => {
    for (const sql of [sql2, sql3]) {
      const grants = sql.match(/grant[^;]*;/g) ?? [];
      for (const grant of grants) {
        expect(grant).not.toContain('anon');
      }
    }
  });

  it('own-row scoping is expressed via auth.uid() on every user table', () => {
    for (const table of USER_TABLES) {
      const chunks = policyChunks(sql2).filter((c) => c.includes(`on public.${table}`));
      expect(chunks.length, `${table} policies`).toBeGreaterThan(0);
      // profiles is the deliberate discovery exception (authenticated
      // SELECT of minimal public info); every other table scopes by uid.
      if (table === 'profiles') continue;
      expect(chunks.some((c) => c.includes('auth.uid()')), `${table} own-rows policy`).toBe(true);
    }
  });
});

describe('avatars bucket (0002_storage.sql): private, authenticated-only policies', () => {
  it('creates the bucket with public = false', () => {
    expect(sql2).toMatch(/insert into storage\.buckets[\s\S]*?'avatars',\s*'avatars',\s*false/);
  });

  it('every storage.objects policy in 0002 is scoped to the avatars bucket', () => {
    const chunks = policyChunks(sql2).filter((c) => c.includes('on storage.objects'));
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk).toContain("'avatars'");
      expect(rolesOf(chunk)).toBe('authenticated');
    }
  });

  it('writes are pinned to the caller prefix (<uid>/...)', () => {
    const writes = policyChunks(sql2).filter(
      (c) => c.includes('on storage.objects') && /for (insert|update|delete)/.test(c),
    );
    expect(writes.length).toBeGreaterThan(0);
    for (const chunk of writes) {
      expect(chunk).toContain("starts_with(name, auth.uid()::text || '/')");
    }
  });
});

describe('RPC surface (0002+0003): definer, anon/public revoked, authenticated only', () => {
  const cases: { sql: string; name: string; sig: string }[] = [
    { sql: sql2, name: 'respond_request', sig: 'respond_request(uuid, boolean)' },
    { sql: sql2, name: 'delete_my_account', sig: 'delete_my_account()' },
    { sql: sql3, name: 'search_users_by_username', sig: 'search_users_by_username(text)' },
    { sql: sql3, name: 'cancel_friend_request', sig: 'cancel_friend_request(uuid)' },
    { sql: sql3, name: 'friend_play_count', sig: 'friend_play_count(uuid)' },
  ];

  for (const { sql, name, sig } of cases) {
    it(`${name}: SECURITY DEFINER + EXECUTE revoked from public/anon, granted to authenticated`, () => {
      expect(functionSegment(sql, name)).toContain('security definer');
      expect(sql).toContain(`revoke all on function public.${sig} from public`);
      expect(sql).toContain(`revoke all on function public.${sig} from anon`);
      expect(sql).toContain(`grant execute on function public.${sig} to authenticated`);
    });
  }

  it('delete_my_account is self-only by construction (no target parameter)', () => {
    const seg = functionSegment(sql2, 'delete_my_account');
    expect(seg).toContain('auth.uid()');
    expect(seg).toContain('delete from auth.users where id = v_uid');
  });

  it('search RPC enforces the 2-char minimum server-side', () => {
    const seg = functionSegment(sql3, 'search_users_by_username');
    // segment window may be tight; scan a wider slice from the function start
    const idx = sql3.indexOf('function public.search_users_by_username');
    const wide = sql3.slice(idx, idx + 2400);
    expect(wide).toContain('char_length');
    expect(wide).toContain('>= 2');
    expect(seg).toContain('security definer');
  });

  it('friend_play_count discloses counts to friends only', () => {
    const idx = sql3.indexOf('function public.friend_play_count');
    const wide = sql3.slice(idx, idx + 1600);
    expect(wide).toContain('visible to friends only');
    expect(wide).toContain('friendships');
  });
});

describe('client key hygiene: anon key only, never a service-role key', () => {
  const clientFiles = [
    'src/lib/cloud/client.ts',
    'src/lib/supabase.ts',
    'src/lib/runtimeConfig.ts',
    'src/lib/cloud/types.ts',
  ];

  it('no service-role key material in client code', () => {
    // Prose WARNINGS ("never put a service-role key in this client") are
    // fine and desired; what must never appear is the key wired in as a
    // variable, config field, or createClient argument.
    const assignment = /service[_-]?role[_-]?key\s*[:=]|servicerolekey|service_key\s*[:=]|supabase_service/;
    for (const rel of clientFiles) {
      const content = read(rel).toLowerCase();
      expect(content, rel).not.toMatch(assignment);
    }
    // The client must construct exactly one SupabaseClient, with anonKey.
    const client = read('src/lib/cloud/client.ts');
    expect(client.match(/createClient\(/g) ?? []).toHaveLength(1);
  });

  it('client resolves config from URL + anon key only', () => {
    const client = read('src/lib/cloud/client.ts');
    expect(client).toContain('anonKey');
    expect(client).toContain('createClient(url, anonKey');
  });

  it('.env.example ships no service-role variable', () => {
    const env = read('.env.example').toLowerCase();
    expect(env).not.toMatch(/service[_-]?role[a-z_]*\s*=/);
  });
});

describe('staging bootstrap (scripts/staging/bootstrap.sql)', () => {
  const bootstrap = read(path.join('scripts', 'staging', 'bootstrap.sql'));

  it('applies all five migrations in order', () => {
    const iInit = bootstrap.indexOf('create table if not exists public.cloud_tracks');
    const iStorage1 = bootstrap.indexOf('music_public_read');
    const iFriends = bootstrap.indexOf('create table if not exists public.profiles');
    const iStorage2 = bootstrap.indexOf('avatars_insert_own_prefix');
    const iSocial = bootstrap.indexOf('function public.friend_play_count');
    for (const i of [iInit, iStorage1, iFriends, iStorage2, iSocial]) {
      expect(i).toBeGreaterThanOrEqual(0);
    }
    expect(iInit).toBeLessThan(iStorage1);
    expect(iStorage1).toBeLessThan(iFriends);
    expect(iFriends).toBeLessThan(iStorage2);
    expect(iStorage2).toBeLessThan(iSocial);
  });

  it('carries both guarded storage blocks', () => {
    expect(bootstrap.match(/execute 'set local role supabase_storage_admin'/g) ?? []).toHaveLength(2);
  });
});
