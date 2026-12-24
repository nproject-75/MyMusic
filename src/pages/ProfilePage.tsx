import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { AvatarImage } from '../components/cloud/AvatarImage';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { PageHeader } from '../components/layout/PageHeader';
import { updateMyProfile, uploadAvatar, MAX_AVATAR_BYTES } from '../lib/cloud/profileService';
import { validateUsername } from '../lib/cloud/username';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';
import { formatBytes } from '../lib/utils';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

/** Optional friend-account profile (migration 0002). Editing touches
 *  only the caller's own profiles row (RLS); the avatar goes to the
 *  private avatars bucket under the caller's own prefix and displays via
 *  short-lived signed URLs. Deleting the account calls
 *  delete_my_account() — every friend-account row cascades. */
export default function ProfilePage() {
  const auth = useAuth();
  const cloud = useCloud();
  const { toast } = useUI();
  const navigate = useNavigate();
  const client = cloud.client;
  const userId = auth.user?.id ?? null;
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.display_name ?? '');
      setUsername(auth.profile.username);
    }
  }, [auth.profile]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !userId) return;
    const problem = validateUsername(username);
    if (problem) {
      toast({ variant: 'error', title: problem });
      return;
    }
    setSaving(true);
    try {
      await updateMyProfile(client, userId, { display_name: displayName, username });
      await auth.refreshProfile();
      toast({ title: 'Profile saved' });
    } catch (error) {
      toast({ variant: 'error', title: 'Could not save profile', description: humanizeSupabaseError(error, { fallback: 'Please try again.' }) });
    } finally {
      setSaving(false);
    }
  };

  const onAvatar = async (file: File | undefined) => {
    if (!client || !userId || !file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      toast({ variant: 'error', title: `Avatar must be ${formatBytes(MAX_AVATAR_BYTES)} or smaller.` });
      return;
    }
    try {
      // profiles.avatar_url stores the avatars-bucket object path.
      await uploadAvatar(client, userId, file, auth.profile?.avatar_url ?? null);
      await auth.refreshProfile();
      toast({ title: 'Avatar updated' });
    } catch (error) {
      toast({ variant: 'error', title: 'Avatar upload failed', description: humanizeSupabaseError(error, { fallback: 'Please try again.' }) });
    }
  };

  const deleteAccount = async () => {
    if (deleteConfirm !== 'DELETE' || deleting) return;
    setDeleting(true);
    try {
      await auth.deleteAccount();
      toast({ title: 'Account deleted' });
      navigate('/', { replace: true });
    } catch (error) {
      toast({ variant: 'error', title: 'Account could not be deleted', description: humanizeSupabaseError(error, { fallback: 'Please try again.' }) });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-xl">
      <PageHeader eyebrow="Optional account" title="Your profile" subtitle={auth.user?.email ?? ''} />

      <div className="mt-6 flex items-center gap-4">
        <AvatarImage avatarPath={auth.profile?.avatar_url ?? null} name={displayName || 'You'} size={72} />
        <div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-ink shadow-glass"
          >
            Change avatar
          </button>
          <p className="mt-1.5 text-xs text-dim">JPEG, PNG or WebP, up to {formatBytes(MAX_AVATAR_BYTES)}. Visible to signed-in users.</p>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="Upload a new avatar"
            onChange={(e) => {
              void onAvatar(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <form onSubmit={save} className="mt-6 flex flex-col gap-3">
        <label className="text-xs font-medium text-dim" htmlFor="profile-display-name">
          Display name
          <input
            id="profile-display-name"
            className={`${inputClass} mt-1`}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
          />
        </label>
        <label className="text-xs font-medium text-dim" htmlFor="profile-username">
          Username
          <input
            id="profile-username"
            className={`${inputClass} mt-1`}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            aria-describedby="profile-username-hint"
          />
        </label>
        <p id="profile-username-hint" className="text-xs text-faint">
          3–20 characters: lowercase letters, numbers and underscores. Friends find you by this name.
        </p>
        <button type="submit" disabled={saving} className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </form>

      <div className="mt-8 rounded-3xl border border-red-500/30 bg-red-500/5 p-4">
        <h2 className="text-sm font-semibold text-red-300">Delete account</h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">
          Permanently deletes your account, profile, synced likes and playlists, friendships and requests.
          Your local library and downloads on this device stay untouched. This cannot be undone.
          Type <span className="font-semibold text-ink">DELETE</span> to confirm.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <input
            aria-label="Type DELETE to confirm account deletion"
            placeholder="DELETE"
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            className="w-36 rounded-lg bg-elev px-3 py-2 text-sm text-ink outline-none placeholder:text-dim focus:ring-2 focus:ring-red-400"
          />
          <button
            type="button"
            disabled={deleteConfirm !== 'DELETE' || deleting}
            onClick={() => void deleteAccount()}
            className="rounded-full bg-red-500/80 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            {deleting ? 'Deleting…' : 'Delete my account'}
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() =>
          void (async () => {
            await auth.signOut();
            navigate('/');
          })()
        }
        className="mt-8 inline-flex items-center gap-2 rounded-full bg-surface px-4 py-2 text-sm font-medium text-red-300 shadow-glass"
      >
        <LogOut size={15} /> Sign out
      </button>
    </div>
  );
}
