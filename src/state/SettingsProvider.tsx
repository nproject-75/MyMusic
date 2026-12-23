import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { db, DEFAULT_SETTINGS, ensureSettings, saveSettings } from '../lib/db';
import type { AppSettings, ThemeMode } from '../types';

interface SettingsContextValue {
  settings: AppSettings;
  ready: boolean;
  resolvedTheme: 'dark' | 'light';
  update: (patch: Partial<AppSettings>) => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

const THEME_CACHE_KEY = 'mymusic.theme.v1';

function systemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const row = useLiveQuery(() => db.settings.get('app'), []);
  const [systemPreference, setSystemPreference] = useState<'dark' | 'light'>(systemTheme);

  // Seed the settings row on first run so `ready` can become true.
  useEffect(() => {
    void ensureSettings().catch(() => undefined);
  }, []);

  const settings = useMemo<AppSettings>(
    () => ({ ...DEFAULT_SETTINGS, ...((row?.value as Partial<AppSettings> | undefined) ?? {}) }),
    [row],
  );

  // Mirror the resolved theme so a reload doesn't flash the wrong palette
  // while the settings row is still loading from IndexedDB.
  const [cachedTheme] = useState<'dark' | 'light' | null>(() => {
    if (typeof localStorage === 'undefined') return null;
    const value = localStorage.getItem(THEME_CACHE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  });
  const resolvedTheme: 'dark' | 'light' =
    row === undefined && cachedTheme ? cachedTheme : settings.theme === 'system' ? systemPreference : settings.theme;

  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const handler = () => setSystemPreference(query.matches ? 'light' : 'dark');
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    try {
      localStorage.setItem(THEME_CACHE_KEY, resolvedTheme);
    } catch {
      /* storage may be blocked; the theme still applies for this session */
    }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = resolvedTheme === 'light' ? '#f4f4f7' : '#07070a';
  }, [resolvedTheme]);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    await saveSettings(patch);
  }, []);

  const setTheme = useCallback(
    async (theme: ThemeMode) => {
      await saveSettings({ theme });
    },
    [],
  );

  const toggleTheme = useCallback(async () => {
    await saveSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
  }, [resolvedTheme]);

  const value = useMemo<SettingsContextValue>(
    () => ({ settings, ready: row !== undefined, resolvedTheme, update, setTheme, toggleTheme }),
    [settings, row, resolvedTheme, update, setTheme, toggleTheme],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used inside SettingsProvider');
  return context;
}
