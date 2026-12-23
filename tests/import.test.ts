import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, resetDatabase } from '../src/lib/db';
import { importFiles } from '../src/lib/import';
import { groupAlbums } from '../src/lib/library';
import type { ImportItem } from '../src/types';
import { fixture } from './helpers';

beforeEach(async () => {
  await resetDatabase();
});

describe('importing audio files', () => {
  it('imports multiple files and extracts embedded tags, duration and artwork', async () => {
    const updates: ImportItem[] = [];
    const progress: number[] = [];
    const summary = await importFiles(
      [fixture('aurora.mp3'), fixture('harbour-lights.mp3'), fixture('paper-planes.mp3')],
      {
        onItemUpdate: (item) => {
          updates.push(item);
        },
        onProgress: (done) => progress.push(done),
      },
    );

    expect(summary.imported).toBe(3);
    expect(summary.duplicates).toBe(0);
    expect(summary.failed).toBe(0);
    expect(progress).toEqual([1, 2, 3]);
    expect(updates.some((item) => item.status === 'metadata')).toBe(true);
    expect(updates.every((item) => item.message === undefined || item.status === 'imported')).toBe(true);

    const tracks = await db.tracks.toArray();
    const aurora = tracks.find((track) => track.title === 'Aurora');
    expect(aurora).toBeDefined();
    expect(aurora?.artist).toBe('Nova Sky');
    expect(aurora?.album).toBe('Northern Lights');
    expect(aurora?.albumArtist).toBe('Nova Sky');
    expect(aurora?.trackNo).toBe(1);
    expect(aurora?.year).toBe(2024);
    expect(aurora?.genre).toBe('Ambient');
    expect(aurora?.mimeType).toBe('audio/mpeg');
    expect(aurora?.duration).toBeGreaterThan(3.5);
    expect(aurora?.duration).toBeLessThan(4.6);
    expect(aurora?.artwork).toBeInstanceOf(Blob);
    expect(aurora?.favorite).toBe(false);
    expect(aurora?.accent).toMatch(/^hsl/);

    const harbour = tracks.find((track) => track.title === 'Harbour Lights');
    expect(harbour?.trackNo).toBe(2);
    expect(harbour?.artwork).toBeUndefined();
    expect(harbour?.accent).toMatch(/^hsl/);

    // Audio blobs are stored separately, byte-for-byte.
    const files = await db.files.toArray();
    expect(files).toHaveLength(3);
    const auroraFile = files.find((file) => file.id === aurora?.id);
    expect(auroraFile?.blob.size).toBe(fixture('aurora.mp3').size);

    const albums = groupAlbums(tracks);
    expect(albums).toHaveLength(2);
    expect(albums.find((album) => album.title === 'Northern Lights')?.tracks).toHaveLength(2);
  });

  it('detects duplicates against the library', async () => {
    const first = await importFiles([fixture('aurora.mp3')]);
    expect(first.imported).toBe(1);

    const second = await importFiles([fixture('aurora.mp3')]);
    expect(second.imported).toBe(0);
    expect(second.duplicates).toBe(1);
    expect(second.items[0].message).toContain('Already in your library');
    expect(await db.tracks.count()).toBe(1);
    expect(await db.files.count()).toBe(1);
  });

  it('detects duplicates inside a single batch', async () => {
    const summary = await importFiles([fixture('aurora.mp3'), fixture('aurora.mp3')]);
    expect(summary.imported).toBe(1);
    expect(summary.duplicates).toBe(1);
    expect(summary.items[1].message).toContain('this batch');
  });

  it('reports corrupted files without storing a broken track', async () => {
    const summary = await importFiles([fixture('corrupted.mp3')]);
    expect(summary.imported).toBe(0);
    expect(summary.failed).toBe(1);
    expect(summary.items[0].message).toMatch(/could not be decoded|damaged|unsupported|Could not read/i);
    expect(await db.tracks.count()).toBe(0);
    expect(await db.files.count()).toBe(0);
  });

  it('falls back to file names when tags are missing', async () => {
    const summary = await importFiles([fixture('untagged-voice.wav')]);
    expect(summary.imported).toBe(1);
    const track = (await db.tracks.toArray())[0];
    expect(track.title.toLowerCase()).toContain('untagged');
    expect(track.artist).toBe('Unknown Artist');
    expect(track.album).toBe('Unknown Album');
    expect(track.duration).toBeGreaterThan(1.5);
    expect(track.mimeType).toBe('audio/wav');
  });

  it('rejects non-audio files', async () => {
    const textFile = new File(['not audio'], 'notes.txt', { type: 'text/plain' });
    const summary = await importFiles([textFile]);
    expect(summary.failed).toBe(1);
    expect(summary.items[0].message).toMatch(/supported audio/i);
  });

  it('stops before the next file when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const summary = await importFiles([fixture('aurora.mp3'), fixture('paper-planes.mp3')], { signal: controller.signal });
    expect(summary.imported).toBe(0);
    expect(summary.failed).toBe(2);
    expect(await db.tracks.count()).toBe(0);
  });
});

describe('storage failures', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a quota error without keeping a partial track', async () => {
    const items: ImportItem[] = [];
    vi.spyOn(db.files, 'put').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });

    const summary = await importFiles([fixture('aurora.mp3')], {
      onItemUpdate: (item) => {
        items.push(item);
      },
    });

    expect(summary.imported).toBe(0);
    expect(summary.failed).toBe(1);
    expect(await db.tracks.count()).toBe(0);
    expect(await db.files.count()).toBe(0);
    const failed = items.find((item) => item.status === 'error');
    expect(failed?.message).toMatch(/Not enough browser storage/i);
  });
});
