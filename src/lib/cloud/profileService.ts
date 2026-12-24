import type { CloudClient, FriendProfile } from './types';
import { serviceErrorMessage } from './errors';
import { validateUsername } from './username';

/** Profile reads/updates (own row) and avatar uploads.
 *  Schema: migration 0002_friend_accounts.sql — profiles.avatar_url
 *  stores the object path inside the private `avatars` bucket. */

const PROFILE_COLUMNS = 'id, username, display_name, avatar_url';

export async function getMyProfile(client: CloudClient, userId: string): Promise<FriendProfile | null> {
  const { data, error } = await client
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .limit(1);
  if (error) throw new Error(serviceErrorMessage(error, 'Profile could not be loaded.'));
  return (data as FriendProfile[] | null)?.[0] ?? null;
}

export async function updateMyProfile(
  client: CloudClient,
  userId: string,
  patch: { display_name?: string; username?: string },
): Promise<void> {
  const clean: Record<string, string> = {};
  if (patch.display_name !== undefined) {
    const display = patch.display_name.trim();
    if (!display) throw new Error('Display name cannot be empty.');
    clean.display_name = display;
  }
  if (patch.username !== undefined) {
    const problem = validateUsername(patch.username);
    if (problem) throw new Error(problem);
    clean.username = patch.username.trim().toLowerCase();
  }
  const { error } = await client.from('profiles').update(clean).eq('id', userId);
  if (error) {
    const message = serviceErrorMessage(error, 'Profile could not be updated.');
    throw new Error(
      message.includes('username') || message.includes('duplicate') || message.includes('unique')
        ? 'That username is already taken.'
        : message,
    );
  }
}

const AVATAR_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** Uploads a replacement avatar under a fresh key (writes are scoped to
 *  the caller's `<uid>/` prefix by storage RLS), points the profile at
 *  the new object path, and removes the previous object best-effort. */
export async function uploadAvatar(
  client: CloudClient,
  userId: string,
  file: File,
  currentAvatarPath: string | null,
): Promise<string> {
  const ext = AVATAR_EXTENSIONS[file.type];
  if (!ext) throw new Error('Avatar must be a JPEG, PNG or WebP image.');
  if (file.size > MAX_AVATAR_BYTES) throw new Error('Avatar must be 2 MB or smaller.');
  const path = `${userId}/avatar-${Date.now()}.${ext}`;
  const { error } = await client.storage.from('avatars').upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw new Error(serviceErrorMessage(error, 'Avatar upload failed.'));
  const { error: updateError } = await client
    .from('profiles')
    .update({ avatar_url: path })
    .eq('id', userId);
  if (updateError) throw new Error(serviceErrorMessage(updateError, 'Avatar could not be saved to your profile.'));
  if (currentAvatarPath && currentAvatarPath !== path) {
    await client.storage.from('avatars').remove([currentAvatarPath]);
  }
  return path;
}

/** Signed URL for an avatar object (the avatars bucket is private, so
 *  profiles store the object path and display always mints a short-lived
 *  signed URL). Returns null when there is nothing to show. */
export async function getAvatarUrl(client: CloudClient, avatarPath: string | null): Promise<string | null> {
  if (!avatarPath) return null;
  const { data, error } = await client.storage.from('avatars').createSignedUrl(avatarPath, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl as string;
}
