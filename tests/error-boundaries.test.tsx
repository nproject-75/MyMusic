// @vitest-environment jsdom
/**
 * Section-level ErrorBoundary resilience (final hybrid release pass):
 * a crashing auth/sync section must never white-screen the app shell.
 * TopBar wraps the account control in a silent boundary; Settings wraps
 * the owner-login and account sections in compact boundaries. These
 * tests prove the TopBar survives a throwing AccountControl and that
 * the boundary modes render as intended.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/components/cloud/AccountControl', () => ({
  AccountControl: () => {
    throw new Error('account control exploded');
  },
}));

import { TopBar } from '../src/components/layout/TopBar';
import { ErrorBoundary } from '../src/components/ui/ErrorBoundary';
import { SettingsProvider } from '../src/state/SettingsProvider';
import { UIProvider } from '../src/state/UIProvider';

function Thrower() {
  throw new Error('section exploded');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('ErrorBoundary section containment', () => {
  it('TopBar keeps working (search + import) when the account control throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <MemoryRouter>
        <SettingsProvider>
          <UIProvider>
            <TopBar onOpenNav={() => undefined} onShowShortcuts={() => undefined} />
          </UIProvider>
        </SettingsProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /search library/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /import/i })).toBeTruthy();
    // The silent fallback rendered nothing for the account slot.
    expect(screen.queryByRole('button', { name: /account menu/i })).toBeNull();
  });

  it('fallback={null} renders nothing on error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = render(
      <ErrorBoundary fallback={null}>
        <Thrower />
      </ErrorBoundary>,
    );
    expect(container.textContent).toBe('');
  });

  it('compact fallback shows the section title and a retry affordance', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary compact title="Account & sync unavailable" description="Reload to retry.">
        <Thrower />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Account & sync unavailable')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
