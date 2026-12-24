import { describe, expect, it } from 'vitest';
import { MAX_PUBLIC_FILE_BYTES, validateUploadFile } from '../src/lib/cloud/publicUploadService';

function file(name: string, type: string, size = 1024): File {
  const created = new File(['x'], name, { type });
  Object.defineProperty(created, 'size', { value: size });
  return created;
}

describe('validateUploadFile', () => {
  it('accepts ordinary audio for both destinations', () => {
    expect(validateUploadFile(file('song.mp3', 'audio/mpeg'), 'local')).toBeNull();
    expect(validateUploadFile(file('song.flac', 'audio/flac'), 'cloud')).toBeNull();
    expect(validateUploadFile(file('song.m4a', 'audio/mp4'), 'cloud')).toBeNull();
  });

  it('accepts by extension when the browser reports no MIME type', () => {
    expect(validateUploadFile(file('song.wav', ''), 'local')).toBeNull();
  });

  it('rejects non-audio files for both destinations', () => {
    expect(validateUploadFile(file('notes.txt', 'text/plain'), 'local')).toMatch(/not a supported audio file/i);
    expect(validateUploadFile(file('photo.png', 'image/png'), 'cloud')).toMatch(/not a supported audio file/i);
    expect(validateUploadFile(file('archive.zip', 'application/zip'), 'local')).toMatch(/not a supported audio file/i);
  });

  it('rejects empty files', () => {
    expect(validateUploadFile(file('song.mp3', 'audio/mpeg', 0), 'local')).toMatch(/empty/i);
  });

  it('enforces the 50 MiB cap for cloud but not for local imports', () => {
    const huge = file('huge.mp3', 'audio/mpeg', MAX_PUBLIC_FILE_BYTES + 1);
    expect(validateUploadFile(huge, 'cloud')).toMatch(/50 MB.*limit/i);
    expect(validateUploadFile(huge, 'local')).toBeNull();
    const atCap = file('cap.mp3', 'audio/mpeg', MAX_PUBLIC_FILE_BYTES);
    expect(validateUploadFile(atCap, 'cloud')).toBeNull();
  });
});
