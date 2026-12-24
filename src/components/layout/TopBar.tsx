import { Keyboard, Menu, Moon, Search, Sun, Upload, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSettings } from '../../state/SettingsProvider';
import { useUI } from '../../state/UIProvider';
import { AccountControl } from '../cloud/AccountControl';
import { ErrorBoundary } from '../ui/ErrorBoundary';

function useOnlineStatus() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

export function TopBar({ onOpenNav, onShowShortcuts }: { onOpenNav: () => void; onShowShortcuts: () => void }) {
  const { openSearch, openUpload } = useUI();
  const { resolvedTheme, toggleTheme } = useSettings();
  const online = useOnlineStatus();

  return (
    <header className="relative z-20 flex h-[calc(4rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-line bg-[color-mix(in_srgb,var(--bg)_80%,transparent)] px-3 pt-[env(safe-area-inset-top)] backdrop-blur-2xl sm:px-5">
      <button type="button" className="icon-btn md:hidden" onClick={onOpenNav} aria-label="Open navigation">
        <Menu size={20} />
      </button>

      <button
        type="button"
        onClick={openSearch}
        className="group flex h-10 min-w-0 max-w-md flex-1 items-center gap-2.5 rounded-full border border-line bg-surface px-3.5 text-sm text-faint transition-all hover:border-line-strong hover:bg-surface-strong hover:text-dim"
        aria-label="Search library"
      >
        <Search size={16} className="shrink-0" aria-hidden="true" />
        <span className="truncate">Search songs, albums, artists</span>
        <kbd className="ml-auto hidden shrink-0 items-center gap-0.5 rounded-md border border-line bg-bg-elev/60 px-1.5 py-0.5 font-sans text-[10px] font-medium text-faint sm:inline-flex">
          <span className="text-[11px]">⌘</span>K
        </kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
        {!online && (
          <span className="hidden items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 sm:inline-flex">
            <WifiOff size={12} aria-hidden="true" /> Offline
          </span>
        )}
        <button type="button" className="icon-btn hidden sm:inline-flex" onClick={onShowShortcuts} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
          <Keyboard size={18} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void toggleTheme()}
          aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button type="button" className="btn btn-primary h-9 px-3 text-[13px] sm:px-4" onClick={() => openUpload()}>
          <Upload size={16} aria-hidden="true" />
          <span className="hidden sm:inline">Import music</span>
          <span className="sm:hidden">Import</span>
        </button>
        <ErrorBoundary fallback={null}>
          <AccountControl />
        </ErrorBoundary>
      </div>
    </header>
  );
}
