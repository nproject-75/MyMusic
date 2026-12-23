import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, UploadCloud, X } from 'lucide-react';
import { ACCEPT_ATTRIBUTE, isProbablyAudio } from '../../lib/metadata';
import {
  extractUploadMetadata,
  fileSizeLimitError,
  friendlyUploadError,
  uploadCloudTrack,
  type UploadMetadata,
} from '../../lib/cloud/uploadService';
import { getQuotaSummary } from '../../lib/cloud/sharingService';
import {
  createUploadQueue,
  enqueueItems,
  isUploadActive,
  patchItem,
  removeItem,
  retryItem,
  type UploadItem,
  type UploadQueueState,
} from '../../lib/cloud/uploadQueue';
import { useCloud } from '../../state/CloudProvider';
import { useAuthOptional } from '../../state/AuthProvider';
import { useUI } from '../../state/UIProvider';
import { formatBytes } from '../../lib/utils';
import { EmptyState } from '../ui/EmptyState';

function newTrackUuid(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  const hex = (n: number) =>
    Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

const STATUS_LABEL: Record<UploadItem['status'], string> = {
  queued: 'Queued',
  'reading-metadata': 'Reading tags…',
  reserving: 'Reserving space…',
  uploading: 'Uploading…',
  finalizing: 'Finishing…',
  done: 'Uploaded',
  error: 'Failed',
  cancelled: 'Cancelled',
};

/** Multi-file cloud upload queue with progress, cancel and retry.
 *  Sequential processing keeps quota behaviour predictable. */
export function UploadManager() {
  const cloud = useCloud();
  const auth = useAuthOptional();
  const { toast } = useUI();
  // Server-configured per-file maximum (app_config.max_file_bytes), loaded
  // once for early client-side rejection. uploadCloudTrack re-checks it
  // against the server value before reserving, so a stale value here can
  // never bypass the real limit.
  const [maxFileBytes, setMaxFileBytes] = useState<number | null>(null);
  const client = cloud.client;
  const userId = auth?.user?.id ?? null;
  useEffect(() => {
    if (!client || !userId) return;
    let live = true;
    getQuotaSummary(client, userId)
      .then((summary) => {
        if (live && summary.config) setMaxFileBytes(summary.config.max_file_bytes);
      })
      .catch(() => {
        /* informational only; reserve_storage still enforces server-side */
      });
    return () => {
      live = false;
    };
  }, [client, userId]);
  const [queue, setQueue] = useState<UploadQueueState>(() => createUploadQueue());
  const [dragActive, setDragActive] = useState(false);
  const filesRef = useRef(new Map<string, File>());
  const controllersRef = useRef(new Map<string, AbortController>());
  const metaOverridesRef = useRef(new Map<string, Partial<UploadMetadata>>());
  const inputRef = useRef<HTMLInputElement | null>(null);

  const patch = useCallback((id: string, patch: Partial<UploadItem>) => {
    setQueue((prev) => patchItem(prev, id, patch));
  }, []);

  const addFiles = useCallback(
    (incoming: File[]) => {
      const accepted = incoming.filter((file) => isProbablyAudio(file));
      if (accepted.length < incoming.length) {
        toast({
          variant: 'error',
          title: 'Some files were skipped',
          description: 'Only supported audio files can be uploaded.',
        });
      }
      if (accepted.length === 0) return;
      const entries = accepted.map((file) => {
        const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        filesRef.current.set(id, file);
        return { file, id, trackId: newTrackUuid(), fileName: file.name, size: file.size };
      });
      const oversize = entries
        .map((entry) => ({ entry, message: fileSizeLimitError(entry.file.size, maxFileBytes) }))
        .filter((x) => x.message !== null);
      setQueue((prev) => {
        let next = enqueueItems(prev, entries);
        for (const { entry, message } of oversize) {
          next = patchItem(next, entry.id, { status: 'error', message: message ?? undefined, progress: 0 });
        }
        return next;
      });
      if (oversize.length > 0) {
        toast({
          variant: 'error',
          title: 'Some files are too large',
          description: `Per-song limit is ${maxFileBytes ? formatBytes(maxFileBytes) : 'the configured maximum'}. Oversize files were marked in the queue and not uploaded.`,
        });
      }
    },
    [toast, maxFileBytes],
  );

  const runUpload = useCallback(
    async (item: UploadItem) => {
      const client = cloud.client;
      const file = filesRef.current.get(item.id);
      if (!client || !file) return;
      const controller = new AbortController();
      controllersRef.current.set(item.id, controller);
      // B5: fail oversize files immediately — before reading metadata,
      // reserving storage, or sending bytes. (uploadCloudTrack also
      // checks the server-configured value before reserving.)
      const sizeError = fileSizeLimitError(file.size, maxFileBytes);
      if (sizeError) {
        patch(item.id, { status: 'error', message: sizeError, progress: 0 });
        controllersRef.current.delete(item.id);
        return;
      }
      try {
        patch(item.id, { status: 'reading-metadata', progress: 2, message: undefined });
        const extracted = await extractUploadMetadata(file);
        const overrides = metaOverridesRef.current.get(item.id) ?? {};
        const metadata: UploadMetadata = { ...extracted, ...overrides };
        if (controller.signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');

        patch(item.id, { status: 'reserving', progress: 6 });
        patch(item.id, { status: 'uploading', progress: 8 });
        await uploadCloudTrack(client, {
          file,
          trackId: item.trackId,
          metadata,
          signal: controller.signal,
          maxFileBytes,
          onProgress: (percent) =>
            patch(item.id, { status: 'uploading', progress: 8 + Math.round(percent * 0.85) }),
        });
        patch(item.id, { status: 'finalizing', progress: 96 });
        patch(item.id, { status: 'done', progress: 100 });
        await cloud.refresh();
        toast({ title: `“${metadata.title}” uploaded`, description: 'Find it under My Uploads.' });
      } catch (error) {
        const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
        patch(item.id, {
          status: aborted ? 'cancelled' : 'error',
          message: aborted ? 'Upload cancelled.' : friendlyUploadError(error),
          progress: aborted ? item.progress : 0,
        });
      } finally {
        controllersRef.current.delete(item.id);
      }
      // item.progress in catch is stale by design (last rendered value);
      // cancelled items keep whatever progress the UI last showed.
    },
    [cloud, patch, toast, maxFileBytes],
  );

  const uploadAll = useCallback(async () => {
    for (const item of queue.items) {
      if (item.status === 'queued') await runUpload(item);
    }
  }, [queue.items, runUpload]);

  const retry = useCallback(
    (item: UploadItem) => {
      setQueue((prev) => retryItem(prev, item.id));
      void runUpload({ ...item, status: 'queued', progress: 0 });
    },
    [runUpload],
  );

  const queuedCount = queue.items.filter((i) => i.status === 'queued').length;

  return (
    <div className="flex flex-col gap-5">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragActive(false);
          addFiles(Array.from(event.dataTransfer.files ?? []));
        }}
        className={`rounded-3xl border border-dashed px-6 py-10 text-center transition-colors ${
          dragActive ? 'border-accent bg-surface' : 'border-line'
        }`}
      >
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-surface text-accent shadow-glass">
          <UploadCloud size={24} />
        </div>
        <p className="text-sm font-medium text-ink">Drop audio files here, or</p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-3 rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white shadow-glow"
        >
          Choose files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="hidden"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
        <p className="mt-3 text-xs text-dim">MP3, M4A, WAV, OGG, FLAC and more — up to {maxFileBytes ? formatBytes(maxFileBytes) : '50 MB'} per song on the free plan. Files are private until you share them.</p>
      </div>

      {queue.items.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Upload queue ({queue.items.length})</h2>
            {queuedCount > 0 && (
              <button
                type="button"
                onClick={() => void uploadAll()}
                className="rounded-full bg-accent px-4 py-1.5 text-xs font-semibold text-white shadow-glow"
              >
                Upload all
              </button>
            )}
          </div>
          <ul className="flex flex-col gap-2">
            {queue.items.map((item) => (
              <li key={item.id} className="rounded-2xl bg-surface px-4 py-3 shadow-glass">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{item.fileName}</p>
                    <p className="text-xs text-dim">
                      {formatBytes(item.size)} · {STATUS_LABEL[item.status]}
                      {item.message ? ` — ${item.message}` : ''}
                    </p>
                  </div>
                  {item.status === 'queued' && (
                    <input
                      aria-label="Title override"
                      placeholder="Title (optional)"
                      className="w-40 rounded-lg bg-elev px-2 py-1 text-xs text-ink"
                      onChange={(event) => {
                        const prev = metaOverridesRef.current.get(item.id) ?? {};
                        metaOverridesRef.current.set(item.id, { ...prev, title: event.target.value });
                      }}
                    />
                  )}
                  {item.status === 'queued' && (
                    <button
                      type="button"
                      onClick={() => void runUpload(item)}
                      className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white"
                    >
                      Upload
                    </button>
                  )}
                  {isUploadActive(item) && (
                    <button
                      type="button"
                      aria-label="Cancel upload"
                      onClick={() => controllersRef.current.get(item.id)?.abort()}
                      className="icon-btn text-dim"
                    >
                      <X size={16} />
                    </button>
                  )}
                  {(item.status === 'error' || item.status === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => retry(item)}
                      className="icon-btn text-dim"
                      aria-label="Retry upload"
                    >
                      <RotateCcw size={16} />
                    </button>
                  )}
                  {(item.status === 'done' || item.status === 'error' || item.status === 'cancelled') && (
                    <button
                      type="button"
                      aria-label="Dismiss"
                      onClick={() => {
                        filesRef.current.delete(item.id);
                        controllersRef.current.get(item.id)?.abort();
                        setQueue((prev) => removeItem(prev, item.id));
                      }}
                      className="icon-btn text-dim"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-elev">
                  <div
                    className={`h-full rounded-full transition-all ${
                      item.status === 'error' ? 'bg-red-400' : 'bg-accent'
                    }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-dim">
            Finished songs appear under{' '}
            <Link to="/my-uploads" className="font-medium text-accent">
              My Uploads
            </Link>
            .
          </p>
        </div>
      )}

      {queue.items.length === 0 && (
        <EmptyState
          icon={<UploadCloud size={24} />}
          title="Nothing queued"
          description="Choose one or more songs to upload them privately to your cloud library."
        />
      )}
    </div>
  );
}
