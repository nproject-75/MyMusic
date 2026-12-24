import { AlertCircle, Check, Download, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import {
  dismissOfflineDownload,
  getOfflineDownloadsSnapshot,
  subscribeOfflineDownloads,
} from '../../lib/offlineCache';

/**
 * Floating progress for Phase 7 offline downloads (started from the track
 * menu). Shows per-song progress, cancel while downloading, and a brief
 * success/error state afterwards.
 */
export function OfflineDownloadsPanel() {
  const downloads = useSyncExternalStore(subscribeOfflineDownloads, getOfflineDownloadsSnapshot, getOfflineDownloadsSnapshot);
  if (downloads.length === 0) return null;

  return (
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] left-3 z-[95] w-[min(20rem,calc(100vw-1.5rem))] space-y-2 sm:bottom-6 sm:left-5" aria-live="polite">
      {downloads.map((download) => (
        <div
          key={download.ref}
          className="animate-fade-up rounded-2xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_94%,transparent)] p-3 shadow-glass backdrop-blur-2xl"
        >
          <div className="flex items-center gap-2">
            {download.status === 'error' ? (
              <AlertCircle size={15} className="shrink-0 text-red-400" aria-hidden="true" />
            ) : download.status === 'done' ? (
              <Check size={15} className="shrink-0 text-emerald-400" aria-hidden="true" />
            ) : (
              <Download size={15} className="shrink-0 text-accent" aria-hidden="true" />
            )}
            <p className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{download.title}</p>
            <button
              type="button"
              className="icon-btn h-6 w-6 shrink-0"
              onClick={() => dismissOfflineDownload(download.ref)}
              aria-label={download.status === 'downloading' ? `Cancel download of ${download.title}` : `Dismiss ${download.title}`}
            >
              <X size={13} />
            </button>
          </div>

          {download.status === 'downloading' && (
            <div className="mt-2">
              <div
                className="h-1 overflow-hidden rounded-full bg-line-strong"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={download.progress}
                aria-label={`Downloading ${download.title}`}
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-200"
                  style={{ width: `${Math.min(100, Math.max(0, download.progress))}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-dim">Downloading for offline… {download.progress}%</p>
            </div>
          )}
          {download.status === 'done' && <p className="mt-1 text-[11px] text-emerald-300">Offline ready — saved on this device.</p>}
          {download.status === 'error' && <p className="mt-1 text-[11px] leading-relaxed text-red-300">{download.error ?? 'Download failed.'}</p>}
        </div>
      ))}
    </div>
  );
}
