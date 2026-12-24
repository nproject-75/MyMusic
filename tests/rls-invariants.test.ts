/**
 * Static invariants for the owner-public catalogue security model in
 * supabase/migrations/0001_init.sql + 0001_storage.sql (behavioural proof against a real
 * PostgreSQL lives in tests/database/test_cloud_rls.py):
 *
 * - anon may SELECT cloud_tracks and read the public `music` bucket
 * - anon has NO insert/update/delete grant or policy anywhere
 * - every write policy requires app_metadata.role = 'owner'
 * - the bucket is public-read with the 50 MiB cap
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Storage DDL lives in 0001_storage.sql (hosted postgres cannot CREATE
// POLICY on storage.objects); invariants run over the concatenated pair.
const readMigration = (name: string) =>
  readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8').toLowerCase();
const sql = readMigration('0001_init.sql') + '\n' + readMigration('0001_storage.sql');

interface PolicyInfo {
  table: string;
  action: string;
  roles: string;
  body: string;
}

function policiesOn(table: string): PolicyInfo[] {
  return sql
    .split('create policy ')
    .slice(1)
    .map((chunk) => chunk.split(';')[0])
    .filter((body) => body.includes(`on ${table}`))
    .map((body) => ({
      table,
      action: /for (select|insert|update|delete)/.exec(body)?.[1] ?? '',
      roles: /to ([a-z_, ]+)/.exec(body)?.[1].trim() ?? '',
      body,
    }));
}

const OWNER_CHECK = "->> 'role') = 'owner'";

describe('cloud_tracks RLS (0001_init.sql)', () => {
  it('grants anon SELECT only — never a write grant', () => {
    const grants = sql.match(/grant[^;]*on public\.cloud_tracks[^;]*;/g) ?? [];
    expect(grants.length).toBeGreaterThan(0);
    for (const grant of grants) {
      if (grant.includes('anon')) {
        expect(grant).toContain('select');
        expect(grant).not.toMatch(/insert|update|delete/);
      }
    }
    expect(sql).toContain('grant select on public.cloud_tracks to anon, authenticated');
  });

  it('allows anon+authenticated SELECT, owner-only writes', () => {
    const policies = policiesOn('public.cloud_tracks');
    const byAction = Object.fromEntries(policies.map((p) => [p.action, p]));

    expect(byAction.select.roles).toContain('anon');
    expect(byAction.select.roles).toContain('authenticated');

    for (const action of ['insert', 'update', 'delete']) {
      const policy = byAction[action];
      expect(policy, `missing ${action} policy`).toBeTruthy();
      expect(policy.roles).not.toContain('anon');
      expect(policy.roles).toContain('authenticated');
      expect(policy.body).toContain(OWNER_CHECK);
    }
  });

  it('enables RLS on the table', () => {
    expect(sql).toContain('alter table public.cloud_tracks enable row level security');
  });
});

describe('music storage bucket RLS (0001_storage.sql)', () => {
  it('creates a public bucket with the 50 MiB cap', () => {
    expect(sql).toContain('52428800');
    expect(sql).toMatch(/insert into storage\.buckets[\s\S]*?'music',\s*true,/);
  });

  it('allows anon only to read bucket objects', () => {
    const policies = policiesOn('storage.objects');
    const byAction = Object.fromEntries(policies.map((p) => [p.action, p]));

    expect(byAction.select.roles).toContain('anon');

    for (const action of ['insert', 'update', 'delete']) {
      const policy = byAction[action];
      expect(policy, `missing storage ${action} policy`).toBeTruthy();
      expect(policy.roles).not.toContain('anon');
      expect(policy.body).toContain(OWNER_CHECK);
    }
  });

  it('enables RLS on storage.objects', () => {
    expect(sql).toContain('alter table storage.objects enable row level security');
  });
});
