import { describe, expect, it, vi } from 'vitest';
import { appShareUrl, buildShareMessage, copyTextToClipboard } from '../src/lib/share';

describe('share helpers (Phase 6)', () => {
  it('builds a message with the app URL and what friends will see', () => {
    const message = buildShareMessage('https://music.example.com/');
    expect(message).toContain('https://music.example.com/');
    expect(message).toMatch(/stream the cloud songs/i);
    expect(message).toMatch(/saved on your device only/i);
    expect(message).toMatch(/private/i);
  });

  it('returns an empty URL outside the browser', () => {
    expect(appShareUrl()).toBe('');
  });

  it('copies via the clipboard API and reports success', async () => {
    const writeText = vi.fn(async () => undefined);
    await expect(copyTextToClipboard('hello', { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('reports failure instead of throwing when clipboard is unavailable or denied', async () => {
    await expect(copyTextToClipboard('hello', undefined)).resolves.toBe(false);
    const denied = {
      writeText: async () => {
        throw new Error('denied');
      },
    };
    await expect(copyTextToClipboard('hello', denied)).resolves.toBe(false);
  });
});
