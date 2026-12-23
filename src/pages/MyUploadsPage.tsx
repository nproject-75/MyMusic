import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CloudUpload, Pencil, Share2, Trash2 } from 'lucide-react';
import { CloudTrackList } from '../components/cloud/CloudTrackList';
import { ShareDialog } from '../components/cloud/ShareDialog';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { cloudRowToTrack } from '../lib/cloud/adapter';
import {
  deleteMyTrack,
  getQuotaSummary,
  listOrphanObjects,
  removeObjects,
} from '../lib/cloud/sharingService';
import { updateMyTrackMetadata } from '../lib/cloud/uploadService';
import type { AppConfigRow, CloudTrackRow, QuotaCounterRow } from '../lib/cloud/types';
import { useAuth } from '../state/AuthProvider';
import { useCloud } from '../state/CloudProvider';
import { useUI } from '../state/UIProvider';
import { formatBytes } from '../lib/utils';

const inputClass =
  'w-full rounded-xl bg-surface px-3.5 py-2 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

export default function MyUploadsPage() {
  const auth = useAuth();
  const cloud = useCloud();
  const { toast, confirm } = useUI();
  const client = cloud.client;
  const userId = auth.user?.id ?? null;

  const [shareTarget, setShareTarget] = useState<CloudTrackRow | null>(null);
  const [editTarget, setEditTarget] = useState<CloudTrackRow | null>(null);
  const [editForm, setEditForm] = useState({ title: '', artist: '', album: '', year: '', genre: '', lyrics: '' });
  const [config, setConfig] = useState<AppConfigRow | null>(null);
  const [counter, setCounter] = useState<QuotaCounterRow | null>(null);
  const [orphans, setOrphans] = useState<string[] | null>(null);

  const loadQuota = useCallback(async () => {
    if (!client || !userId) return;
    try {
      const summary = await getQuotaSummary(client, userId);
      setConfig(summary.config);
      setCounter(summary.counter);
    } catch {
      /* quota card is informational */
    }
  }, [client, userId]);

  useEffect(() => {
    void loadQuota();
  }, [loadQuota, cloud.ownRows.length]);

  const openEdit = (row: CloudTrackRow) => {
    setEditTarget(row);
    setEditForm({
      title: row.title,
      artist: row.artist,
      album: row.album,
      year: row.year ? String(row.year) : '',
      genre: row.genre ?? '',
      lyrics: row.lyrics ?? '',
    });
  };

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !editTarget) return;
    try {
      await updateMyTrackMetadata(client, editTarget.id, {
        title: editForm.title.trim() || editTarget.title,
        artist: editForm.artist.trim(),
        album: editForm.album.trim(),
        year: editForm.year ? Number(editForm.year) : null,
        genre: editForm.genre.trim() || null,
        lyrics: editForm.lyrics.trim() || null,
      });
      toast({ title: 'Song details saved' });
      setEditTarget(null);
      await cloud.refresh();
      await loadQuota();
    } catch (error) {
      toast({ variant: 'error', title: 'Could not save details', description: String(error) });
    }
  };

  const remove = async (row: CloudTrackRow) => {
    if (!client) return;
    const ok = await confirm({
      title: `Delete “${row.title}” permanently?`,
      description: 'The cloud copy will be removed and its quota freed. Shares of this song will stop working.',
      confirmLabel: 'Delete song',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteMyTrack(client, row);
      toast({ title: 'Song deleted' });
      await cloud.refresh();
      await loadQuota();
    } catch (error) {
      toast({ variant: 'error', title: 'Delete failed', description: String(error) });
    }
  };

  const scanOrphans = async () => {
    if (!client || !userId) return;
    try {
      setOrphans(await listOrphanObjects(client, userId, cloud.ownRows));
    } catch (error) {
      toast({ variant: 'error', title: 'Cleanup scan failed', description: String(error) });
    }
  };

  const providerCap = config ? config.provider_storage_limit_bytes - config.provider_headroom_bytes : 0;
  const effectivePersonal = config ? Math.min(config.personal_quota_bytes, providerCap) : 0;
  const usedTotal = counter ? counter.used_bytes + counter.reserved_bytes : 0;

  return (
    <div>
      <PageHeader
        eyebrow="Cloud"
        title="My Uploads"
        subtitle="Your private cloud songs. Only you can see, edit or delete these originals — sharing grants playback only."
        actions={
          <Link to="/upload" className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow">
            <CloudUpload size={15} /> Upload songs
          </Link>
        }
      />

      {config && counter && (
        <div className="mt-6 grid max-w-2xl grid-cols-2 gap-2 sm:grid-cols-4">
          <QuotaStat label="Used" value={formatBytes(counter.used_bytes)} />
          <QuotaStat label="Reserving" value={formatBytes(counter.reserved_bytes)} />
          <QuotaStat label="Your quota" value={`${formatBytes(usedTotal)} / ${formatBytes(effectivePersonal)}`} />
          <QuotaStat label="Max per file" value={formatBytes(config.max_file_bytes)} />
        </div>
      )}

      <div className="mt-6">
        {cloud.ownRows.length === 0 ? (
          <EmptyState
            icon={<CloudUpload size={24} />}
            title="No uploads yet"
            description="Upload your first song to your private cloud library. It stays private until you choose to share it."
            action={
              <Link to="/upload" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white shadow-glow">
                Upload songs
              </Link>
            }
          />
        ) : (
          <CloudTrackList
            items={cloud.ownRows.map((row) => ({
              track: cloudRowToTrack(row, { favorite: cloud.favoriteIds.has(row.id) }),
              subtitle: `${row.artist} · ${row.album} · ${row.friend_visibility === 'all_friends' ? 'All friends' : 'Private'}`,
            }))}
            queueLabel="My Uploads"
            onToggleFavorite={(track) => void cloud.toggleFavorite(track.id).catch(() => undefined)}
            renderActions={(track) => {
              const row = cloud.ownRows.find((r) => r.id === track.id.replace('cloud:', '')) ?? null;
              if (!row) return null;
              return (
                <>
                  <button type="button" className="icon-btn text-dim" aria-label="Share song" onClick={() => setShareTarget(row)}>
                    <Share2 size={16} />
                  </button>
                  <button type="button" className="icon-btn text-dim" aria-label="Edit song details" onClick={() => openEdit(row)}>
                    <Pencil size={16} />
                  </button>
                  <button type="button" className="icon-btn text-red-300" aria-label="Delete song" onClick={() => void remove(row)}>
                    <Trash2 size={16} />
                  </button>
                </>
              );
            }}
          />
        )}
      </div>

      <div className="mt-10 max-w-2xl rounded-3xl bg-surface p-4 shadow-glass">
        <h2 className="text-sm font-semibold text-ink">Storage cleanup</h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">
          If an upload was interrupted after sending its file, the object can remain without a song entry. Scanning lists those leftovers under your prefix; deleting them is safe.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => void scanOrphans()} className="rounded-full bg-elev px-4 py-1.5 text-xs font-semibold text-ink">
            Scan for orphaned files
          </button>
          {orphans && orphans.length > 0 && (
            <button
              type="button"
              className="rounded-full bg-red-500/15 px-4 py-1.5 text-xs font-semibold text-red-200"
              onClick={() =>
                void (async () => {
                  if (!client) return;
                  await removeObjects(client, orphans);
                  toast({ title: `${orphans.length} orphaned file(s) deleted` });
                  setOrphans([]);
                })()
              }
            >
              Delete {orphans.length} orphaned file(s)
            </button>
          )}
        </div>
        {orphans && orphans.length === 0 && <p className="mt-2 text-xs text-dim">No orphaned files found.</p>}
        {orphans && orphans.length > 0 && (
          <ul className="mt-2 text-xs text-dim">
            {orphans.map((path) => (
              <li key={path} className="truncate">{path}</li>
            ))}
          </ul>
        )}
      </div>

      {shareTarget && (
        <ShareDialog
          track={shareTarget}
          onClose={() => setShareTarget(null)}
          onChanged={() => void cloud.refresh()}
        />
      )}

      <Modal open={editTarget !== null} onClose={() => setEditTarget(null)} title="Edit song details" size="md">
        <form onSubmit={saveEdit} className="flex flex-col gap-3">
          <input className={inputClass} value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} placeholder="Title" />
          <input className={inputClass} value={editForm.artist} onChange={(e) => setEditForm({ ...editForm, artist: e.target.value })} placeholder="Artist" />
          <input className={inputClass} value={editForm.album} onChange={(e) => setEditForm({ ...editForm, album: e.target.value })} placeholder="Album" />
          <div className="grid grid-cols-2 gap-2">
            <input className={inputClass} value={editForm.year} onChange={(e) => setEditForm({ ...editForm, year: e.target.value })} placeholder="Year" inputMode="numeric" />
            <input className={inputClass} value={editForm.genre} onChange={(e) => setEditForm({ ...editForm, genre: e.target.value })} placeholder="Genre" />
          </div>
          <textarea className={inputClass} rows={4} value={editForm.lyrics} onChange={(e) => setEditForm({ ...editForm, lyrics: e.target.value })} placeholder="Lyrics (optional)" />
          <button type="submit" className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow">
            Save details
          </button>
        </form>
      </Modal>
    </div>
  );
}

function QuotaStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface px-4 py-3 shadow-glass">
      <p className="text-[11px] font-medium uppercase tracking-wider text-dim">{label}</p>
      <p className="mt-0.5 truncate text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}
