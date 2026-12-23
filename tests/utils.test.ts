import { describe, expect, it } from 'vitest';
import {
  clamp,
  decodeKey,
  encodeKey,
  formatBytes,
  formatDurationLong,
  formatTime,
  gradientFor,
  initials,
  shuffle,
  truncate,
} from '../src/lib/utils';

describe('formatting helpers', () => {
  it('formats track times', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3725)).toBe('1:02:05');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(-4)).toBe('0:00');
  });

  it('formats long durations', () => {
    expect(formatDurationLong(0)).toBe('0 min');
    expect(formatDurationLong(4)).toBe('4 sec');
    expect(formatDurationLong(90)).toBe('2 min');
    expect(formatDurationLong(3600)).toBe('1 hr');
    expect(formatDurationLong(5400)).toBe('1 hr 30 min');
  });

  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
    // UI copy consistency: the FREE-plan server max (52428800 bytes) and a
    // 63 MiB file must render exactly as the upload-limit messages quote.
    expect(formatBytes(52428800)).toBe('50 MB');
    expect(formatBytes(63 * 1024 * 1024)).toBe('63 MB');
  });

  it('clamps and truncates', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(truncate('hello world', 8)).toBe('hello w…');
    expect(truncate('short', 10)).toBe('short');
  });

  it('derives initials', () => {
    expect(initials('Nova Sky')).toBe('NS');
    expect(initials('Adele')).toBe('AD');
    expect(initials('  ')).toBe('?');
  });
});

describe('key encoding', () => {
  it('round-trips unicode keys', () => {
    const key = 'Sigur Rós␟Ágætis byrjun';
    expect(decodeKey(encodeKey(key))).toBe(key);
  });

  it('produces url-safe output', () => {
    const encoded = encodeKey('a/b+c=d?e␟f');
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('shuffle', () => {
  it('is deterministic with an injected rng and keeps all items', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const first = shuffle(input, rng);
    expect(first).not.toBe(input);
    expect([...first].sort((a, b) => a - b)).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('gradientFor', () => {
  it('is stable for the same seed', () => {
    expect(gradientFor('Nova Sky')).toEqual(gradientFor('Nova Sky'));
    expect(gradientFor('A')).not.toEqual(gradientFor('B'));
  });
});
