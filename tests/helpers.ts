import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Track } from '../src/types';

export function fixture(name: string): File {
  const buffer = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', name));
  const type = name.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg';
  return new File([new Uint8Array(buffer)], name, { type, lastModified: 1_700_000_000_000 });
}

let counter = 0;

export function makeTrack(overrides: Partial<Track> = {}): Track {
  counter += 1;
  const now = Date.now();
  return {
    id: `track-${counter}`,
    title: `Song ${counter}`,
    artist: 'Test Artist',
    album: 'Test Album',
    albumArtist: 'Test Artist',
    duration: 180 + counter,
    mimeType: 'audio/mpeg',
    fileName: `song-${counter}.mp3`,
    fileSize: 1024 * counter,
    fingerprint: `fingerprint-${counter}`,
    favorite: false,
    playCount: 0,
    addedAt: now,
    updatedAt: now,
    ...overrides,
  };
}
