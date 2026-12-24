import type { Track, TrackSource } from '../types';

/**
 * Canonical track reference scheme (Phase 4 unified library).
 *
 * Every track in the unified library is addressed by a TrackRef:
 * - `local:<dexieId>` — a track stored in this browser's IndexedDB.
 * - `cloud:<uuid>`   — a track in the owner's public Supabase catalogue.
 *
 * Dexie v2 migrated all stored ids (tracks, files, playlist membership,
 * play history) to `local:` refs, and the persisted player queue is
 * normalised on load, so refs are the ids everywhere in the app now.
 * Legacy plain ids (pre-migration backups, test fixtures) are treated as
 * local refs by `normalizeTrackRef`/`parseTrackRef`.
 */

export const LOCAL_ID_PREFIX = 'local:';
export const CLOUD_ID_PREFIX = 'cloud:';

export type TrackRef = string;

export interface ParsedTrackRef {
  source: TrackSource;
  /** Raw underlying id: Dexie key for local refs, Supabase uuid for cloud refs. */
  id: string;
}

export function isCloudTrackRef(ref: string): boolean {
  return ref.startsWith(CLOUD_ID_PREFIX);
}

export function isLocalTrackRef(ref: string): boolean {
  return ref.startsWith(LOCAL_ID_PREFIX);
}

/** `local:<dexieId>` — idempotent; a cloud ref passes through unchanged. */
export function toLocalTrackRef(id: string): TrackRef {
  if (id.startsWith(LOCAL_ID_PREFIX) || id.startsWith(CLOUD_ID_PREFIX)) return id;
  return `${LOCAL_ID_PREFIX}${id}`;
}

/** `cloud:<uuid>` — idempotent. */
export function toCloudTrackRef(uuidOrRef: string): TrackRef {
  return uuidOrRef.startsWith(CLOUD_ID_PREFIX) ? uuidOrRef : `${CLOUD_ID_PREFIX}${uuidOrRef}`;
}

/** Legacy plain ids (no prefix) are local Dexie ids from before Phase 4. */
export function parseTrackRef(ref: string): ParsedTrackRef {
  if (ref.startsWith(CLOUD_ID_PREFIX)) {
    return { source: 'cloud', id: ref.slice(CLOUD_ID_PREFIX.length) };
  }
  if (ref.startsWith(LOCAL_ID_PREFIX)) {
    return { source: 'local', id: ref.slice(LOCAL_ID_PREFIX.length) };
  }
  return { source: 'local', id: ref };
}

/** Map any historical id form onto the canonical ref scheme. */
export function normalizeTrackRef(ref: string): TrackRef {
  if (ref.startsWith(CLOUD_ID_PREFIX)) return ref;
  if (ref.startsWith(LOCAL_ID_PREFIX)) return ref;
  return `${LOCAL_ID_PREFIX}${ref}`;
}

/** Cloud uuid for a cloud ref (or raw uuid input), else null. */
export function cloudUuidOf(ref: string): string | null {
  return ref.startsWith(CLOUD_ID_PREFIX) ? ref.slice(CLOUD_ID_PREFIX.length) : null;
}

/**
 * Where a track lives. An explicit `source` (set by the library merge and
 * the cloud adapter) wins; otherwise fall back to the id prefix so raw
 * Dexie rows and legacy fixtures still classify correctly.
 */
export function sourceOf(track: Pick<Track, 'id' | 'source'>): TrackSource {
  if (track.source) return track.source;
  return isCloudTrackRef(track.id) ? 'cloud' : 'local';
}

/** True when the track exists in the cloud catalogue (incl. deduped entries). */
export function hasCloudCopy(track: Pick<Track, 'id' | 'source' | 'cloudRef'>): boolean {
  return sourceOf(track) === 'cloud' || Boolean(track.cloudRef);
}

/** True when a local blob backs this track (offline playback available). */
export function hasLocalCopy(track: Pick<Track, 'id' | 'source' | 'availableOffline'>): boolean {
  return sourceOf(track) === 'local';
}
