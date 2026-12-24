// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnerLogin } from '../src/components/cloud/OwnerLogin';
import { publicCloudRowToTrack, publicStorageUrl } from '../src/lib/cloud/adapter';
import { listPublicCloudTracks } from '../src/lib/cloud/publicCatalogueService';
import type { CloudClient, PublicCloudTrackRow } from '../src/lib/cloud/types';
import { AuthProvider, type AuthSession, type AuthUser } from '../src/state/AuthProvider';
import { CloudProvider } from '../src/state/CloudProvider';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const TRACK_ID = '22222222-2222-4222-8222-222222222222';

const publicRow: PublicCloudTrackRow = {
  id: TRACK_ID,
  title: 'Aurora',
  artist: 'Nova Sky',
  album: 'Northern Lights',
  year: 2024,
  genre: 'Ambient',
  duration: 213,
  fingerprint: 'fp-1',
  file_size: 5_000_000,
  storage_path: `${TRACK_ID}.flac`,
  artwork_path: null,
  created_at: '2026-12-23T00:00:00.000Z',
};

function fakeAuthClient(user: AuthUser | null) {
  const session: AuthSession | null = user
    ? { user, access_token: 'test-token', token_type: 'bearer' }
    : null;
  return {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => undefined } },
      }),
      signUp: vi.fn(async () => ({ data: { session }, error: null })),
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signInWithOtp: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
      updateUser: vi.fn(async () => ({ error: null })),
    },
  };
}

function renderOwnerLogin(user: AuthUser | null) {
  const fake = fakeAuthClient(user);
  render(
    <AuthProvider clientOverride={fake}>
      <CloudProvider>
        <OwnerLogin />
      </CloudProvider>
    </AuthProvider>,
  );
  return fake;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('0001_init.sql (owner-public schema)', () => {
  // Storage DDL lives in 0001_storage.sql (guarded DO block); schema
  // assertions run over the concatenated pair.
  const readMigration = (name: string) =>
    readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8');
  const sql = readMigration('0001_init.sql') + '\n' + readMigration('0001_storage.sql');
  const lower = sql.toLowerCase();

  it('creates cloud_tracks with the planned columns', () => {
    expect(sql).toContain('create table if not exists public.cloud_tracks (');
    for (const column of [
      'id uuid primary key default gen_random_uuid()',
      'title text not null',
      'artist text not null default',
      'album text not null default',
      'year integer',
      'genre text',
      'duration integer not null default 0',
      'fingerprint text',
      'file_size bigint not null',
      'storage_path text not null unique',
      'artwork_path text',
      'created_at timestamptz not null default now()',
    ]) {
      expect(lower, column).toContain(column);
    }
  });

  it('allows public SELECT and owner-role writes under RLS', () => {
    expect(lower).toContain('alter table public.cloud_tracks enable row level security');
    expect(sql).toContain('grant select on public.cloud_tracks to anon, authenticated');
    expect(lower).toContain('cloud_tracks_select_all');
    expect(lower).toMatch(/for select\s+to anon, authenticated\s+using \(true\)/);
    const ownerClaim = "(auth.jwt() -> 'app_metadata' ->> 'role') = 'owner'";
    expect(sql.split(ownerClaim).length - 1).toBeGreaterThanOrEqual(3);
    for (const policy of ['cloud_tracks_insert_owner', 'cloud_tracks_update_owner', 'cloud_tracks_delete_owner']) {
      expect(lower).toContain(policy);
    }
  });

  it('creates a public-read audio bucket capped at 50 MiB with owner-only writes', () => {
    expect(lower).toContain("insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)");
    expect(lower).toMatch(/'music',\s*'music',\s*true,\s*52428800,/);
    expect(sql).toContain('52428800'); // 50 MiB
    for (const mime of ['audio/mpeg', 'audio/mp4', 'audio/flac', 'audio/ogg', 'audio/wav']) {
      expect(sql).toContain(`'${mime}'`);
    }
    for (const policy of ['music_public_read', 'music_owner_insert', 'music_owner_update', 'music_owner_delete']) {
      expect(lower).toContain(policy);
    }
    expect(lower).toMatch(/music_public_read[\s\S]*?for select\s+to anon, authenticated/);
  });

  it('is re-runnable in the SQL editor (drops before creates)', () => {
    expect(lower).toContain('drop policy if exists cloud_tracks_select_all');
    expect(lower).toContain('drop policy if exists music_public_read on storage.objects');
    expect(lower).toContain('on conflict (id) do update');
  });
});

describe('public catalogue service + adapter', () => {
  it('lists cloud_tracks newest-first through the structural client', async () => {
    const seen: string[] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      order: async () => ({ data: [publicRow], error: null }),
    };
    const client = {
      from: (table: string) => {
        seen.push(table);
        return chain;
      },
    } as unknown as CloudClient;

    const rows = await listPublicCloudTracks(client);
    expect(seen).toEqual(['cloud_tracks']);
    expect(rows).toEqual([publicRow]);
  });

  it('adapts a public row onto the Track shape with cloud: id and inferred MIME', () => {
    const track = publicCloudRowToTrack(publicRow);
    expect(track.id).toBe(`cloud:${TRACK_ID}`);
    expect(track.title).toBe('Aurora');
    expect(track.duration).toBe(213);
    expect(track.fileSize).toBe(5_000_000);
    expect(track.mimeType).toBe('audio/flac');
    expect(track.albumArtist).toBe('Nova Sky');
    expect(track.fileName).toBe(`${TRACK_ID}.flac`);
  });

  it('builds public-read storage URLs', () => {
    expect(publicStorageUrl('https://example.supabase.co/', `${TRACK_ID}.flac`)).toBe(
      `https://example.supabase.co/storage/v1/object/public/music/${TRACK_ID}.flac`,
    );
  });
});

describe('OwnerLogin (Settings)', () => {
  it('sends a magic link for a signed-out visitor who opens Settings', async () => {
    const fake = renderOwnerLogin(null);
    const email = await screen.findByLabelText('Owner email');
    fireEvent.change(email, { target: { value: 'owner@example.test' } });
    fireEvent.click(screen.getByText('Send magic link'));

    await waitFor(() => expect(fake.auth.signInWithOtp).toHaveBeenCalled());
    expect(fake.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'owner@example.test',
      options: { emailRedirectTo: expect.stringContaining('/settings') },
    });
    expect(await screen.findByText(/Magic link sent/)).toBeTruthy();
  });

  it('shows owner status from the JWT role claim and logs out', async () => {
    const fake = renderOwnerLogin({
      id: OWNER_ID,
      email: 'owner@example.test',
      app_metadata: { role: 'owner' },
    });

    expect(await screen.findByText(/Owner access active/)).toBeTruthy();
    fireEvent.click(screen.getByText('Log out'));
    await waitFor(() => expect(fake.auth.signOut).toHaveBeenCalled());
    expect(await screen.findByLabelText('Owner email')).toBeTruthy();
  });

  it('shows a non-owner signed-in account as not an owner', async () => {
    renderOwnerLogin({ id: OWNER_ID, email: 'friend@example.test' });

    expect(await screen.findByText(/Signed in \(not an owner\)/)).toBeTruthy();
    expect(screen.queryByText(/Owner access active/)).toBeNull();
  });
});
