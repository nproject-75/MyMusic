import {
  ChevronsLeft,
  ChevronsRight,
  Clock3,
  Disc3,
  Heart,
  Home,
  ListMusic,
  Library,
  Music4,
  Plus,
  Settings,
  X,
  Users,
  CloudUpload,
  Share2,
  CircleUserRound,
  LogIn,
} from 'lucide-react';
import { NavLink, Link } from 'react-router-dom';
import { cn, formatDurationLong } from '../../lib/utils';
import { useLibrary } from '../../state/LibraryProvider';
import { useSettings } from '../../state/SettingsProvider';
import { useAuthOptional } from '../../state/AuthProvider';
import { CloudModeBadge } from '../cloud/CloudModeBadge';
import { useUI } from '../../state/UIProvider';

const PRIMARY_NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/library', label: 'My Library', icon: Library, end: false },
];

const LIBRARY_NAV = [
  { to: '/songs', label: 'All Songs', icon: Music4 },
  { to: '/albums', label: 'Albums', icon: Disc3 },
  { to: '/artists', label: 'Artists', icon: Users },
];

const COLLECTION_NAV = [
  { to: '/playlists', label: 'Playlists', icon: ListMusic },
  { to: '/liked', label: 'Liked Songs', icon: Heart },
  { to: '/recent', label: 'Recently Played', icon: Clock3 },
];

const CLOUD_NAV = [
  { to: '/my-uploads', label: 'My Uploads', icon: CloudUpload, end: false },
  { to: '/shared-with-me', label: 'Shared With Me', icon: Share2, end: false },
  { to: '/friends', label: 'Friends', icon: Users, end: false },
  { to: '/upload', label: 'Upload Songs', icon: CloudUpload, end: false },
];

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <Link to="/" className="flex min-w-0 items-center gap-3 rounded-xl px-1 py-1" aria-label="MyMusic home">
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-gradient-to-br from-accent-2 to-accent shadow-[0_8px_24px_-8px_var(--glow)]">
        <span className="flex items-end gap-[3px]" aria-hidden="true">
          {[10, 16, 22].map((height, index) => (
            <span key={height} className="w-[3px] rounded-full bg-white/95" style={{ height, opacity: 0.95 - index * 0.12 }} />
          ))}
        </span>
      </span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">MyMusic</span>
          <span className="block truncate text-[11px] font-medium uppercase tracking-[0.16em] text-faint">Personal library</span>
        </span>
      )}
    </Link>
  );
}

function NavItem({
  to,
  label,
  icon: Icon,
  end,
  collapsed,
  onNavigate,
}: {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn('nav-item', collapsed && 'justify-center px-0', isActive && 'nav-active')
      }
    >
      {({ isActive }) => (
        <>
          <Icon size={18} strokeWidth={isActive ? 2.2 : 1.8} className={cn('shrink-0', isActive && 'text-accent')} aria-hidden="true" />
          {!collapsed && <span className="truncate">{label}</span>}
          {!collapsed && isActive && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" />}
        </>
      )}
    </NavLink>
  );
}

function SectionLabel({ children, collapsed }: { children: string; collapsed: boolean }) {
  if (collapsed) return <div className="mx-3 my-2 h-px bg-line" aria-hidden="true" />;
  return <p className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-[0.18em] text-faint">{children}</p>;
}

function SidebarContent({
  collapsed,
  onNavigate,
  onCloseMobile,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  onCloseMobile?: () => void;
}) {
  const { tracks, playlists, totalDuration } = useLibrary();
  const auth = useAuthOptional();
  const { update } = useSettings();
  const { openNewPlaylist } = useUI();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn('flex items-center gap-2 px-4 pb-2 pt-5', collapsed && 'justify-center px-2')}>
        <Brand collapsed={collapsed} />
        {onCloseMobile && (
          <button type="button" className="icon-btn ml-auto" onClick={onCloseMobile} aria-label="Close navigation">
            <X size={18} />
          </button>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="Main navigation">
        <div className="space-y-0.5">
          {PRIMARY_NAV.map((item) => (
            <NavItem key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>

        <SectionLabel collapsed={collapsed}>Library</SectionLabel>
        <div className="space-y-0.5">
          {LIBRARY_NAV.map((item) => (
            <NavItem key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>

        <SectionLabel collapsed={collapsed}>Your music</SectionLabel>
        <div className="space-y-0.5">
          {COLLECTION_NAV.map((item) => (
            <NavItem key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>

        {auth?.configured && auth.user && (
          <>
            <SectionLabel collapsed={collapsed}>Cloud</SectionLabel>
            <div className="space-y-0.5">
              {CLOUD_NAV.map((item) => (
                <NavItem key={item.to} {...item} collapsed={collapsed} onNavigate={onNavigate} />
              ))}
              <NavItem to="/profile" label="Profile" icon={CircleUserRound} end={false} collapsed={collapsed} onNavigate={onNavigate} />
            </div>
          </>
        )}
        {auth?.configured && !auth.user && (
          <>
            <SectionLabel collapsed={collapsed}>Cloud</SectionLabel>
            <div className="space-y-0.5">
              <NavItem to="/login" label="Sign in" icon={LogIn} end={false} collapsed={collapsed} onNavigate={onNavigate} />
            </div>
          </>
        )}

        {!collapsed && playlists.length > 0 && (
          <>
            <div className="flex items-center justify-between px-3 pb-1 pt-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-faint">Playlists</p>
              <button
                type="button"
                onClick={() => {
                  openNewPlaylist();
                  onNavigate?.();
                }}
                className="icon-btn h-6 w-6"
                aria-label="Create playlist"
                title="Create playlist"
              >
                <Plus size={14} />
              </button>
            </div>
            <ul className="space-y-0.5">
              {playlists.slice(0, 6).map((playlist) => (
                <li key={playlist.id}>
                  <NavLink
                    to={`/playlists/${playlist.id}`}
                    onClick={onNavigate}
                    title={playlist.name}
                    className={({ isActive }) => cn('nav-item py-2 text-[13px]', isActive && 'nav-active')}
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={cn(
                            'grid h-6 w-6 shrink-0 place-items-center rounded-md bg-gradient-to-br from-accent-2/70 to-accent/70 text-[10px] font-semibold text-white',
                            isActive && 'from-accent-2 to-accent',
                          )}
                        >
                          <ListMusic size={12} aria-hidden="true" />
                        </span>
                        <span className="truncate">{playlist.name}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
            <Link
              to="/playlists"
              onClick={onNavigate}
              className="mt-1 block px-3 py-1.5 text-[11px] font-medium text-faint transition-colors hover:text-ink"
            >
              See all playlists
            </Link>
          </>
        )}
      </nav>

      <div className="border-t border-line p-3">
        <div className={collapsed ? 'mb-1' : 'mb-2'}>
          <CloudModeBadge collapsed={collapsed} />
        </div>
        {!collapsed && (
          <div className="mb-2 rounded-xl border border-line bg-surface px-3 py-2">
            <div className="flex items-center gap-2 text-[11px] font-medium text-dim">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,.8)]" aria-hidden="true" />
              Stored on this device
            </div>
            <p className="mt-0.5 text-[11px] text-faint">
              {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} · {formatDurationLong(totalDuration)}
            </p>
          </div>
        )}
        <NavLink
          to="/settings"
          onClick={onNavigate}
          title={collapsed ? 'Settings' : undefined}
          className={({ isActive }) => cn('nav-item', collapsed && 'justify-center px-0', isActive && 'nav-active')}
        >
          {({ isActive }) => (
            <>
              <Settings size={18} className={cn('shrink-0', isActive && 'text-accent')} aria-hidden="true" />
              {!collapsed && <span>Settings</span>}
            </>
          )}
        </NavLink>
        {!collapsed ? (
          <button
            type="button"
            onClick={() => void update({ sidebarCollapsed: true })}
            className="mt-2 hidden w-full items-center gap-2 rounded-lg px-3 py-2 text-[11px] font-medium text-faint transition-colors hover:bg-surface hover:text-ink lg:flex"
          >
            <ChevronsLeft size={14} aria-hidden="true" />
            Collapse sidebar
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void update({ sidebarCollapsed: false })}
            className="mx-auto mt-2 hidden h-8 w-8 place-items-center rounded-lg text-faint transition-colors hover:bg-surface hover:text-ink lg:grid"
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <ChevronsRight size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

export function Sidebar({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const { settings } = useSettings();
  const collapsed = settings.sidebarCollapsed;

  return (
    <>
      <aside
        className={cn(
          'relative z-30 hidden shrink-0 border-r border-line bg-[color-mix(in_srgb,var(--bg-elev)_60%,transparent)] backdrop-blur-2xl transition-[width] duration-300 ease-out md:flex md:flex-col',
          collapsed ? 'w-[84px]' : 'w-[268px]',
        )}
      >
        <SidebarContent collapsed={collapsed} />
      </aside>

      {/* Mobile drawer */}
      <div
        className={cn(
          'fixed inset-0 z-[70] md:hidden',
          mobileOpen ? 'pointer-events-auto' : 'pointer-events-none',
        )}
        aria-hidden={!mobileOpen}
      >
        <div
          className={cn('absolute inset-0 bg-black/55 backdrop-blur-sm transition-opacity duration-300', mobileOpen ? 'opacity-100' : 'opacity-0')}
          onClick={onCloseMobile}
        />
        <div
          className={cn(
            'absolute inset-y-0 left-0 w-[286px] max-w-[86vw] border-r border-line bg-[color-mix(in_srgb,var(--bg-elev)_94%,transparent)] shadow-glass backdrop-blur-2xl transition-transform duration-300 ease-out',
            mobileOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <SidebarContent collapsed={false} onNavigate={onCloseMobile} onCloseMobile={onCloseMobile} />
        </div>
      </div>
    </>
  );
}
