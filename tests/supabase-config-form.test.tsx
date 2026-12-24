// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseConfigForm } from '../src/components/cloud/SupabaseConfigForm';
import { saveLocalConfig } from '../src/lib/runtimeConfig';
import { UIProvider } from '../src/state/UIProvider';

const BUILD_URL = 'https://qbvsmxdttrtxlbtylpdw.supabase.co';
const BUILD_KEY = 'sb_publishable_TestKey1234567890';

function renderForm() {
  return render(
    <UIProvider>
      <SupabaseConfigForm />
    </UIProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe('SupabaseConfigForm prefill', () => {
  it('prefills URL + key from the baked-in build config (no placeholder-only fields)', () => {
    vi.stubEnv('VITE_SUPABASE_URL', BUILD_URL);
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', BUILD_KEY);
    renderForm();
    const urlInput = screen.getByLabelText(/Supabase project URL/) as HTMLInputElement;
    const keyInput = screen.getByLabelText(/Anon key/) as HTMLInputElement;
    expect(urlInput.value).toBe(BUILD_URL);
    expect(keyInput.value).toBe(BUILD_KEY);
    expect(screen.getByText(/baked in/)).toBeTruthy();
  });

  it('device-saved config wins over the baked-in build config', () => {
    vi.stubEnv('VITE_SUPABASE_URL', BUILD_URL);
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', BUILD_KEY);
    saveLocalConfig('https://local.example.co', 'sb_publishable_LocalKey123456');
    renderForm();
    const urlInput = screen.getByLabelText(/Supabase project URL/) as HTMLInputElement;
    const keyInput = screen.getByLabelText(/Anon key/) as HTMLInputElement;
    expect(urlInput.value).toBe('https://local.example.co');
    expect(keyInput.value).toBe('sb_publishable_LocalKey123456');
  });

  it('shows generic placeholders only when nothing is configured anywhere', () => {
    renderForm();
    const urlInput = screen.getByLabelText(/Supabase project URL/) as HTMLInputElement;
    expect(urlInput.value).toBe('');
    expect(urlInput.placeholder).toContain('<project-ref>');
    expect(urlInput.placeholder).not.toContain('<staging-ref>');
  });
});
