import { parseBlob, selectCover } from 'music-metadata';
import type { ParsedTags } from '../types';

/** Extensions we accept. Actual playback support is verified by decoding. */
export const SUPPORTED_EXTENSIONS = ['mp3', 'm4a', 'm4b', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba', 'webm', 'aif', 'aiff'];

export const ACCEPT_ATTRIBUTE = `audio/*,${SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}`;

export function extensionOf(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName);
  return match ? match[1].toLowerCase() : '';
}

export function isProbablyAudio(file: File): boolean {
  if (file.type.startsWith('audio/')) return true;
  if (file.type === 'application/ogg' || file.type === 'video/webm') return true;
  return SUPPORTED_EXTENSIONS.includes(extensionOf(file.name));
}

export function guessMimeType(file: File): string {
  if (file.type) return file.type;
  const ext = extensionOf(file.name);
  const map: Record<string, string> = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    m4b: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    weba: 'audio/webm',
    webm: 'audio/webm',
    aif: 'audio/aiff',
    aiff: 'audio/aiff',
  };
  return map[ext] ?? 'audio/mpeg';
}

/** Best-effort tags from the file name when embedded metadata is missing. */
export function fallbackTagsFromFileName(fileName: string): ParsedTags {
  const withoutExtension = fileName.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const withoutTrackNo = withoutExtension.replace(/^\d{1,3}\s*[.)\-–]\s+/, '').trim();
  const base = withoutTrackNo || withoutExtension;

  const separator = base.indexOf(' - ');
  if (separator > 0) {
    const artist = base.slice(0, separator).trim();
    const title = base.slice(separator + 3).trim();
    if (artist && title) return { title, artist };
  }
  return { title: base || fileName };
}

export interface ReadTagsResult {
  tags: ParsedTags;
  warning?: string;
}

/**
 * Reads embedded tags with music-metadata. Never throws: on parse failure we
 * fall back to the file name and let the caller probe the duration separately.
 */
export async function readTags(file: File): Promise<ReadTagsResult> {
  const fallback = fallbackTagsFromFileName(file.name);
  try {
    const metadata = await parseBlob(file, { duration: true, skipCovers: false });
    const common = metadata.common ?? {};
    const format = metadata.format ?? {};

    let artwork: Blob | undefined;
    const cover = selectCover(common.picture);
    if (cover?.data) {
      try {
        const bytes = new Uint8Array(cover.data);
        artwork = new Blob([bytes.buffer as ArrayBuffer], { type: cover.format || 'image/jpeg' });
      } catch {
        artwork = undefined;
      }
    }

    const duration = Number.isFinite(format.duration) && (format.duration ?? 0) > 0 ? format.duration : undefined;
    const artist = clean(common.artist) ?? clean(common.artists?.[0]);
    const albumArtist = clean(common.albumartist) ?? artist;

    return {
      tags: {
        title: clean(common.title) ?? fallback.title,
        artist,
        album: clean(common.album),
        albumArtist,
        trackNo: numberOrUndefined(common.track?.no),
        discNo: numberOrUndefined(common.disk?.no),
        year: numberOrUndefined(common.year),
        genre: clean(common.genre?.[0]),
        duration,
        artwork,
      },
    };
  } catch (error) {
    return {
      tags: fallback,
      warning: error instanceof Error ? error.message : 'Could not read embedded metadata',
    };
  }
}

function clean(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Decodes the file in an <audio> element to get a trustworthy duration when
 * the container has no duration header (e.g. some VBR MP3s / webm streams).
 * Returns null when the browser cannot decode the file.
 */
export function probeAudioDuration(blob: Blob, timeoutMs = 10_000): Promise<number | null> {
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    let settled = false;

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', () => {
      const duration = audio.duration;
      finish(Number.isFinite(duration) && duration > 0 ? duration : null);
    });
    audio.addEventListener('error', () => finish(null));
    audio.src = url;
  });
}
