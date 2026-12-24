import { describe, expect, it } from 'vitest';
import { humanizeSupabaseError } from '../src/lib/cloud/errors';

describe('humanizeSupabaseError', () => {
  it('maps network failures to a reconnect hint', () => {
    expect(humanizeSupabaseError(new TypeError('Failed to fetch'))).toMatch(/couldn’t reach/i);
    expect(humanizeSupabaseError(new Error('NetworkError when attempting to fetch resource'))).toMatch(/couldn’t reach/i);
    expect(humanizeSupabaseError(new Error('request timed out'))).toMatch(/couldn’t reach/i);
  });

  it('detects a paused/unavailable project', () => {
    expect(humanizeSupabaseError({ status: 503, message: 'Service Unavailable (503)' })).toMatch(/paused/i);
    expect(humanizeSupabaseError(new Error('This project is paused'))).toMatch(/paused/i);
  });

  it('detects exhausted quota', () => {
    expect(humanizeSupabaseError({ status: 402, message: 'payment required' })).toMatch(/quota/i);
    expect(humanizeSupabaseError(new Error('Quota exceeded for the storage bucket'))).toMatch(/quota/i);
  });

  it('detects oversize payloads', () => {
    expect(humanizeSupabaseError({ status: 413, message: 'Payload too large' })).toMatch(/too large.*50 MB/i);
  });

  it('detects RLS / permission denials', () => {
    const rls = { status: 403, message: 'new row violates row-level security policy for table "cloud_tracks"' };
    expect(humanizeSupabaseError(rls)).toMatch(/denied/i);
    expect(humanizeSupabaseError({ status: 401, message: 'unauthorized' })).toMatch(/denied/i);
    expect(humanizeSupabaseError(new Error('permission denied for table cloud_tracks'))).toMatch(/denied/i);
  });

  it('detects missing objects', () => {
    expect(humanizeSupabaseError({ status: 404, message: 'Object not found' })).toMatch(/no longer exists/i);
  });

  it('genericises other 5xx failures', () => {
    expect(humanizeSupabaseError({ status: 500, message: 'boom' })).toMatch(/hit an error/i);
  });

  it('passes through unrecognised messages and honours the fallback', () => {
    expect(humanizeSupabaseError(new Error('something odd happened'))).toBe('something odd happened');
    expect(humanizeSupabaseError(null, { fallback: 'Custom fallback.' })).toBe('Custom fallback.');
    expect(humanizeSupabaseError(undefined)).toMatch(/failed/i);
  });

  it('reports cancellations', () => {
    expect(humanizeSupabaseError(new DOMException('aborted', 'AbortError'))).toMatch(/cancelled/i);
  });
});
