import { UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { useUI } from '../../state/UIProvider';
import AlbumDetailPage from '../../pages/AlbumDetailPage';
import AlbumsPage from '../../pages/AlbumsPage';
import ArtistDetailPage from '../../pages/ArtistDetailPage';
import ArtistsPage from '../../pages/ArtistsPage';
import HomePage from '../../pages/HomePage';
import LibraryPage from '../../pages/LibraryPage';
import LikedPage from '../../pages/LikedPage';
import NotFoundPage from '../../pages/NotFoundPage';
import PlaylistDetailPage from '../../pages/PlaylistDetailPage';
import PlaylistsPage from '../../pages/PlaylistsPage';
import RecentPage from '../../pages/RecentPage';
import SettingsPage from '../../pages/SettingsPage';
import LoginPage from '../../pages/LoginPage';
import SignupPage from '../../pages/SignupPage';
import ForgotPasswordPage from '../../pages/ForgotPasswordPage';
import UpdatePasswordPage from '../../pages/UpdatePasswordPage';
import FriendsPage from '../../pages/FriendsPage';
import FriendProfilePage from '../../pages/FriendProfilePage';
import MyUploadsPage from '../../pages/MyUploadsPage';
import SharedWithMePage from '../../pages/SharedWithMePage';
import UploadPage from '../../pages/UploadPage';
import ProfilePage from '../../pages/ProfilePage';
import { RequireAuth } from '../cloud/AuthGuards';
import SongsPage from '../../pages/SongsPage';
import { PlayerBar } from '../player/PlayerBar';
import { ShortcutsDialog } from '../ui/ShortcutsDialog';
import { AmbientBackground } from './AmbientBackground';
import { SidePanel } from './SidePanel';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

const TITLES: Record<string, string> = {
  '/': 'Home',
  '/library': 'My Library',
  '/songs': 'All Songs',
  '/albums': 'Albums',
  '/artists': 'Artists',
  '/playlists': 'Playlists',
  '/liked': 'Liked Songs',
  '/recent': 'Recently Played',
  '/settings': 'Settings',
  '/login': 'Sign in',
  '/signup': 'Create account',
  '/friends': 'Friends',
  '/my-uploads': 'My Uploads',
  '/shared-with-me': 'Shared With Me',
  '/upload': 'Upload songs',
  '/profile': 'Profile',
};

export function Shell() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const { shortcutsOpen, setShortcutsOpen } = useKeyboardShortcuts(mainRef);
  const { openUpload } = useUI();
  const location = useLocation();

  useEffect(() => {
    const base = TITLES[location.pathname] ?? (location.pathname.startsWith('/albums/') ? 'Album' : location.pathname.startsWith('/artists/') ? 'Artist' : location.pathname.startsWith('/playlists/') ? 'Playlist' : '');
    document.title = base ? `${base} · MyMusic` : 'MyMusic — Personal Music Library';
  }, [location.pathname]);

  useEffect(() => {
    let counter = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      counter += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      counter = Math.max(0, counter - 1);
      if (counter === 0) setDragActive(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      counter = 0;
      setDragActive(false);
      openUpload(Array.from(event.dataTransfer.files));
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openUpload]);

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden">
      <AmbientBackground />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[120] focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      <Sidebar mobileOpen={mobileNavOpen} onCloseMobile={() => setMobileNavOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenNav={() => setMobileNavOpen(true)} onShowShortcuts={() => setShortcutsOpen(true)} />
        <div className="flex min-h-0 flex-1">
          <main id="main-content" ref={mainRef} className="scroll-momentum min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div key={location.pathname} className="mx-auto w-full max-w-[1440px] animate-fade-up px-4 pb-10 pt-5 sm:px-6 sm:pt-6 lg:px-8">
              <ErrorBoundary
                compact
                resetKey={location.pathname}
                title="This page couldn’t load"
                description="This page hit an unexpected error. Your library and playback are unaffected — try again, or pick another page."
              >
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/songs" element={<SongsPage />} />
                <Route path="/albums" element={<AlbumsPage />} />
                <Route path="/albums/:albumId" element={<AlbumDetailPage />} />
                <Route path="/artists" element={<ArtistsPage />} />
                <Route path="/artists/:artistId" element={<ArtistDetailPage />} />
                <Route path="/playlists" element={<PlaylistsPage />} />
                <Route path="/playlists/:playlistId" element={<PlaylistDetailPage />} />
                <Route path="/liked" element={<LikedPage />} />
                <Route path="/recent" element={<RecentPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/update-password" element={<UpdatePasswordPage />} />
                <Route path="/friends" element={<RequireAuth><FriendsPage /></RequireAuth>} />
                <Route path="/friends/:userId" element={<RequireAuth><FriendProfilePage /></RequireAuth>} />
                <Route path="/my-uploads" element={<RequireAuth><MyUploadsPage /></RequireAuth>} />
                <Route path="/shared-with-me" element={<RequireAuth><SharedWithMePage /></RequireAuth>} />
                <Route path="/upload" element={<RequireAuth><UploadPage /></RequireAuth>} />
                <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              </ErrorBoundary>
            </div>
          </main>
          <SidePanel />
        </div>
        <PlayerBar />
      </div>

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-[95] flex items-center justify-center bg-bg/70 p-6 backdrop-blur-md">
          <div className="flex w-full max-w-md flex-col items-center rounded-3xl border-2 border-dashed border-accent/60 bg-surface px-8 py-12 text-center shadow-glass">
            <UploadCloud size={34} className="text-accent" aria-hidden="true" />
            <p className="mt-4 text-lg font-semibold text-ink">Drop to import music</p>
            <p className="mt-1 text-sm text-dim">MP3, AAC, M4A, FLAC, WAV, OGG and more. Stored privately in this browser.</p>
          </div>
        </div>
      )}
    </div>
  );
}
