import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLibrary } from '../state/LibraryProvider';
import { usePlayer } from '../state/PlayerProvider';
import { useUI } from '../state/UIProvider';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Global keyboard shortcuts.
 * Space play/pause · ←/→ seek · ⇧←/⇧→ previous/next · ↑/↓ volume
 * M mute · S shuffle · R repeat · L like · Q queue · / or ⌘K search
 * G then H/S/A/P/L for navigation · ? shortcut help
 */
export function useKeyboardShortcuts(mainRef: React.RefObject<HTMLElement | null>) {
  const player = usePlayer();
  const { toggleFavorite } = useLibrary();
  const ui = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const playerRef = useRef(player);
  playerRef.current = player;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const gPressedAtRef = useRef(0);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const current = playerRef.current;
      const meta = event.metaKey || event.ctrlKey;

      if (meta && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        ui.openSearch();
        return;
      }

      if (isTypingTarget(event.target)) return;
      const dialogOpen = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      if (dialogOpen || event.altKey) return;

      if (event.key === 'Escape') {
        ui.closeNowPlaying();
        ui.setSidePanel(null);
        return;
      }

      // A "g" prefix command is in flight (e.g. g then s): the navigation
      // listener below handles this key, so don't also run its single-key action.
      if (Date.now() - gPressedAtRef.current < 1200) return;

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (event.shiftKey) current.next();
        else current.seek(current.currentTime + 5);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (event.shiftKey) current.previous();
        else current.seek(Math.max(0, current.currentTime - 5));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        current.setVolume(current.volume + 0.05);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        current.setVolume(current.volume - 0.05);
        return;
      }
      if (event.code === 'Space') {
        if (current.currentTrack) {
          event.preventDefault();
          current.toggle();
        }
        return;
      }
      if (meta) return;

      switch (event.key.toLowerCase()) {
        case '/':
          event.preventDefault();
          ui.openSearch();
          break;
        case 'm':
          current.toggleMute();
          break;
        case 's':
          current.toggleShuffle();
          break;
        case 'r':
          current.cycleRepeat();
          break;
        case 'q':
          ui.toggleSidePanel('queue');
          break;
        case 'l':
          if (current.currentTrack) void toggleFavorite(current.currentTrack.id);
          break;
        case '?':
          setShortcutsOpen((open) => !open);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [ui, toggleFavorite]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key.toLowerCase() === 'g') {
        gPressedAtRef.current = Date.now();
        return;
      }
      // "g" is a prefix: only act when it was pressed in the last second.
      if (!gPressedAtRef.current || Date.now() - gPressedAtRef.current > 1200) return;
      gPressedAtRef.current = 0;
      const map: Record<string, string> = {
        h: '/',
        s: '/songs',
        a: '/albums',
        p: '/playlists',
        l: '/liked',
        r: '/recent',
      };
      const target = map[event.key.toLowerCase()];
      if (target) {
        event.preventDefault();
        navigate(target);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navigate]);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname, mainRef]);

  return { shortcutsOpen, setShortcutsOpen };
}
