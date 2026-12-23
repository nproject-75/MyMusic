/** Pure upload-queue state machine (mirrors the style of lib/queue.ts). */

export type UploadItemStatus =
  | 'queued'
  | 'reading-metadata'
  | 'reserving'
  | 'uploading'
  | 'finalizing'
  | 'done'
  | 'error'
  | 'cancelled';

export interface UploadItem {
  /** Stable local id for the queue row. */
  id: string;
  /** Client-generated cloud track UUID; reused across retries. */
  trackId: string;
  fileName: string;
  size: number;
  status: UploadItemStatus;
  /** 0..100 */
  progress: number;
  message?: string;
}

export interface UploadQueueState {
  items: UploadItem[];
}

export function createUploadQueue(): UploadQueueState {
  return { items: [] };
}

export function enqueueItems(
  state: UploadQueueState,
  incoming: Omit<UploadItem, 'status' | 'progress'>[],
): UploadQueueState {
  const fresh: UploadItem[] = incoming.map((item) => ({ ...item, status: 'queued', progress: 0 }));
  return { items: [...state.items, ...fresh] };
}

export function patchItem(
  state: UploadQueueState,
  id: string,
  patch: Partial<UploadItem>,
): UploadQueueState {
  return {
    items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  };
}

export function removeItem(state: UploadQueueState, id: string): UploadQueueState {
  return { items: state.items.filter((item) => item.id !== id) };
}

/** Retry is only meaningful from a failed/cancelled state; the track UUID
 *  (and therefore the idempotent reservation) is preserved. */
export function retryItem(state: UploadQueueState, id: string): UploadQueueState {
  return {
    items: state.items.map((item) =>
      item.id === id && (item.status === 'error' || item.status === 'cancelled')
        ? { ...item, status: 'queued', progress: 0, message: undefined }
        : item,
    ),
  };
}

export function isUploadActive(item: UploadItem): boolean {
  return (
    item.status === 'reading-metadata' ||
    item.status === 'reserving' ||
    item.status === 'uploading' ||
    item.status === 'finalizing'
  );
}
