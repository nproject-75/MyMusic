import { serviceErrorMessage } from './errors';

/**
 * Shared upload primitives for the owner-public catalogue uploader
 * (src/lib/cloud/publicUploadService.ts): error mapping and the raw XHR
 * uploader. (The architecture-A reservation/quota upload flow that used
 * to live here is archived on `archive/v2-friends-system` — see
 * docs/v2/salvage-map.md.)
 */

export function friendlyUploadError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') return 'Upload cancelled.';
  return serviceErrorMessage(error, 'Upload failed.');
}

interface XhrUploadArgs {
  baseUrl: string;
  anonKey: string;
  accessToken: string;
  path: string;
  file: File;
  contentType: string;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

/**
 * Direct XHR upload to the Storage REST endpoint (the same call the SDK
 * makes with fetch). XHR is used because it reports upload progress and
 * supports abort, which fetch-based storage uploads do not expose.
 */
export function uploadViaXhr(args: XhrUploadArgs): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const encodedPath = args.path.split('/').map(encodeURIComponent).join('/');
    xhr.open('POST', `${args.baseUrl.replace(/\/$/, '')}/storage/v1/object/music/${encodedPath}`);
    xhr.setRequestHeader('Authorization', `Bearer ${args.accessToken}`);
    xhr.setRequestHeader('apikey', args.anonKey);
    xhr.setRequestHeader('Content-Type', args.contentType);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        args.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Storage upload failed (${xhr.status}): ${xhr.responseText.slice(0, 300)}`));
    };
    xhr.onerror = () => reject(new Error('Upload failed because of a network problem.'));
    const onAbort = () => xhr.abort();
    args.signal?.addEventListener('abort', onAbort, { once: true });
    xhr.onabort = () => {
      args.signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    if (args.signal?.aborted) {
      reject(new DOMException('Upload cancelled.', 'AbortError'));
      return;
    }
    xhr.send(args.file);
  });
}
