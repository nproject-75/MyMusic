import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { UserCheck, UserPlus, UserX } from 'lucide-react';
import { AvatarImage } from '../components/cloud/AvatarImage';
import { CloudTrackList } from '../components/cloud/CloudTrackList';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { cloudRowToTrack } from '../lib/cloud/adapter';
import { blockUser, getProfile, listBlocked, listFriends, removeFriend, sendFriendRequest, unblockUser } from '../lib/cloud/friendsService';
import type { FriendProfile } from '../lib/cloud/types';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';

export default function FriendProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const auth = useAuth();
  const cloud = useCloud();
  const { toast, confirm } = useUI();
  const client = cloud.client;
  const myId = auth.user?.id ?? null;

  const [profile, setProfile] = useState<FriendProfile | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [isFriend, setIsFriend] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);

  const load = useCallback(async () => {
    if (!client || !userId || !myId) return;
    try {
      const [p, friends, blocked] = await Promise.all([
        getProfile(client, userId),
        listFriends(client, myId),
        listBlocked(client, myId),
      ]);
      setProfile(p);
      setIsFriend(friends.some((f) => f.id === userId));
      setIsBlocked(blocked.some((b) => b.id === userId));
    } catch {
      setProfile(null);
    } finally {
      setLoaded(true);
    }
  }, [client, userId, myId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: () => Promise<void>, success: string) => {
    try {
      await action();
      toast({ title: success });
      await load();
    } catch (error) {
      toast({ variant: 'error', title: 'Something went wrong', description: String(error) });
    }
  };

  if (loaded && !profile) {
    return (
      <EmptyState
        icon={<UserX size={24} />}
        title="Profile unavailable"
        description="This profile is not visible to you. It may not exist, or you may not be connected yet."
        action={
          <Link to="/friends" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow">
            Back to Friends
          </Link>
        }
      />
    );
  }
  if (!profile) return <p className="py-16 text-center text-sm text-dim">Loading profile…</p>;

  const isSelf = userId === myId;
  const sharedWithMe = cloud.sharedRows.filter((row) => row.owner_id === userId);

  return (
    <div>
      <PageHeader
        eyebrow="Friend profile"
        title={profile.display_name}
        subtitle={`@${profile.username}`}
      />
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <AvatarImage avatarPath={profile.avatar_path} name={profile.display_name} size={72} />
        <div className="flex flex-wrap gap-2">
          {isSelf ? (
            <Link to="/profile" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow">
              Edit your profile
            </Link>
          ) : isBlocked ? (
            <button type="button" className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-ink shadow-glass" onClick={() => void act(() => unblockUser(client!, userId!), 'User unblocked')}>
              Unblock
            </button>
          ) : isFriend ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-4 py-2 text-sm font-medium text-ink shadow-glass">
                <UserCheck size={15} className="text-accent" /> Friends
              </span>
              <button
                type="button"
                className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-red-300 shadow-glass"
                onClick={() =>
                  void confirm({ title: `Remove ${profile.display_name}?`, confirmLabel: 'Remove friend' }).then(
                    (ok) => ok && void act(() => removeFriend(client!, userId!), 'Friend removed'),
                  )
                }
              >
                Remove friend
              </button>
              <button
                type="button"
                className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-red-300 shadow-glass"
                onClick={() =>
                  void confirm({ title: `Block ${profile.display_name}?`, description: 'This also removes the friendship and their access to your shared songs.', confirmLabel: 'Block', tone: 'danger' }).then(
                    (ok) => ok && void act(() => blockUser(client!, userId!), 'User blocked'),
                  )
                }
              >
                Block
              </button>
            </>
          ) : (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow"
              onClick={() => void act(() => sendFriendRequest(client!, userId!), 'Friend request sent')}
            >
              <UserPlus size={15} /> Send friend request
            </button>
          )}
        </div>
      </div>

      <h2 className="mt-10 text-lg font-semibold text-ink">Songs shared with you</h2>
      {sharedWithMe.length === 0 ? (
        <p className="mt-3 text-sm text-dim">No songs are currently shared with you by {profile.display_name}.</p>
      ) : (
        <div className="mt-3">
          <CloudTrackList
            items={sharedWithMe.map((row) => ({
              track: cloudRowToTrack(row, { favorite: cloud.favoriteIds.has(row.id) }),
              subtitle: `${row.artist} · ${row.album}`,
            }))}
            queueLabel={`Songs from ${profile.display_name}`}
            onToggleFavorite={(track) => void cloud.toggleFavorite(track.id)}
          />
        </div>
      )}
    </div>
  );
}
