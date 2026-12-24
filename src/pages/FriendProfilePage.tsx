import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, Play, UserCheck, UserPlus, UserX } from 'lucide-react';
import { AvatarImage } from '../components/cloud/AvatarImage';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { EmptyState } from '../components/ui/EmptyState';
import {
  blockUser,
  cancelFriendRequest,
  getFriendPlayCount,
  getProfile,
  listBlocked,
  listFriends,
  listIncomingRequests,
  listOutgoingRequests,
  listReceivedBlocks,
  removeFriend,
  respondToFriendRequest,
  sendFriendRequest,
  unblockUser,
} from '../lib/cloud/friendsService';
import type { FriendProfile, FriendRequestWithProfile } from '../lib/cloud/types';
import { formatCount, formatDate } from '../lib/utils';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';

type RelationState =
  | 'friends'
  | 'request_received'
  | 'request_sent'
  | 'blocked_by_me'
  | 'blocked_by_them'
  | 'none';

/**
 * A friend's public profile (social layer only — migration 0003).
 * Shows public info (avatar, display name, username, joined date) and,
 * for friends only, the TOTAL play count via the friend_play_count RPC.
 * Individual listening history stays private; nothing here grants
 * access to anyone's songs (the cloud library is public to all).
 */
export default function FriendProfilePage() {
  const { friendId } = useParams<{ friendId: string }>();
  const auth = useAuth();
  const cloud = useCloud();
  const { toast, confirm } = useUI();
  const navigate = useNavigate();
  const client = cloud.client;
  const userId = auth.user?.id ?? null;

  const [profile, setProfile] = useState<FriendProfile | null>(null);
  const [state, setState] = useState<RelationState>('none');
  const [incoming, setIncoming] = useState<FriendRequestWithProfile | null>(null);
  const [outgoing, setOutgoing] = useState<FriendRequestWithProfile | null>(null);
  const [playCount, setPlayCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!client || !userId || !friendId) return;
    setLoading(true);
    try {
      const found = await getProfile(client, friendId);
      if (!found) {
        setNotFound(true);
        setProfile(null);
        return;
      }
      setNotFound(false);
      setProfile(found);
      const [friends, inc, out, blockedMine, blockedBy] = await Promise.all([
        listFriends(client, userId),
        listIncomingRequests(client, userId),
        listOutgoingRequests(client, userId),
        listBlocked(client, userId),
        listReceivedBlocks(client, userId),
      ]);
      const incHit = inc.find((r) => r.from_id === friendId) ?? null;
      const outHit = out.find((r) => r.to_id === friendId) ?? null;
      setIncoming(incHit);
      setOutgoing(outHit);
      let next: RelationState = 'none';
      if (friends.some((f) => f.id === friendId)) next = 'friends';
      else if (blockedMine.some((p) => p.id === friendId)) next = 'blocked_by_me';
      else if (blockedBy.includes(friendId)) next = 'blocked_by_them';
      else if (incHit) next = 'request_received';
      else if (outHit) next = 'request_sent';
      setState(next);
      if (next === 'friends') {
        try {
          setPlayCount(await getFriendPlayCount(client, friendId));
        } catch {
          setPlayCount(null); // count is friends-only; hide on any failure
        }
      } else {
        setPlayCount(null);
      }
    } catch (error) {
      toast({ variant: 'error', title: 'Profile could not be loaded', description: humanizeSupabaseError(error) });
    } finally {
      setLoading(false);
    }
  }, [client, userId, friendId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (friendId && userId && friendId === userId) {
    return <Navigate to="/profile" replace />;
  }

  const act = async (action: () => Promise<void>, success: string, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      toast({ title: success });
      if (after) after();
      else await load();
    } catch (error) {
      toast({ variant: 'error', title: 'Something went wrong', description: humanizeSupabaseError(error) });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <p className="py-16 text-center text-sm text-dim">Loading profile…</p>;
  }

  if (notFound || !profile) {
    return (
      <EmptyState
        icon={<UserX size={24} />}
        title="User not found"
        description="This profile does not exist (or the account was deleted). Head back to your friends list."
        action={
          <Link to="/friends" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white">
            Back to friends
          </Link>
        }
      />
    );
  }

  const name = profile.display_name ?? profile.username;
  const joined = profile.created_at ? formatDate(Date.parse(profile.created_at)) : null;

  return (
    <div className="max-w-xl">
      <Link to="/friends" className="inline-flex items-center gap-1.5 text-sm text-dim hover:text-ink">
        <ArrowLeft size={15} aria-hidden="true" /> Friends
      </Link>

      <div className="mt-5 flex items-center gap-4">
        <AvatarImage avatarPath={profile.avatar_url} name={name} size={80} />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight text-ink">{name}</h1>
          <p className="truncate text-sm text-dim">@{profile.username}</p>
          {joined && <p className="mt-0.5 text-xs text-faint">Joined {joined}</p>}
        </div>
      </div>

      {playCount != null && (
        <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 shadow-glass">
          <Play size={14} aria-hidden="true" className="text-accent" />
          <span className="text-sm text-ink">
            <span className="font-semibold">{formatCount(playCount)}</span> total plays
          </span>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {state === 'friends' && (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-white">
              <UserCheck size={13} aria-hidden="true" /> Friends
            </span>
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-red-300 shadow-glass disabled:opacity-50"
              onClick={() =>
                void confirm({ title: `Remove ${name}?`, description: 'You will no longer be friends. You can send a new request later.', confirmLabel: 'Remove friend' }).then(
                  (ok) =>
                    ok &&
                    void act(
                      async () => {
                        await removeFriend(client!, friendId!);
                      },
                      'Friend removed',
                      () => navigate('/friends'),
                    ),
                )
              }
            >
              Remove friend
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-red-300 shadow-glass disabled:opacity-50"
              onClick={() =>
                void confirm({ title: `Block ${name}?`, description: 'Blocking removes the friendship and stops them from sending you friend requests.', confirmLabel: 'Block', tone: 'danger' }).then(
                  (ok) =>
                    ok &&
                    void act(
                      async () => {
                        await blockUser(client!, friendId!);
                      },
                      'User blocked',
                      () => navigate('/friends'),
                    ),
                )
              }
            >
              <Ban size={13} aria-hidden="true" className="mr-1 inline" /> Block
            </button>
          </>
        )}

        {state === 'request_received' && incoming && (
          <>
            <button
              type="button"
              disabled={busy}
              aria-label={`Accept friend request from ${name}`}
              className="rounded-full bg-accent px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              onClick={() =>
                void act(async () => {
                  const outcome = await respondToFriendRequest(client!, incoming.id, true);
                  if (outcome === 'blocked') throw new Error('A block existed between you, so the request was declined instead.');
                }, `You and ${name} are now friends`)
              }
            >
              Accept request
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-full bg-surface px-4 py-1.5 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
              onClick={() =>
                void act(async () => {
                  await respondToFriendRequest(client!, incoming.id, false);
                }, 'Request declined')
              }
            >
              Decline
            </button>
          </>
        )}

        {state === 'request_sent' && outgoing && (
          <>
            <span className="rounded-full bg-elev px-3 py-1.5 text-xs text-dim">Request sent</span>
            <button
              type="button"
              disabled={busy}
              aria-label={`Cancel friend request to ${name}`}
              className="rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
              onClick={() =>
                void act(async () => {
                  await cancelFriendRequest(client!, outgoing.id);
                }, `Request to ${name} cancelled`)
              }
            >
              Cancel request
            </button>
          </>
        )}

        {state === 'blocked_by_me' && (
          <button
            type="button"
            disabled={busy}
            className="rounded-full bg-surface px-4 py-1.5 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
            onClick={() =>
              void act(async () => {
                await unblockUser(client!, friendId!);
              }, 'User unblocked')
            }
          >
            Unblock
          </button>
        )}

        {state === 'blocked_by_them' && (
          <span className="rounded-full bg-elev px-3 py-1.5 text-xs text-dim">This user has blocked you</span>
        )}

        {state === 'none' && (
          <button
            type="button"
            disabled={busy}
            aria-label={`Send friend request to ${name}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            onClick={() =>
              void act(async () => {
                await sendFriendRequest(client!, friendId!);
              }, `Friend request sent to ${name}`)
            }
          >
            <UserPlus size={13} aria-hidden="true" /> Send friend request
          </button>
        )}
      </div>

      <p className="mt-6 text-xs leading-relaxed text-faint">
        Friends only connect you socially — the public cloud library is open to everyone, signed in or not.
      </p>
    </div>
  );
}
