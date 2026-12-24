import type { ImportItem, ImportSummary, Track } from '../types';
import { compressArtwork, extractPalette } from './artwork';
import { db } from './db';
import { fingerprintFile } from './fingerprint';
import { guessMimeType, isProbablyAudio, probeAudioDuration, readTags } from './metadata';
import { toLocalTrackRef } from './trackRef';
import { gradientFor, uid } from './utils';

export interface ImportOptions {
  /** Called whenever an item changes status, for live progress UI. */
  onItemUpdate?: (item: ImportItem, index: number) => void;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

const UNKNOWN_ARTIST = 'Unknown Artist';
const UNKNOWN_ALBUM = 'Unknown Album';

function notify(options: ImportOptions, item: ImportItem, index: number) {
  options.onItemUpdate?.({ ...item }, index);
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: number; message?: string; inner?: unknown };
  if (err.name === 'QuotaExceededError' || err.code === 22) return true;
  if (err.name === 'AbortError' && err.message?.toLowerCase().includes('quota')) return true;
  if (err.inner) return isQuotaError(err.inner);
  return false;
}

function quotaMessage(): string {
  return 'Not enough browser storage for this file. Free up space in Settings, or delete some songs, then try again.';
}

/**
 * Import audio files into the library.
 *
 * - Reads embedded tags (title/artist/album/track/artwork) and duration.
 * - Rejects duplicates by content fingerprint (against the library and the batch).
 * - Stores the audio blob in IndexedDB and verifies it is decodable first.
 * - Never leaves partially-imported metadata behind.
 */
export async function importFiles(files: File[], options: ImportOptions = {}): Promise<ImportSummary> {
  const items: ImportItem[] = files.map((file) => ({
    id: uid('imp'),
    fileName: file.name,
    size: file.size,
    status: 'queued',
    progress: 0,
  }));

  const seenInBatch = new Map<string, string>();
  const updated: ImportItem[] = [];
  let done = 0;

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const item = { ...items[index] };
    const advance = (patch: Partial<ImportItem>) => {
      Object.assign(item, patch);
      notify(options, item, index);
      const existing = updated.findIndex((entry) => entry.id === item.id);
      if (existing >= 0) updated[existing] = { ...item };
      else updated.push({ ...item });
    };

    if (options.signal?.aborted) {
      advance({ status: 'error', message: 'Import cancelled', progress: 100 });
      continue;
    }

    try {
      if (!isProbablyAudio(file)) {
        advance({ status: 'error', message: 'Not a supported audio file.', progress: 100 });
        continue;
      }

      advance({ status: 'reading', progress: 8 });
      const fingerprint = await fingerprintFile(file);

      const duplicateOfBatch = seenInBatch.get(fingerprint);
      if (duplicateOfBatch) {
        advance({
          status: 'duplicate',
          message: `Same file as “${duplicateOfBatch}” in this batch.`,
          progress: 100,
        });
        continue;
      }
      seenInBatch.set(fingerprint, file.name);

      const duplicate = await db.tracks.where('fingerprint').equals(fingerprint).first();
      if (duplicate) {
        advance({
          status: 'duplicate',
          message: `Already in your library as “${duplicate.title}”.`,
          progress: 100,
          trackId: duplicate.id,
        });
        continue;
      }

      advance({ status: 'metadata', progress: 30 });
      const { tags, warning } = await readTags(file);
      let duration = tags.duration ?? 0;
      if (!duration) {
        const probed = await probeAudioDuration(file);
        if (probed) duration = probed;
      }
      if (!duration || !Number.isFinite(duration)) {
        advance({
          status: 'error',
          message: 'This audio file could not be decoded by your browser — it may be damaged or use an unsupported codec.',
          progress: 100,
        });
        continue;
      }

      advance({ progress: 60 });
      let artwork = tags.artwork;
      let palette: { accent: string; accentAlt: string } | null = null;
      if (artwork) {
        try {
          artwork = await compressArtwork(artwork);
          palette = await extractPalette(artwork);
        } catch {
          /* keep the original artwork, palette is optional */
        }
      }

      const title = (tags.title ?? '').trim() || file.name.replace(/\.[^.]+$/, '');
      const artist = (tags.artist ?? '').trim() || UNKNOWN_ARTIST;
      const album = (tags.album ?? '').trim() || UNKNOWN_ALBUM;
      const fallbackColors = gradientFor(`${artist} ${album}`);
      const now = Date.now();

      const track: Track = {
        id: toLocalTrackRef(uid('trk')),
        source: 'local',
        title,
        artist,
        album,
        albumArtist: (tags.albumArtist ?? artist).trim() || artist,
        trackNo: tags.trackNo,
        discNo: tags.discNo,
        year: tags.year,
        genre: tags.genre,
        duration: Math.round(duration * 1000) / 1000,
        mimeType: guessMimeType(file),
        fileName: file.name,
        fileSize: file.size,
        fingerprint,
        artwork,
        accent: palette?.accent ?? fallbackColors.accent,
        accentAlt: palette?.accentAlt ?? fallbackColors.accentAlt,
        favorite: false,
        playCount: 0,
        addedAt: now,
        updatedAt: now,
      };
      advance({ status: 'saving', progress: 78, title, artist });

      await db.transaction('rw', db.tracks, db.files, async () => {
        await db.files.put({ id: track.id, blob: file });
        await db.tracks.add(track);
      });

      advance({
        status: 'imported',
        progress: 100,
        trackId: track.id,
        title,
        artist,
        // A tag parse failure is not fatal — the file still plays.
        message: warning ? 'Tags could not be read, so details were taken from the file name.' : undefined,
      });
    } catch (error) {
      advance({
        status: 'error',
        message: isQuotaError(error) ? quotaMessage() : error instanceof Error ? error.message : 'Import failed.',
        progress: 100,
      });
    } finally {
      done += 1;
      options.onProgress?.(done, files.length);
    }
  }

  const finalItems = items.map((item) => updated.find((entry) => entry.id === item.id) ?? item);
  return {
    imported: finalItems.filter((item) => item.status === 'imported').length,
    duplicates: finalItems.filter((item) => item.status === 'duplicate').length,
    failed: finalItems.filter((item) => item.status === 'error').length,
    items: finalItems,
  };
}
