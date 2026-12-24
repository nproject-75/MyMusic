import type { CloudClient, PublicCloudTrackRow } from './types';

/**
 * The owner-public catalogue (public.cloud_tracks, migration
 * 0001_init.sql). Works with the anon key and no session: RLS allows
 * SELECT for everyone, so visitors load the cloud library read-only and
 * never see a login prompt.
 */
export async function listPublicCloudTracks(client: CloudClient): Promise<PublicCloudTrackRow[]> {
  const { data, error } = await client
    .from('cloud_tracks')
    .select('id, title, artist, album, year, genre, duration, fingerprint, file_size, storage_path, artwork_path, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(
      error && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message) || 'The cloud library could not be loaded.'
        : 'The cloud library could not be loaded.',
    );
  }
  return (data as PublicCloudTrackRow[] | null) ?? [];
}
