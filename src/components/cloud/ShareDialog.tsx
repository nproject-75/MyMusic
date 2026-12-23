import { useCallback, useEffect, useState } from 'react';
import { listFriends } from '../../lib/cloud/friendsService';
import {
  listFriendShares,
  listGroupShares,
  listMyGroups,
  setFriendVisibility,
  shareToGroup,
  shareWithFriend,
  unshareFriend,
  unshareGroup,
  type MyGroup,
} from '../../lib/cloud/sharingService';
import type { CloudTrackRow, FriendProfile } from '../../lib/cloud/types';
import { useAuth } from '../../state/AuthProvider';
import { useCloud } from '../../state/CloudProvider';
import { useUI } from '../../state/UIProvider';
import { Modal } from '../ui/Modal';
import { AvatarImage } from './AvatarImage';

/**
 * Owner-only sharing manager for one cloud track: friends-only visibility,
 * selected-friend shares, and group shares. Every toggle applies
 * immediately (each is its own permission row), mirroring server semantics.
 */
export function ShareDialog({
  track,
  onClose,
  onChanged,
}: {
  track: CloudTrackRow | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const auth = useAuth();
  const cloud = useCloud();
  const { toast } = useUI();
  const client = cloud.client;
  const userId = auth.user?.id ?? null;

  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [groups, setGroups] = useState<MyGroup[]>([]);
  const [friendShares, setFriendShares] = useState<Set<string>>(new Set());
  const [groupShares, setGroupShares] = useState<Set<string>>(new Set());
  const [visibility, setVisibility] = useState<'private' | 'all_friends'>('private');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!client || !userId || !track) return;
    try {
      const [friendList, groupList, fShares, gShares] = await Promise.all([
        listFriends(client, userId),
        listMyGroups(client, userId),
        listFriendShares(client, track.id),
        listGroupShares(client, track.id),
      ]);
      setFriends(friendList);
      setGroups(groupList);
      setFriendShares(new Set(fShares));
      setGroupShares(new Set(gShares));
      setVisibility(track.friend_visibility);
    } catch (error) {
      toast({ variant: 'error', title: 'Could not load sharing', description: String(error) });
    }
  }, [client, userId, track, toast]);

  useEffect(() => {
    if (track) void load();
  }, [track, load]);

  const apply = async (action: () => Promise<void>, success: string) => {
    if (!client || !track) return;
    setBusy(true);
    try {
      await action();
      toast({ title: success });
      onChanged?.();
    } catch (error) {
      toast({ variant: 'error', title: 'Sharing failed', description: String(error) });
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (!track) return null;

  return (
    <Modal
      open
      onClose={onClose}
      title="Share song"
      description={`“${track.title}” — only people you choose can play it.`}
      size="md"
    >
      <div className="flex max-h-[60vh] flex-col gap-6 overflow-y-auto pr-1">
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink">Friends</h3>
          <label className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2.5 text-sm text-ink">
            <span>All friends can play this song</span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={visibility === 'all_friends'}
              disabled={busy}
              onChange={(event) => {
                const mode = event.target.checked ? 'all_friends' : 'private';
                setVisibility(mode);
                void apply(
                  () => setFriendVisibility(client!, track.id, mode),
                  mode === 'all_friends' ? 'All friends can now play this song' : 'Song is private again',
                );
              }}
            />
          </label>
          {friends.length === 0 ? (
            <p className="px-1 text-xs text-dim">You have no friends yet. Add some from the Friends page.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {friends.map((friend) => {
                const shared = friendShares.has(friend.id);
                return (
                  <li key={friend.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface">
                    <AvatarImage avatarPath={friend.avatar_path} name={friend.display_name} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-ink">{friend.display_name}</span>
                      <span className="block truncate text-xs text-dim">@{friend.username}</span>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void apply(
                          () =>
                            shared
                              ? unshareFriend(client!, track.id, friend.id)
                              : shareWithFriend(client!, track.id, friend.id),
                          shared ? 'Removed their access' : `Shared with ${friend.display_name}`,
                        ).then(load)
                      }
                      className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
                    >
                      {shared ? 'Shared ✓' : 'Share'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink">Groups</h3>
          {groups.length === 0 ? (
            <p className="px-1 text-xs text-dim">You are not in any groups yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {groups.map((group) => {
                const shared = groupShares.has(group.id);
                return (
                  <li key={group.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface">
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{group.name}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void apply(
                          () =>
                            shared
                              ? unshareGroup(client!, track.id, group.id)
                              : shareToGroup(client!, track.id, group.id),
                          shared ? 'Removed group access' : `Shared with ${group.name}`,
                        ).then(load)
                      }
                      className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass disabled:opacity-50"
                    >
                      {shared ? 'Shared ✓' : 'Share'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
