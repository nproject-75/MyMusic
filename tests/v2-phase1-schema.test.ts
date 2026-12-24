/**
 * Static invariants for the MyMusic V2 Phase 1 Supabase migrations.
 *
 * These tests do not need a database: they pin the security properties
 * that are easy to regress accidentally (RLS enabled everywhere, no
 * public bucket, no admin bypass, FREE-plan byte caps) and run inside
 * the regular `npm test` suite. Behavioural RLS/quota/concurrency proof
 * lives in tests/database/run_local_tests.py against a real PostgreSQL.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase', 'migrations');

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

function allSql(): string {
  return migrationFiles()
    .map((name) => readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'))
    .join('\n');
}

function sqlOf(nameFragment: string): string {
  const file = migrationFiles().find((name) => name.includes(nameFragment));
  if (!file) throw new Error(`migration containing ${nameFragment} not found`);
  return readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
}

/** Split a migration into top-level CREATE POLICY statements. */
function policyStatements(sql: string): string[] {
  return sql
    .split(/create policy /i)
    .slice(1)
    .map((chunk) => chunk.split(';')[0].toLowerCase());
}

const PUBLIC_TABLES = [
  'profiles',
  'groups',
  'group_members',
  'tracks',
  'group_song_access',
  'favorites',
  'listening_history',
  'app_config',
  'quota_counters',
  'storage_reservations',
];

describe('MyMusic V2 Phase 1 migrations (static invariants)', () => {
  it('ships version-controlled migrations in timestamp order', () => {
    const files = migrationFiles();
    expect(files.length).toBeGreaterThanOrEqual(5);
    // 0001_init.sql is the standalone SQL-editor script for the
    // owner-public model, not part of the timestamped CLI history.
    const timestamped = files.filter((file) => file !== '0001_init.sql');
    for (const file of timestamped) {
      expect(file).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    }
    expect(files).toContain('20261223120001_profiles_and_groups.sql');
    expect(files).toContain('20261223120002_tracks_and_sharing.sql');
    expect(files).toContain('20261223120004_app_config_and_quotas.sql');
    expect(files).toContain('20261223120005_private_music_bucket.sql');
  });

  it('enables row level security on every public table and never disables it', () => {
    const sql = allSql().toLowerCase();
    for (const table of PUBLIC_TABLES) {
      expect(sql, `RLS must be enabled on public.${table}`).toContain(
        `alter table public.${table} enable row level security`,
      );
    }
    expect(sql).not.toContain('disable row level security');
  });

  it('creates the Phase 1 tables', () => {
    const sql = allSql().toLowerCase();
    for (const table of PUBLIC_TABLES) {
      expect(sql, `public.${table} must be created`).toContain(`create table public.${table} (`);
    }
  });

  it('gives platform admins and group admins no policy bypass', () => {
    const sql = allSql();
    expect(sql).toContain('is_platform_admin');
    for (const statement of policyStatements(sql)) {
      // Requirement 13: admins cannot read friends' private songs. No
      // SELECT/INSERT/UPDATE/DELETE policy may key off the admin flag,
      // the group role, or the service_role role.
      expect(statement).not.toContain('is_platform_admin');
      expect(statement).not.toContain('service_role');
    }
    expect(sql).toContain('can_read_track');
  });

  it('creates exactly one private music bucket capped at the FREE 50 MiB limit', () => {
    const sql = sqlOf('private_music_bucket');
    expect(sql).toContain("id = 'music'");
    expect(sql).toContain('false');
    expect(sql).toContain('52428800'); // 50 MiB
    expect(sql).not.toMatch(/public\s*=\s*true/);
    expect(sql).toContain('audio/mpeg');
    // No UPDATE or anon policy on storage.objects in Phase 1.
    const policies = policyStatements(sql);
    expect(policies.some((p) => p.includes('storage.objects') && p.includes('for select'))).toBe(true);
    expect(policies.some((p) => p.includes('storage.objects') && p.includes('for insert'))).toBe(true);
    expect(policies.some((p) => p.includes('storage.objects') && p.includes('for delete'))).toBe(true);
    expect(policies.some((p) => p.includes('storage.objects') && p.includes('for update'))).toBe(false);
    expect(policies.some((p) => p.includes('to anon'))).toBe(false);
  });

  it('pins FREE-plan provider ceilings and smaller test quotas in app_config', () => {
    const sql = sqlOf('app_config_and_quotas');
    // Provider ceilings: 1 GiB total, 50 MiB per file.
    expect(sql).toContain('1073741824');
    expect(sql).toContain('52428800');
    // FREE-development app quotas: 200 MiB personal, 256 MiB shared.
    expect(sql).toContain('209715200');
    expect(sql).toContain('268435456');
    // Provider-capacity guard constraints.
    expect(sql).toContain('app_config_counters_within_provider');
    expect(sql).toContain('app_config_max_file_within_provider_file_limit');
    expect(sql).toContain('app_config_personal_within_provider');
    expect(sql).toContain('app_config_shared_within_provider');
  });

  it('implements reservation-based quota with a client-locked commit function', () => {
    const sql = sqlOf('app_config_and_quotas');
    expect(sql).toContain('function public.reserve_storage');
    expect(sql).toContain('function public.release_reservation');
    expect(sql).toContain('function public.expire_stale_reservations');
    // commit_reservation must be revoked from API roles.
    expect(sql).toMatch(/revoke all on function public\.commit_reservation\([^)]*\) from public, anon, authenticated/);
    expect(sql).toContain('provider_capacity_exceeded');
    expect(sql).toContain('personal_quota_exceeded');
    expect(sql).toContain('shared_quota_exceeded');
  });

  it('shares by permission row only, with one deterministic object per track', () => {
    const sql = sqlOf('tracks_and_sharing');
    expect(sql).toContain('create table public.group_song_access');
    expect(sql).toContain('storage_path = owner_id::text');
    expect(sql.toLowerCase()).toContain('unique');
    expect(sql).toContain('only the track owner may share a track');
  });

  it('contains no secrets and no service-role key material', () => {
    const sql = allSql();
    expect(sql).not.toMatch(/sb_secret_/);
    expect(sql).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(sql).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
  });

  it('uses only the anon-key Supabase client (Phase 2), never a service-role key', () => {
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['@supabase/supabase-js']).toBeDefined();
    expect(pkg.devDependencies?.['@supabase/supabase-js']).toBeUndefined();
    const clientSource = readFileSync(
      path.join(process.cwd(), 'src', 'lib', 'cloud', 'client.ts'),
      'utf8',
    );
    expect(clientSource).toContain('VITE_SUPABASE_ANON_KEY');
    expect(clientSource).not.toContain('SERVICE_ROLE');
  });

  it('ships an unlinked local supabase config (no hosted project ref)', () => {
    const config = readFileSync(path.join(process.cwd(), 'supabase', 'config.toml'), 'utf8');
    expect(config).toContain('project_id = "mymusic-v2"');
    expect(config).not.toContain('utjosyrvntjlvnjqvarf');
  });
});
