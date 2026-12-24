import type { RepeatMode } from '../types';
import { normalizeTrackRef } from './trackRef';
import { clamp, safeJsonParse } from './utils';

export interface PlayerPrefs {
  queue: string[];
  index: number;
  position: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
}

const STORAGE_KEY = 'mymusic.player.v1';

/**
 * Map persisted queue ids onto the TrackRef scheme. Prefs saved before
 * Phase 4 hold plain Dexie ids; `cloud:` refs pass through. The next
 * save writes canonical refs back.
 */
export function normalizeQueueIds(ids: unknown[]): string[] {
  return ids
    .filter((id): id is string => typeof id === 'string')
    .map((id) => normalizeTrackRef(id))
    .slice(0, 500);
}

export function loadPlayerPrefs(): PlayerPrefs | null {
  if (typeof localStorage === 'undefined') return null;
  const parsed = safeJsonParse<Partial<PlayerPrefs>>(localStorage.getItem(STORAGE_KEY));
  if (!parsed) return null;
  const repeat: RepeatMode = parsed.repeat === 'all' || parsed.repeat === 'one' ? parsed.repeat : 'off';
  return {
    queue: Array.isArray(parsed.queue) ? normalizeQueueIds(parsed.queue) : [],
    index: typeof parsed.index === 'number' ? parsed.index : 0,
    position: typeof parsed.position === 'number' && Number.isFinite(parsed.position) ? Math.max(0, parsed.position) : 0,
    volume: typeof parsed.volume === 'number' ? clamp(parsed.volume, 0, 1) : 0.85,
    muted: Boolean(parsed.muted),
    shuffle: Boolean(parsed.shuffle),
    repeat,
  };
}

export function savePlayerPrefs(prefs: PlayerPrefs): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* Storage may be full or blocked — playback still works. */
  }
}
