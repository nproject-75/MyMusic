import { Link } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../state/AuthProvider';
import { AvatarImage } from './AvatarImage';

/**
 * Settings → "Account & sync": session state for the OPTIONAL friend
 * account. Signed-out visitors see what an account would add and links
 * to sign in / create one; signed-in users see who they are on this
 * device and shortcuts to profile/friends. The owner's magic-link
 * entry stays right above this section (OwnerLogin) — one auth system,
 * owner powers come only from app_metadata.role = 'owner' (see SETUP).
 */
export function AccountSyncSection() {
  const auth = useAuth();

  if (!auth.configured) {
    return (
      <p className="py-2 text-[13px] leading-relaxed text-dim">
        Cloud accounts are not configured on this device yet. Add a Supabase
        project above to enable optional sign-in — listening and your local
        library work either way.
      </p>
    );
  }

  if (auth.loading) {
    return <p className="py-2 text-[13px] text-dim">Checking account status…</p>;
  }

  if (!auth.user) {
    return (
      <div className="py-2">
        <p className="text-[13px] leading-relaxed text-dim">
          You are browsing as a visitor — the full cloud catalogue and your
          local library work without an account. An optional account syncs
          your likes &amp; playlists across devices and lets you connect
          with friends.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            to="/login"
            className="inline-flex h-9 items-center rounded-full bg-accent px-4 text-[13px] font-semibold text-white shadow-glow"
          >
            Sign in
          </Link>
          <Link
            to="/signup"
            className="inline-flex h-9 items-center rounded-full border border-line bg-bg-elev/60 px-4 text-[13px] font-medium text-ink"
          >
            Create account
          </Link>
        </div>
      </div>
    );
  }

  const profile = auth.profile;
  const displayName = profile?.display_name?.trim() || profile?.username || auth.user.email || 'Your account';

  return (
    <div className="py-2">
      <div className="flex flex-wrap items-center gap-3">
        <AvatarImage avatarPath={profile?.avatar_url ?? null} name={displayName} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{displayName}</p>
          <p className="truncate text-[11.5px] leading-relaxed text-dim">
            {profile?.username ? `@${profile.username} · ` : ''}
            {auth.user.email ?? 'Signed in'}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
          Signed in on this device
        </span>
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-dim">
        Sync status: your account is active here, so your likes, playlists
        and friends stay with you across devices.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          to="/profile"
          className="inline-flex h-9 items-center rounded-full border border-line bg-bg-elev/60 px-4 text-[13px] font-medium text-ink"
        >
          View profile
        </Link>
        <Link
          to="/friends"
          className="inline-flex h-9 items-center rounded-full border border-line bg-bg-elev/60 px-4 text-[13px] font-medium text-ink"
        >
          Friends
        </Link>
        <button
          type="button"
          onClick={() => void auth.signOut()}
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-red-300"
        >
          <LogOut size={14} aria-hidden="true" /> Sign out
        </button>
      </div>
    </div>
  );
}
