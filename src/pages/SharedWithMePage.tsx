import { Link } from 'react-router-dom';
import { Share2 } from 'lucide-react';
import { CloudTrackList } from '../components/cloud/CloudTrackList';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { cloudRowToTrack } from '../lib/cloud/adapter';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';

const VIA_LABEL: Record<string, string> = {
  selected_friend: 'Shared with you directly',
  all_friends: 'Shared with all friends',
  group: 'Shared with a group',
};

export default function SharedWithMePage() {
  const cloud = useCloud();
  const { toast } = useUI();

  const toggle = async (trackId: string) => {
    try {
      await cloud.toggleFavorite(trackId);
    } catch (error) {
      toast({ variant: 'error', title: 'Favorite failed', description: String(error) });
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Cloud"
        title="Shared With Me"
        subtitle="Songs friends and groups have shared with you. Access is checked again before every play — if a share is removed, playback stops being available."
      />
      <div className="mt-6">
        {cloud.sharedRows.length === 0 ? (
          <EmptyState
            icon={<Share2 size={24} />}
            title="Nothing shared yet"
            description="When friends share songs with you — directly, to all friends, or via a group — they will appear here."
            action={
              <Link to="/friends" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow">
                Find friends
              </Link>
            }
          />
        ) : (
          <CloudTrackList
            items={cloud.sharedRows.map((row) => ({
              track: cloudRowToTrack(row, { favorite: cloud.favoriteIds.has(row.id) }),
              subtitle: `${row.owner_display_name ?? 'A friend'} · ${row.via_label ? `${row.via_label} · ` : ''}${VIA_LABEL[row.via] ?? row.via} · ${row.artist}`,
            }))}
            queueLabel="Shared With Me"
            onToggleFavorite={(track) => void toggle(track.id)}
          />
        )}
      </div>
    </div>
  );
}
