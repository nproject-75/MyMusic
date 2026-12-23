import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog, type ConfirmOptions } from '../components/ui/ConfirmDialog';
import { ToastViewport, type ToastItem, type ToastVariant } from '../components/ui/Toasts';
import { uid } from '../lib/utils';

export type SidePanel = 'queue' | 'lyrics' | null;
export type NowPlayingTab = 'queue' | 'lyrics';

export interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
  action?: { label: string; onClick: () => void };
}

interface UIContextValue {
  toasts: ToastItem[];
  toast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;

  confirm: (options: ConfirmOptions) => Promise<boolean>;

  uploadOpen: boolean;
  uploadSeedFiles: File[] | null;
  openUpload: (files?: File[] | FileList | null) => void;
  closeUpload: () => void;

  searchOpen: boolean;
  openSearch: () => void;
  closeSearch: () => void;

  nowPlayingOpen: boolean;
  nowPlayingTab: NowPlayingTab;
  setNowPlayingTab: (tab: NowPlayingTab) => void;
  openNowPlaying: (tab?: NowPlayingTab) => void;
  closeNowPlaying: () => void;

  sidePanel: SidePanel;
  setSidePanel: (panel: SidePanel) => void;
  toggleSidePanel: (panel: Exclude<SidePanel, null>) => void;

  editTrackId: string | null;
  openTrackEditor: (id: string) => void;
  closeTrackEditor: () => void;

  addToPlaylistTrackIds: string[] | null;
  openAddToPlaylist: (trackIds: string[]) => void;
  closeAddToPlaylist: () => void;

  newPlaylistRequest: { trackIds: string[] } | null;
  openNewPlaylist: (trackIds?: string[]) => void;
  closeNewPlaylist: () => void;
}

const UIContext = createContext<UIContextValue | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = uid('toast');
      const item: ToastItem = {
        id,
        title: options.title,
        description: options.description,
        variant: options.variant ?? 'default',
        action: options.action,
      };
      setToasts((current) => [...current.slice(-3), item]);
      const duration = options.duration ?? (options.variant === 'error' ? 8000 : options.action ? 9000 : 4500);
      const timer = window.setTimeout(() => dismissToast(id), duration);
      timers.current.set(id, timer);
      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((timer) => window.clearTimeout(timer));
      map.clear();
    };
  }, []);

  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions | null;
    resolve: ((value: boolean) => void) | null;
  }>({ options: null, resolve: null });

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ options, resolve });
    });
  }, []);

  const resolveConfirm = useCallback(
    (value: boolean) => {
      setConfirmState((state) => {
        state.resolve?.(value);
        return { options: null, resolve: null };
      });
    },
    [],
  );

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadSeedFiles, setUploadSeedFiles] = useState<File[] | null>(null);
  const openUpload = useCallback((files?: File[] | FileList | null) => {
    if (files && files.length > 0) setUploadSeedFiles(Array.from(files));
    else setUploadSeedFiles(null);
    setUploadOpen(true);
  }, []);
  const closeUpload = useCallback(() => {
    setUploadOpen(false);
    setUploadSeedFiles(null);
  }, []);

  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [nowPlayingTab, setNowPlayingTab] = useState<NowPlayingTab>('queue');
  const openNowPlaying = useCallback((tab: NowPlayingTab = 'queue') => {
    setNowPlayingTab(tab);
    setNowPlayingOpen(true);
  }, []);
  const closeNowPlaying = useCallback(() => setNowPlayingOpen(false), []);

  const [sidePanel, setSidePanel] = useState<SidePanel>(null);
  const toggleSidePanel = useCallback((panel: Exclude<SidePanel, null>) => {
    setSidePanel((current) => (current === panel ? null : panel));
  }, []);

  const [editTrackId, setEditTrackId] = useState<string | null>(null);
  const openTrackEditor = useCallback((id: string) => setEditTrackId(id), []);
  const closeTrackEditor = useCallback(() => setEditTrackId(null), []);

  const [addToPlaylistTrackIds, setAddToPlaylistTrackIds] = useState<string[] | null>(null);
  const openAddToPlaylist = useCallback((trackIds: string[]) => setAddToPlaylistTrackIds(trackIds), []);
  const closeAddToPlaylist = useCallback(() => setAddToPlaylistTrackIds(null), []);

  const [newPlaylistRequest, setNewPlaylistRequest] = useState<{ trackIds: string[] } | null>(null);
  const openNewPlaylist = useCallback((trackIds: string[] = []) => setNewPlaylistRequest({ trackIds }), []);
  const closeNewPlaylist = useCallback(() => setNewPlaylistRequest(null), []);

  const value = useMemo<UIContextValue>(
    () => ({
      toasts,
      toast,
      dismissToast,
      confirm,
      uploadOpen,
      uploadSeedFiles,
      openUpload,
      closeUpload,
      searchOpen,
      openSearch,
      closeSearch,
      nowPlayingOpen,
      nowPlayingTab,
      setNowPlayingTab,
      openNowPlaying,
      closeNowPlaying,
      sidePanel,
      setSidePanel,
      toggleSidePanel,
      editTrackId,
      openTrackEditor,
      closeTrackEditor,
      addToPlaylistTrackIds,
      openAddToPlaylist,
      closeAddToPlaylist,
      newPlaylistRequest,
      openNewPlaylist,
      closeNewPlaylist,
    }),
    [
      toasts,
      toast,
      dismissToast,
      confirm,
      uploadOpen,
      uploadSeedFiles,
      openUpload,
      closeUpload,
      searchOpen,
      openSearch,
      closeSearch,
      nowPlayingOpen,
      nowPlayingTab,
      setNowPlayingTab,
      openNowPlaying,
      closeNowPlaying,
      sidePanel,
      toggleSidePanel,
      editTrackId,
      openTrackEditor,
      closeTrackEditor,
      addToPlaylistTrackIds,
      openAddToPlaylist,
      closeAddToPlaylist,
      newPlaylistRequest,
      openNewPlaylist,
      closeNewPlaylist,
    ],
  );

  return (
    <UIContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <ConfirmDialog
        open={confirmState.options !== null}
        {...(confirmState.options ?? { title: '' })}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />
    </UIContext.Provider>
  );
}

export function useUI(): UIContextValue {
  const context = useContext(UIContext);
  if (!context) throw new Error('useUI must be used inside UIProvider');
  return context;
}
