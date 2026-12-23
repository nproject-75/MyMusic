import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { AvatarImage } from '../components/cloud/AvatarImage';
import { PageHeader } from '../components/layout/PageHeader';
import { getQuotaSummary } from '../lib/cloud/sharingService';
import { updateMyProfile, uploadAvatar, MAX_AVATAR_BYTES } from '../lib/cloud/profileService';
import type { AppConfigRow, QuotaCounterRow } from '../lib/cloud/types';
import { validateUsername } from '../lib/cloud/username';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';
import { formatBytes } from '../lib/utils';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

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
  const [config, setConfig] = useState<AppConfigRow | null>(null);
  const [counter, setCounter] = useState<QuotaCounterRow | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.display_name);
      setUsername(auth.profile.username);
    }
  }, [auth.profile]);

  useEffect(() => {
    if (!client || !userId) return;
    void getQuotaSummary(client, userId)
      .then((summary) => {
        setConfig(summary.config);
        setCounter(summary.counter);
      })
      .catch(() => undefined);
  }, [client, userId]);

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
      toast({ variant: 'error', title: 'Could not save profile', description: String(error) });
    } finally {
      setSaving(false);
    }
  };

  const onAvatar = async (file: File | undefined) => {
    if (!client || !userId || !file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      toast({ variant: 'error', title: 'Avatar must be 2 MB or smaller.' });
      return;
    }
    try {
      await uploadAvatar(client, userId, file, auth.profile?.avatar_path ?? null);
      await auth.refreshProfile();
      toast({ title: 'Avatar updated' });
    } catch (error) {
      toast({ variant: 'error', title: 'Avatar upload failed', description: String(error) });
    }
  };

  const providerCap = config ? config.provider_storage_limit_bytes - config.provider_headroom_bytes : 0;
  const effectivePersonal = config ? Math.min(config.personal_quota_bytes, providerCap) : 0;

  return (
    <div className="max-w-xl">
      <PageHeader eyebrow="Cloud account" title="Your profile" subtitle={auth.user?.email ?? ''} />

      <div className="mt-6 flex items-center gap-4">
        <AvatarImage avatarPath={auth.profile?.avatar_path ?? null} name={displayName || 'You'} size={72} />
        <div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-ink shadow-glass"
          >
            Change avatar
          </button>
          <p className="mt-1.5 text-xs text-dim">JPEG, PNG or WebP, up to 2 MB. Visible to signed-in users.</p>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              void onAvatar(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <form onSubmit={save} className="mt-6 flex flex-col gap-3">
        <label className="text-xs font-medium text-dim">
          Display name
          <input className={`${inputClass} mt-1`} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label className="text-xs font-medium text-dim">
          Username
          <input className={`${inputClass} mt-1`} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <button type="submit" disabled={saving} className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </form>

      {config && counter && (
        <div className="mt-8 rounded-3xl bg-surface p-4 shadow-glass">
          <h2 className="text-sm font-semibold text-ink">Cloud quota</h2>
          <p className="mt-1 text-xs leading-relaxed text-dim">
            Using {formatBytes(counter.used_bytes + counter.reserved_bytes)} of {formatBytes(effectivePersonal)} on your
            personal quota (project storage is capped by the provider plan). Max file size {formatBytes(config.max_file_bytes)}.
          </p>
        </div>
      )}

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
