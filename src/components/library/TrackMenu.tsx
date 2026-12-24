import {
  Download,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  Pencil,
  Play,
  Trash2,
  User,
  Disc3,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { albumPath, artistPath } from '../../lib/routes';
import { removeTrackOffline, startOfflineDownload } from '../../lib/offlineCache';
import { isCloudTrackRef, sourceOf } from '../../lib/trackRef';
import { cn } from '../../lib/utils';
import { useCloudOptional } from '../../state/CloudProvider';
import { useLibrary } from '../../state/LibraryProvider';
import { useSettings } from '../../state/SettingsProvider';
import { usePlayer } from '../../state/PlayerProvider';
import { useUI } from '../../state/UIProvider';
import type { QueueOrigin, Track } from '../../types';

interface TrackMenuProps {
  track: Track;
  onRemoveFromPlaylist?: () => void;
  removeLabel?: string;
}

export function TrackMenu({ track, onRemoveFromPlaylist, removeLabel = 'Remove from playlist' }: TrackMenuProps) {
  const [coords, setCoords] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const player = usePlayer();
  const library = useLibrary();
  const cloud = useCloudOptional();
  const { settings } = useSettings();
  const ui = useUI();
  const navigate = useNavigate();
  const liked = library.isFavorite(track.id);
  // Cloud-only songs have no local row to edit or delete from this device;
  // only the owner ever sees a delete action for them.
  const isCloudOnly = isCloudTrackRef(track.id);
  const canDeleteCloud = isCloudOnly && Boolean(cloud?.isOwner);
  // Phase 7: public-catalogue songs (those with a stable storage key) can
  // be downloaded into the device audio cache.
  const canDownloadOffline = sourceOf(track) === 'cloud' && !track.availableOffline && Boolean(track.storagePath);
  const downloadOffline = async () => {
    const base = cloud?.client?.storageBaseUrl;
    if (!base) {
      ui.toast({ variant: 'error', title: 'Cloud is not configured', description: 'Offline downloads need a cloud connection.' });
      return;
    }
    ui.toast({ title: 'Downloading for offline', description: `“${track.title}” will be available offline when it finishes.` });
    try {
      await startOfflineDownload(track, { storageBaseUrl: base, capMb: settings.offlineAudioCapMb });
    } catch {
      /* the downloads panel shows the error state */
    }
  };
  const removeOffline = async () => {
    await removeTrackOffline(track.id);
    ui.toast({ variant: 'success', title: 'Offline copy removed', description: `“${track.title}” was deleted from this device’s download cache.` });
  };
  const isCurrent = player.currentTrackId === track.id;

  const close = () => setCoords(null);

  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estimatedHeight = 430;
    const top = Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - estimatedHeight - 12));
    setCoords({ top, right: Math.max(12, window.innerWidth - rect.right) });
  };

  useEffect(() => {
    if (!coords) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const menuItems = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        buttonRef.current?.focus();
        return;
      }
      const list = menuItems();
      if (list.length === 0) return;
      const index = list.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        list[index === -1 ? 0 : (index + 1) % list.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        list[index <= 0 ? list.length - 1 : index - 1]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        list[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        list[list.length - 1]?.focus();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown as EventListener);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    // Keyboard users land on the first action; arrows move through the
    // menu (window keydown handler above), Escape returns to the button.
    const focusFrame = requestAnimationFrame(() => menuItems()[0]?.focus());
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown as EventListener);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [coords]);

  const run = (action: () => void) => () => {
    action();
    close();
  };

  const origin: QueueOrigin = { label: 'Your library', href: '/songs' };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="icon-btn h-8 w-8 text-faint opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[open=true]:opacity-100"
        data-open={coords !== null}
        onClick={(event) => {
          event.stopPropagation();
          if (coords) close();
          else open();
        }}
        aria-label={`More options for ${track.title}`}
        aria-haspopup="menu"
        aria-expanded={coords !== null}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>

      {coords &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${track.title}`}
            className="fixed z-[90] w-[248px] animate-scale-in rounded-2xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_96%,transparent)] p-1.5 shadow-glass backdrop-blur-2xl"
            style={{ top: coords.top, right: coords.right }}
          >
            <MenuItem icon={<Play size={14} />} onSelect={run(() => player.playTrack(track, [track], origin))}>
              {isCurrent ? 'Restart' : 'Play now'}
            </MenuItem>
            <MenuItem icon={<ListStart size={14} />} onSelect={run(() => player.playNext(track.id))}>
              Play next
            </MenuItem>
            <MenuItem icon={<ListEnd size={14} />} onSelect={run(() => player.addToQueue(track.id))}>
              Add to queue
            </MenuItem>
            {track.offlineReady && sourceOf(track) === 'cloud' ? (
              <MenuItem icon={<X size={14} />} onSelect={run(() => void removeOffline())}>
                Remove offline copy
              </MenuItem>
            ) : canDownloadOffline ? (
              <MenuItem icon={<Download size={14} />} onSelect={run(() => void downloadOffline())}>
                Make available offline
              </MenuItem>
            ) : null}
            <Divider />
            <MenuItem icon={<Heart size={14} fill={liked ? 'currentColor' : 'none'} />} onSelect={run(() => void library.toggleFavorite(track.id))}>
              {liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
            </MenuItem>
            <MenuItem icon={<ListPlus size={14} />} onSelect={run(() => ui.openAddToPlaylist([track.id]))}>
              Add to playlist…
            </MenuItem>
            {!isCloudOnly && (
              <MenuItem icon={<Pencil size={14} />} onSelect={run(() => ui.openTrackEditor(track.id))}>
                Edit details{track.lyrics ? ' & lyrics' : ''}
              </MenuItem>
            )}
            <Divider />
            <MenuItem icon={<Disc3 size={14} />} onSelect={run(() => navigate(albumPath(track)))}>
              Go to album
            </MenuItem>
            <MenuItem icon={<User size={14} />} onSelect={run(() => navigate(artistPath(track.artist)))}>
              Go to artist
            </MenuItem>
            {onRemoveFromPlaylist && (
              <>
                <Divider />
                <MenuItem icon={<X size={14} />} onSelect={run(onRemoveFromPlaylist)}>
                  {removeLabel}
                </MenuItem>
              </>
            )}
            {(!isCloudOnly || canDeleteCloud) && (
              <>
                <Divider />
                <MenuItem icon={<Trash2 size={14} />} tone="danger" onSelect={run(() => void library.requestDeleteTrack(track.id))}>
                  {isCloudOnly ? 'Delete from cloud' : 'Delete song'}
                </MenuItem>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

function MenuItem({
  icon,
  children,
  onSelect,
  tone = 'default',
}: {
  icon: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  tone?: 'default' | 'danger';
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
        tone === 'danger'
          ? 'text-red-400 hover:bg-red-500/10 focus-visible:bg-red-500/10'
          : 'text-dim hover:bg-surface hover:text-ink focus-visible:bg-surface focus-visible:text-ink',
      )}
    >
      <span className="shrink-0 opacity-80">{icon}</span>
      <span className="truncate">{children}</span>
    </button>
  );
}

function Divider() {
  return <div className="divider mx-1 my-1" />;
}
