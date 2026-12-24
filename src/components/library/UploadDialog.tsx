import { AlertCircle, Check, Copy, FileAudio, FolderOpen, Loader2, MonitorSmartphone, ShieldCheck, UploadCloud } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ACCEPT_ATTRIBUTE, SUPPORTED_EXTENSIONS } from '../../lib/metadata';
import { importFiles } from '../../lib/import';
import { importPublicCloudFiles, validateUploadFile } from '../../lib/cloud/publicUploadService';
import { cn, formatBytes, uid } from '../../lib/utils';
import { useCloudOptional } from '../../state/CloudProvider';
import { useUI } from '../../state/UIProvider';
import type { ImportItem, ImportSummary } from '../../types';
import { Modal } from '../ui/Modal';

export function UploadDialog() {
  const { uploadOpen, closeUpload, uploadSeedFiles, toast } = useUI();
  const cloud = useCloudOptional();
  const isOwner = cloud?.isOwner ?? false;
  const cloudClient = cloud?.client ?? null;
  const cloudRefresh = cloud?.refresh;
  const [destination, setDestination] = useState<'local' | 'cloud'>('local');
  // Non-owners can never select (or silently fall back into) cloud mode.
  const effectiveDestination = isOwner ? destination : 'local';
  const [items, setItems] = useState<ImportItem[]>([]);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [overall, setOverall] = useState(0);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const startedKeyRef = useRef<string | null>(null);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    startedKeyRef.current = null;
    setItems([]);
    setSummary(null);
    setBusy(false);
    setOverall(0);
    setDestination('local');
  }, []);

  const start = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || busy) return;
      const cloudRequested = destination === 'cloud';
      if (cloudRequested && (!isOwner || !cloudClient)) {
        toast({
          variant: 'error',
          title: 'Cloud upload unavailable',
          description: isOwner
            ? 'Cloud is not configured on this device yet. Add a Supabase project in Settings first.'
            : 'Only the library owner can upload to the cloud library.',
        });
        return;
      }
      // Pre-flight validation: reject non-audio files (and >50 MB cloud
      // uploads) before anything is queued or uploaded, and say why.
      const rejected: { file: File; reason: string }[] = [];
      const accepted = files.filter((file) => {
        const reason = validateUploadFile(file, cloudRequested ? 'cloud' : 'local');
        if (reason) rejected.push({ file, reason });
        return !reason;
      });
      if (rejected.length > 0) {
        const [first] = rejected;
        toast({
          variant: 'error',
          title: `${rejected.length} ${rejected.length === 1 ? 'file' : 'files'} not accepted`,
          description:
            rejected.length === 1
              ? `“${first.file.name}” — ${first.reason}`
              : `${rejected.map((entry) => entry.file.name).join(', ')} — ${first.reason}`,
        });
      }
      if (accepted.length === 0) return;
      files = accepted;

      const initial: ImportItem[] = files.map((file) => ({
        id: uid('imp'),
        fileName: file.name,
        size: file.size,
        status: 'queued',
        progress: 0,
      }));
      setItems(initial);
      setSummary(null);
      setOverall(0);
      setBusy(true);
      const controller = new AbortController();
      abortRef.current = controller;

      const callbacks = {
        signal: controller.signal,
        onItemUpdate: (updated: ImportItem, index: number) => {
          setItems((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...updated } : item)));
        },
        onProgress: (done: number, total: number) => setOverall(total === 0 ? 0 : (done / total) * 100),
      };
      const result = cloudRequested
        ? await importPublicCloudFiles(cloudClient as NonNullable<typeof cloudClient>, files, callbacks)
        : await importFiles(files, callbacks);

      if (cloudRequested && result.imported > 0) {
        void cloudRefresh?.();
      }

      setSummary(result);
      setBusy(false);
      if (controller.signal.aborted) {
        toast({
          title: cloudRequested ? 'Upload stopped' : 'Import stopped',
          description: cloudRequested
            ? 'Files uploaded before stopping were kept in the cloud library.'
            : 'Files imported before stopping were kept.',
        });
      } else if (result.imported > 0) {
        toast({
          variant: 'success',
          title: cloudRequested
            ? `${result.imported} ${result.imported === 1 ? 'song' : 'songs'} uploaded to cloud`
            : `${result.imported} ${result.imported === 1 ? 'song' : 'songs'} imported`,
          description: [
            result.duplicates ? `${result.duplicates} duplicate${result.duplicates === 1 ? '' : 's'} skipped` : null,
            result.failed ? `${result.failed} failed` : null,
          ]
            .filter(Boolean)
            .join(' · ') ||
            (cloudRequested ? 'Visitors can now stream them read-only.' : 'Available offline in your library.'),
        });
      } else if (result.failed > 0) {
        toast({
          variant: 'error',
          title: cloudRequested ? 'Nothing was uploaded' : 'Nothing was imported',
          description: cloudRequested
            ? 'See the details in the upload window.'
            : 'See the details in the import window.',
        });
      }
    },
    [busy, toast, destination, isOwner, cloudClient, cloudRefresh],
  );

  useEffect(() => {
    if (!uploadOpen) {
      reset();
      startedKeyRef.current = null;
      return;
    }
    if (uploadSeedFiles && uploadSeedFiles.length > 0) {
      const key = `${uploadSeedFiles.length}:${uploadSeedFiles.map((file) => `${file.name}:${file.size}`).join('|')}`;
      if (startedKeyRef.current !== key) {
        startedKeyRef.current = key;
        void start(uploadSeedFiles);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadOpen, uploadSeedFiles]);

  const handleFiles = (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;
    void start(files);
  };

  const finished = summary !== null;
  const totalSize = items.reduce((sum, item) => sum + item.size, 0);

  return (
    <Modal
      open={uploadOpen}
      onClose={closeUpload}
      title={
        busy
          ? effectiveDestination === 'cloud'
            ? 'Uploading to cloud'
            : 'Importing your music'
          : finished
            ? effectiveDestination === 'cloud'
              ? 'Upload complete'
              : 'Import complete'
            : 'Import music'
      }
      description={
        busy
          ? effectiveDestination === 'cloud'
            ? 'Reading tags and uploading audio to the cloud library. Keep this window open until it finishes.'
            : 'Reading tags and storing audio in this browser. Keep this window open until it finishes.'
          : finished
            ? `${summary?.imported ?? 0} of ${items.length} files added to your library.`
            : effectiveDestination === 'cloud'
              ? 'Add audio files from your computer. They will be uploaded to the shared cloud library.'
              : 'Add audio files from your computer. They are stored privately in this browser.'
      }
      size="lg"
      footer={
        <>
          {busy ? (
            <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={() => abortRef.current?.abort()}>
              Stop after current file
            </button>
          ) : (
            <button type="button" className="btn btn-ghost h-10 px-4 text-sm" onClick={closeUpload}>
              Close
            </button>
          )}
          {finished && (
            <button type="button" className="btn btn-primary h-10 px-4 text-sm" onClick={() => inputRef.current?.click()}>
              <FolderOpen size={16} /> Import more
            </button>
          )}
        </>
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        multiple
        className="hidden"
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {isOwner && items.length === 0 && (
        <div className="mb-4" role="group" aria-label="Upload destination">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={effectiveDestination === 'local'}
              onClick={() => setDestination('local')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors',
                effectiveDestination === 'local'
                  ? 'border-accent/60 bg-accent/10 text-ink'
                  : 'border-line bg-surface text-dim hover:border-line-strong hover:text-ink',
              )}
            >
              <MonitorSmartphone size={16} aria-hidden="true" /> This device
            </button>
            <button
              type="button"
              aria-pressed={effectiveDestination === 'cloud'}
              onClick={() => setDestination('cloud')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors',
                effectiveDestination === 'cloud'
                  ? 'border-accent/60 bg-accent/10 text-ink'
                  : 'border-line bg-surface text-dim hover:border-line-strong hover:text-ink',
              )}
            >
              <UploadCloud size={16} aria-hidden="true" /> Cloud (shared with friends)
            </button>
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-dim">
            {effectiveDestination === 'cloud'
              ? 'Uploaded to your Supabase project and streamed read-only to visitors. Files over 50 MB are rejected.'
              : 'Stored privately in this browser’s IndexedDB — never uploaded anywhere.'}
          </p>
        </div>
      )}

      {items.length === 0 ? (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            handleFiles(event.dataTransfer.files);
          }}
          className={cn(
            'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
            dragging ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong',
          )}
        >
          <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-line bg-surface text-accent shadow-glass">
            <UploadCloud size={26} aria-hidden="true" />
          </div>
          <h3 className="text-base font-semibold text-ink">Drop audio files here</h3>
          <p className="mt-1 max-w-sm text-sm text-dim">or choose files from your computer. You can select as many as you like.</p>
          <button type="button" className="btn btn-primary mt-5 h-10 px-5 text-sm" onClick={() => inputRef.current?.click()}>
            <FolderOpen size={16} /> Choose files
          </button>
          <p className="mt-5 text-[11px] uppercase tracking-[0.12em] text-faint">
            {SUPPORTED_EXTENSIONS.slice(0, 8).join(' · ')}
          </p>
          {effectiveDestination === 'cloud' ? (
            <p className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-dim">
              <UploadCloud size={13} className="text-emerald-400" aria-hidden="true" />
              Uploaded to the public-read music bucket — visitors can stream, only you can change it.
            </p>
          ) : (
            <p className="mt-3 inline-flex items-center gap-1.5 text-[11.5px] text-dim">
              <ShieldCheck size={13} className="text-emerald-400" aria-hidden="true" />
              {isOwner
                ? 'Files never leave this device — no uploads, no servers.'
                : "Saved on this device only. Your friends can't see your local songs."}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-dim">
              <span>
                {items.length} {items.length === 1 ? 'file' : 'files'} · {formatBytes(totalSize)}
              </span>
              <span className="tabular-nums">{Math.round(overall)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line-strong">
              <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-300" style={{ width: `${overall}%` }} />
            </div>
          </div>

          {summary && (
            <div className="grid grid-cols-3 gap-2">
              <SummaryStat
                label={effectiveDestination === 'cloud' ? 'Added' : 'Imported'}
                value={summary.imported}
                tone="success"
              />
              <SummaryStat
                label={effectiveDestination === 'cloud' ? 'Skipped' : 'Duplicates'}
                value={summary.duplicates}
                tone="neutral"
              />
              <SummaryStat label="Failed" value={summary.failed} tone="danger" />
            </div>
          )}

          <ul className="max-h-[46vh] space-y-1.5 overflow-y-auto pr-1">
            {items.map((item) => (
              <li key={item.id} className="flex items-start gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
                <StatusIcon status={item.status} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{item.title || item.fileName}</p>
                  <p className="mt-0.5 truncate text-[11px] text-faint">
                    {item.artist ? `${item.artist} · ` : ''}
                    {formatBytes(item.size)}
                  </p>
                  {item.message && (
                    <p className={cn('mt-1 text-[11.5px] leading-relaxed', item.status === 'error' ? 'text-red-300' : 'text-dim')}>
                      {item.status === 'duplicate' && <Copy size={10} className="mr-1 inline" aria-hidden="true" />}
                      {item.message}
                    </p>
                  )}
                  {(item.status === 'reading' || item.status === 'metadata' || item.status === 'saving') && (
                    <div
                      className="mt-2 h-1 overflow-hidden rounded-full bg-line-strong"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(item.progress)}
                      aria-label={`Progress for ${item.fileName}`}
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-200"
                        style={{ width: `${Math.min(100, Math.max(0, item.progress))}%` }}
                      />
                    </div>
                  )}
                </div>
                {item.status === 'imported' && (
                  <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                    <Check size={10} /> Added
                  </span>
                )}
                {item.status === 'duplicate' && (
                  <span className="mt-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                    Skipped
                  </span>
                )}
              </li>
            ))}
          </ul>

          {finished && summary && summary.imported > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 text-[12px] text-emerald-200">
              <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              {effectiveDestination === 'cloud' ? (
                <p>Your songs are now in the cloud library — visitors can stream them read-only from All Songs.</p>
              ) : (
                <p>Your songs are now available offline. Open Settings to request persistent storage so the browser will not clear them.</p>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function SummaryStat({ label, value, tone }: { label: string; value: number; tone: 'success' | 'neutral' | 'danger' }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2">
      <p
        className={cn(
          'text-lg font-semibold tabular-nums',
          tone === 'success' ? 'text-emerald-400' : tone === 'danger' ? 'text-red-400' : 'text-ink',
        )}
      >
        {value}
      </p>
      <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-faint">{label}</p>
    </div>
  );
}

function StatusIcon({ status }: { status: ImportItem['status'] }) {
  if (status === 'imported') {
    return (
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-400">
        <Check size={14} />
      </span>
    );
  }
  if (status === 'duplicate') {
    return (
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-amber-400/15 text-amber-300">
        <Copy size={13} />
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-red-500/15 text-red-400">
        <AlertCircle size={14} />
      </span>
    );
  }
  if (status === 'queued') {
    return (
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/5 text-faint">
        <FileAudio size={14} />
      </span>
    );
  }
  return (
    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
      <Loader2 size={14} className="animate-spin" />
    </span>
  );
}
