/**
 * Content fingerprint for duplicate detection.
 *
 * Hashing the entire file would be slow for big libraries, so we hash the size
 * plus the first 256 KiB — enough to identify a re-imported or renamed copy
 * while staying fast. Falls back to a lightweight byte hash when SubtleCrypto
 * is unavailable (e.g. non-secure contexts).
 */
const SAMPLE_BYTES = 256 * 1024;

export async function fingerprintFile(file: Blob): Promise<string> {
  const sample = new Uint8Array(await file.slice(0, SAMPLE_BYTES).arrayBuffer());
  const sizePrefix = new TextEncoder().encode(`mymusic:${file.size}:`);
  const buffer = new Uint8Array(sizePrefix.length + sample.length);
  buffer.set(sizePrefix, 0);
  buffer.set(sample, sizePrefix.length);

  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const digest = await subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      /* fall through */
    }
  }
  return `fnv-${fnv1a(buffer).toString(36)}-${file.size.toString(36)}`;
}

function fnv1a(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
