import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogOut, UserPlus, UserRound, Users } from 'lucide-react';
import { useAuthOptional } from '../../state/AuthProvider';
import { useCloudOptional } from '../../state/CloudProvider';
import { useSyncOptional } from '../../state/SyncProvider';
import { formatRelativeTime } from '../../lib/utils';
import { AvatarImage } from './AvatarImage';

/**
 * TopBar account control. OPTIONAL by design:
 *  - signed out: a subtle "Sign in" pill (tooltip explains why an account
 *    might be worth it) — never a wall, never blocking the catalogue;
 *  - signed in: avatar button opening a small menu (Profile, Friends,
 *    sync status, Sign out);
 *  - unconfigured / still loading: renders nothing, so the visitor TopBar
 *    stays exactly as it was in pure architecture B.
 */
export function AccountControl() {
  const auth = useAuthOptional();
  const sync = useSyncOptional();
  const cloudClient = useCloudOptional()?.client ?? null;
  const [open, setOpen] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);
  const location = useLocation();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Pending incoming-request count for the avatar badge. Refreshed on
  // sign-in, navigation, and whenever the menu opens.
  const accountUserId = auth?.user?.id ?? null;
  const accountClient = cloudClient;
  useEffect(() => {
    if (!accountUserId || !accountClient) {
      setPendingRequests(0);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { data, error } = await accountClient
          .from('friend_requests')
          .select('id')
          .eq('to_id', accountUserId)
          .eq('status', 'pending');
        if (!alive || error) return;
        setPendingRequests(Array.isArray(data) ? data.length : 0);
      } catch {
        /* badge is best-effort */
      }
    })();
    return () => {
      alive = false;
    };
  }, [accountUserId, accountClient, location.pathname, open]);

  if (!auth || !auth.configured || auth.loading) return null;

  if (!auth.user) {
    return (
      <Link
        to="/login"
        title="Optional — sync your likes & playlists across devices"
        aria-label="Sign in (optional — sync your likes & playlists across devices)"
        className="inline-flex h-9 items-center rounded-full border border-line bg-surface px-3 text-[13px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink sm:px-4"
      >
        Sign in
      </Link>
    );
  }

  const profile = auth.profile;
  const displayName = profile?.display_name?.trim() || profile?.username || auth.user.email || 'Your account';
  const handle = profile?.username ? `@${profile.username}` : auth.user.email ?? '';

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${displayName}`}
        title={displayName}
        className="relative grid h-9 w-9 place-items-center rounded-full border border-line bg-surface transition-colors hover:border-line-strong"
      >
        <AvatarImage avatarPath={profile?.avatar_url ?? null} name={displayName} size={28} />
        {pendingRequests > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-0.5 text-[10px] font-bold leading-none text-white"
          >
            {pendingRequests > 9 ? '9+' : pendingRequests}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-60 rounded-2xl border border-line bg-surface p-2 shadow-glass"
        >
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold text-ink">{displayName}</p>
            {handle && <p className="truncate text-xs text-dim">{handle}</p>}
          </div>
          <Link
            to="/profile"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-ink transition-colors hover:bg-bg-elev/70"
          >
            <UserRound size={15} aria-hidden="true" className="text-dim" /> Profile
          </Link>
          <Link
            to="/friends"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-ink transition-colors hover:bg-bg-elev/70"
          >
            <Users size={15} aria-hidden="true" className="text-dim" /> Friends
          </Link>
          <Link
            to="/friends?tab=requests"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-ink transition-colors hover:bg-bg-elev/70"
          >
            <UserPlus size={15} aria-hidden="true" className="text-dim" /> Requests
            {pendingRequests > 0 && (
              <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {pendingRequests}
              </span>
            )}
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void auth.signOut();
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-bg-elev/70"
          >
            <LogOut size={15} aria-hidden="true" className="text-dim" /> Sign out
          </button>
          <div className="mt-2 border-t border-line/60 px-3 pb-1.5 pt-2.5" aria-label="Sync status">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Sync status</p>
            {sync ? (
              <>
                <p className="mt-0.5 text-xs leading-relaxed text-dim">
                  {sync.isOffline
                    ? 'Offline — will sync when you reconnect.'
                    : sync.syncing
                      ? 'Syncing…'
                      : sync.lastSyncedAt
                        ? `Last synced ${formatRelativeTime(sync.lastSyncedAt)}`
                        : 'Not synced yet on this device'}
                  {sync.pendingCount > 0 ? ` · ${sync.pendingCount} pending` : ''}
                </p>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    disabled={sync.syncing}
                    onClick={() => {
                      setOpen(false);
                      void sync.syncNow();
                    }}
                    className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
                  >
                    {sync.syncing ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={sync.paused}
                    onClick={() => sync.setPaused(!sync.paused)}
                    className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-dim shadow-glass"
                  >
                    {sync.paused ? 'Resume sync' : 'Pause sync'}
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-0.5 text-xs leading-relaxed text-dim">
                Signed in on this device{profile?.username ? ` as @${profile.username}` : ''}. Your likes,
                playlists and friends travel with your account.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
