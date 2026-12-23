import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, Search, UserCheck, UserPlus } from 'lucide-react';
import { AvatarImage } from '../components/cloud/AvatarImage';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import {
  blockUser,
  listBlocked,
  listFriends,
  listIncomingRequests,
  listOutgoingRequests,
  removeFriend,
  respondToFriendRequest,
  searchUsers,
  sendFriendRequest,
  unblockUser,
} from '../lib/cloud/friendsService';
import type { FriendProfile, FriendRequestWithProfile, UserSearchResult } from '../lib/cloud/types';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';

type Tab = 'friends' | 'received' | 'sent' | 'blocked';

export default function FriendsPage() {
  const auth = useAuth();
  const cloud = useCloud();
  const { toast, confirm } = useUI();
  const client = cloud.client;
  const userId = auth.user?.id ?? null;

  const [tab, setTab] = useState<Tab>('friends');
  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [received, setReceived] = useState<FriendRequestWithProfile[]>([]);
  const [sent, setSent] = useState<FriendRequestWithProfile[]>([]);
  const [blocked, setBlocked] = useState<FriendProfile[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!client || !userId) return;
    try {
      const [f, r, s, b] = await Promise.all([
        listFriends(client, userId),
        listIncomingRequests(client, userId),
        listOutgoingRequests(client, userId),
        listBlocked(client, userId),
      ]);
      setFriends(f);
      setReceived(r);
      setSent(s);
      setBlocked(b);
    } catch (error) {
      toast({ variant: 'error', title: 'Friends could not be loaded', description: String(error) });
    }
  }, [client, userId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!client) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    debounceRef.current = window.setTimeout(() => {
      void searchUsers(client, q)
        .then(setResults)
        .catch((error) => toast({ variant: 'error', title: 'Search failed', description: String(error) }))
        .finally(() => setSearching(false));
    }, 300);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, client, toast]);

  const act = async (action: () => Promise<void>, success: string) => {
    try {
      await action();
      toast({ title: success });
      await load();
    } catch (error) {
      toast({ variant: 'error', title: 'Something went wrong', description: String(error) });
    }
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'friends', label: 'Friends', count: friends.length },
    { id: 'received', label: 'Requests', count: received.length },
    { id: 'sent', label: 'Sent' },
    { id: 'blocked', label: 'Blocked' },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Cloud"
        title="Friends"
        subtitle="Find people by username, send requests, and share songs with the friends you choose."
      />

      <div className="relative mt-6 max-w-md">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by username…"
          aria-label="Search users by username"
          className="w-full rounded-full bg-surface py-2.5 pl-10 pr-4 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent"
        />
      </div>

      {query.trim().length >= 2 && (
        <div className="mt-3 max-w-md">
          {searching ? (
            <p className="px-2 text-sm text-dim">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-2 text-sm text-dim">No users match “{query.trim()}”.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {results.map((person) => (
                <li key={person.id} className="flex items-center gap-3 rounded-2xl bg-surface px-3 py-2 shadow-glass">
                  <AvatarImage avatarPath={person.avatar_path} name={person.display_name} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{person.display_name}</span>
                    <span className="block truncate text-xs text-dim">@{person.username}</span>
                  </span>
                  {person.is_self ? (
                    <Link to="/profile" className="rounded-full bg-elev px-3 py-1 text-xs font-medium text-ink">
                      Your profile
                    </Link>
                  ) : person.friendship_state === 'friends' ? (
                    <Link to={`/friends/${person.id}`} className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white">
                      View
                    </Link>
                  ) : person.friendship_state === 'request_sent' ? (
                    <span className="rounded-full bg-elev px-3 py-1 text-xs text-dim">Requested</span>
                  ) : person.friendship_state === 'request_received' ? (
                    <button type="button" onClick={() => setTab('received')} className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white">
                      Respond
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void act(() => sendFriendRequest(client!, person.id), `Friend request sent to ${person.display_name}`)}
                      className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white"
                    >
                      <UserPlus size={13} /> Add
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Friends sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              tab === t.id ? 'bg-accent text-white shadow-glow' : 'bg-surface text-dim shadow-glass hover:text-ink'
            }`}
          >
            {t.label}
            {typeof t.count === 'number' && t.count > 0 ? ` (${t.count})` : ''}
          </button>
        ))}
      </div>

      <div className="mt-5 flex max-w-2xl flex-col gap-2">
        {tab === 'friends' &&
          (friends.length === 0 ? (
            <EmptyState icon={<UserCheck size={24} />} title="No friends yet" description="Search for a username above and send your first friend request." />
          ) : (
            friends.map((friend) => (
              <FriendRow
                key={friend.id}
                profile={friend}
                actions={
                  <>
                    <Link to={`/friends/${friend.id}`} className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass">
                      Profile
                    </Link>
                    <button
                      type="button"
                      className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-red-300 shadow-glass"
                      onClick={() =>
                        void confirm({ title: `Remove ${friend.display_name}?`, description: 'They will lose access to songs you share with friends.', confirmLabel: 'Remove friend' }).then(
                          (ok) => ok && void act(() => removeFriend(client!, friend.id), 'Friend removed'),
                        )
                      }
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-red-300 shadow-glass"
                      onClick={() =>
                        void confirm({ title: `Block ${friend.display_name}?`, description: 'Blocking removes the friendship, cancels pending requests, and stops them seeing your shared songs.', confirmLabel: 'Block', tone: 'danger' }).then(
                          (ok) => ok && void act(() => blockUser(client!, friend.id), 'User blocked'),
                        )
                      }
                    >
                      Block
                    </button>
                  </>
                }
              />
            ))
          ))}

        {tab === 'received' &&
          (received.length === 0 ? (
            <EmptyState icon={<UserPlus size={24} />} title="No incoming requests" description="When someone sends you a friend request it will appear here." />
          ) : (
            received.map((req) => (
              <FriendRow
                key={req.id}
                profile={req.counterpart}
                actions={
                  <>
                    <button type="button" className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white" onClick={() => void act(async () => { await respondToFriendRequest(client!, req.id, 'accept'); }, `You and ${req.counterpart.display_name} are now friends`)}>
                      Accept
                    </button>
                    <button type="button" className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass" onClick={() => void act(async () => { await respondToFriendRequest(client!, req.id, 'reject'); }, 'Request rejected')}>
                      Reject
                    </button>
                  </>
                }
              />
            ))
          ))}

        {tab === 'sent' &&
          (sent.length === 0 ? (
            <EmptyState icon={<UserPlus size={24} />} title="No sent requests" description="Requests you send will wait here until they respond." />
          ) : (
            sent.map((req) => (
              <FriendRow
                key={req.id}
                profile={req.counterpart}
                actions={
                  <button type="button" className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass" onClick={() => void act(async () => { await respondToFriendRequest(client!, req.id, 'cancel'); }, 'Request cancelled')}>
                    Cancel
                  </button>
                }
              />
            ))
          ))}

        {tab === 'blocked' &&
          (blocked.length === 0 ? (
            <EmptyState icon={<Ban size={24} />} title="Nobody blocked" description="Blocked users cannot friend-request you or play your shared songs." />
          ) : (
            blocked.map((person) => (
              <FriendRow
                key={person.id}
                profile={person}
                actions={
                  <button type="button" className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-ink shadow-glass" onClick={() => void act(() => unblockUser(client!, person.id), 'User unblocked')}>
                    Unblock
                  </button>
                }
              />
            ))
          ))}
      </div>
    </div>
  );
}

function FriendRow({ profile, actions }: { profile: FriendProfile; actions: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-glass">
      <AvatarImage avatarPath={profile.avatar_path} name={profile.display_name} size={40} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{profile.display_name}</span>
        <span className="block truncate text-xs text-dim">@{profile.username}</span>
      </span>
      <span className="flex flex-wrap items-center justify-end gap-1.5">{actions}</span>
    </div>
  );
}

