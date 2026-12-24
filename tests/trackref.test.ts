import { describe, expect, it } from 'vitest';
import { matchesSourceFilter, mergeUnifiedTracks } from '../src/lib/library';
import { normalizeQueueIds } from '../src/lib/playerPrefs';
import {
  cloudUuidOf,
  isCloudTrackRef,
  isLocalTrackRef,
  normalizeTrackRef,
  parseTrackRef,
  sourceOf,
  toCloudTrackRef,
  toLocalTrackRef,
} from '../src/lib/trackRef';
import { makeTrack } from './helpers';

const UUID = '22222222-2222-4222-8222-222222222222';

describe('TrackRef scheme', () => {
  it('builds local and cloud refs idempotently', () => {
    expect(toLocalTrackRef('trk_abc')).toBe('local:trk_abc');
    expect(toLocalTrackRef('local:trk_abc')).toBe('local:trk_abc');
    expect(toCloudTrackRef(UUID)).toBe(`cloud:${UUID}`);
    expect(toCloudTrackRef(`cloud:${UUID}`)).toBe(`cloud:${UUID}`);
  });

  it('parses every historical id form', () => {
    expect(parseTrackRef(`cloud:${UUID}`)).toEqual({ source: 'cloud', id: UUID });
    expect(parseTrackRef('local:trk_abc')).toEqual({ source: 'local', id: 'trk_abc' });
    // Pre-Phase-4 plain Dexie ids are local.
    expect(parseTrackRef('trk_abc')).toEqual({ source: 'local', id: 'trk_abc' });
    expect(parseTrackRef('track-1')).toEqual({ source: 'local', id: 'track-1' });
  });

  it('normalises legacy ids onto canonical refs', () => {
    expect(normalizeTrackRef('trk_abc')).toBe('local:trk_abc');
    expect(normalizeTrackRef('local:trk_abc')).toBe('local:trk_abc');
    expect(normalizeTrackRef(`cloud:${UUID}`)).toBe(`cloud:${UUID}`);
  });

  it('classifies refs and extracts cloud uuids', () => {
    expect(isCloudTrackRef(`cloud:${UUID}`)).toBe(true);
    expect(isCloudTrackRef('local:trk_abc')).toBe(false);
    expect(isLocalTrackRef('local:trk_abc')).toBe(true);
    expect(cloudUuidOf(`cloud:${UUID}`)).toBe(UUID);
    expect(cloudUuidOf('local:trk_abc')).toBeNull();
    expect(cloudUuidOf(UUID)).toBeNull();
  });

  it('derives source from the explicit field or the id prefix', () => {
    expect(sourceOf(makeTrack({ id: 'local:t1' }))).toBe('local');
    expect(sourceOf(makeTrack({ id: `cloud:${UUID}` }))).toBe('cloud');
    expect(sourceOf(makeTrack({ id: 'track-9' }))).toBe('local');
    expect(sourceOf(makeTrack({ id: 'track-9', source: 'cloud' }))).toBe('cloud');
  });

  it('migrates persisted player-queue ids onto refs', () => {
    expect(normalizeQueueIds(['trk_a', 'local:trk_b', `cloud:${UUID}`, 'track-3'])).toEqual([
      'local:trk_a',
      'local:trk_b',
      `cloud:${UUID}`,
      'local:track-3',
    ]);
    expect(normalizeQueueIds([42, null, 'trk_a'])).toEqual(['local:trk_a']);
  });
});

describe('mergeUnifiedTracks', () => {
  const localAurora = makeTrack({
    id: 'local:trk_aurora',
    title: 'Aurora',
    fingerprint: 'fp-aurora',
    addedAt: 100,
    favorite: true,
  });
  const localOther = makeTrack({ id: 'local:trk_other', title: 'Harbour', fingerprint: 'fp-harbour', addedAt: 300 });
  const cloudAurora = makeTrack({
    id: `cloud:${UUID}`,
    title: 'Aurora',
    fingerprint: 'fp-aurora',
    addedAt: 200,
    source: 'cloud',
  });
  const cloudOnly = makeTrack({
    id: 'cloud:33333333-3333-4333-8333-333333333333',
    title: 'Paper Planes',
    fingerprint: 'fp-paper',
    addedAt: 400,
    source: 'cloud',
  });

  it('collapses a fingerprint match into one offline-available entry', () => {
    const merged = mergeUnifiedTracks([localAurora, localOther], [cloudAurora, cloudOnly]);
    expect(merged).toHaveLength(3);

    const deduped = merged.find((track) => track.id === 'local:trk_aurora');
    expect(deduped).toBeTruthy();
    expect(deduped?.source).toBe('local');
    expect(deduped?.cloudRef).toBe(`cloud:${UUID}`);
    expect(deduped?.availableOffline).toBe(true);
    // Local metadata/likes win for the merged entry.
    expect(deduped?.favorite).toBe(true);
    // The cloud duplicate does not appear as its own row.
    expect(merged.some((track) => track.id === `cloud:${UUID}`)).toBe(false);
  });

  it('annotates sources and applies device-local cloud likes', () => {
    const merged = mergeUnifiedTracks([localOther], [cloudOnly], new Set([cloudOnly.id]));
    expect(merged.find((track) => track.id === 'local:trk_other')?.source).toBe('local');
    const cloud = merged.find((track) => track.id === cloudOnly.id);
    expect(cloud?.source).toBe('cloud');
    expect(cloud?.favorite).toBe(true);
  });

  it('never dedupes empty fingerprints', () => {
    const local = makeTrack({ id: 'local:t1', fingerprint: '', title: 'One' });
    const cloud = makeTrack({ id: `cloud:${UUID}`, fingerprint: '', title: 'One', source: 'cloud' });
    expect(mergeUnifiedTracks([local], [cloud])).toHaveLength(2);
  });

  it('sorts most-recently-added first', () => {
    const merged = mergeUnifiedTracks([localAurora, localOther], [cloudOnly]);
    expect(merged.map((track) => track.title)).toEqual(['Paper Planes', 'Harbour', 'Aurora']);
  });

  it('marks downloaded cloud songs offlineReady from the device cache set', () => {
    const merged = mergeUnifiedTracks(
      [localOther],
      [cloudOnly, cloudAurora],
      new Set(),
      new Set([cloudOnly.id]),
    );
    const downloaded = merged.find((track) => track.id === cloudOnly.id);
    expect(downloaded?.offlineReady).toBe(true);
    // Not-downloaded cloud songs and local tracks stay unmarked.
    expect(merged.find((track) => track.id === `cloud:${UUID}`)?.offlineReady).toBeFalsy();
    expect(merged.find((track) => track.id === 'local:trk_other')?.offlineReady).toBeFalsy();
  });

  it('keeps an existing offlineReady flag when no cache set is passed', () => {
    const preMarked = makeTrack({ ...cloudOnly, offlineReady: true });
    const merged = mergeUnifiedTracks([], [preMarked]);
    expect(merged[0]?.offlineReady).toBe(true);
  });

  it('counts deduped entries in both source filters', () => {
    const merged = mergeUnifiedTracks([localAurora], [cloudAurora, cloudOnly]);
    const deduped = merged.find((track) => track.availableOffline) as (typeof merged)[number];
    expect(matchesSourceFilter(deduped, 'all')).toBe(true);
    expect(matchesSourceFilter(deduped, 'cloud')).toBe(true);
    expect(matchesSourceFilter(deduped, 'device')).toBe(true);

    const cloud = merged.find((track) => track.id === cloudOnly.id) as (typeof merged)[number];
    expect(matchesSourceFilter(cloud, 'cloud')).toBe(true);
    expect(matchesSourceFilter(cloud, 'device')).toBe(false);

    const local = mergeUnifiedTracks([localOther], [])[0];
    expect(matchesSourceFilter(local, 'device')).toBe(true);
    expect(matchesSourceFilter(local, 'cloud')).toBe(false);
  });
});
