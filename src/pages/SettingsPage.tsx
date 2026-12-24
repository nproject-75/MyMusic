import {
  Check,
  Cloud,
  Database,
  Download,
  HardDrive,
  Info,
  Laptop,
  Moon,
  Share2,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  User,
  Wifi,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { PageHeader } from '../components/layout/PageHeader';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { AccountSyncSection } from '../components/cloud/AccountSyncSection';
import { CloudModeBadge } from '../components/cloud/CloudModeBadge';
import { OwnerLogin } from '../components/cloud/OwnerLogin';
import { SupabaseConfigForm } from '../components/cloud/SupabaseConfigForm';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { useStorageInfo } from '../hooks/useStorageInfo';
import {
  applyBackup,
  backupFileName,
  buildBackup,
  buildPlaylistExport,
  downloadFile,
  importPlaylists,
  isBackupFile,
  parsePlaylistExport,
  safeFileName,
} from '../lib/backup';
import { audioCacheCapBytes } from '../lib/cacheLimits';
import { db } from '../lib/db';
import { clearHistory } from '../lib/library';
import { evictToFit } from '../lib/offlineCache';
import { appShareUrl, buildShareMessage, copyTextToClipboard } from '../lib/share';
import { requestPersistentStorage } from '../lib/storage';
import { sourceOf } from '../lib/trackRef';
import { formatBytes, formatDate } from '../lib/utils';
import { useCloudOptional } from '../state/CloudProvider';
import { useLibrary } from '../state/LibraryProvider';
import { useSettings } from '../state/SettingsProvider';
import { useUI } from '../state/UIProvider';
import type { ThemeMode } from '../types';

const OFFLINE_CAP_OPTIONS = [100, 250, 500, 1000];

const THEMES: { value: ThemeMode; label: string; icon: typeof Sun; description: string }[] = [
  { value: 'dark', label: 'Dark', icon: Moon, description: 'Studio black' },
  { value: 'light', label: 'Light', icon: Sun, description: 'Soft daylight' },
  { value: 'system', label: 'System', icon: Laptop, description: 'Match your device' },
];

export default function SettingsPage() {
  const { settings, update } = useSettings();
  const { tracks, playlists, plays } = useLibrary();
  const ui = useUI();
  const { info, refresh, loading: storageLoading } = useStorageInfo();
  const { canInstall, install, installed } = useInstallPrompt();
  const [restoring, setRestoring] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const backupInput = useRef<HTMLInputElement | null>(null);
  const playlistInput = useRef<HTMLInputElement | null>(null);
  const cloud = useCloudOptional();
  // "This device" storage counts only on-device songs; cloud tracks stream
  // and are never downloaded into IndexedDB.
  const localTracks = tracks.filter((track) => sourceOf(track) === 'local');
  const audioBytes = localTracks.reduce((sum, track) => sum + track.fileSize, 0);
  const cloudRows = cloud?.publicRows ?? [];
  const cloudBytes = cloudRows.reduce((sum, row) => sum + row.file_size, 0);
  const offlineRows = useLiveQuery(() => db.offlineTracks.toArray(), []);
  const offlineBytes = (offlineRows ?? []).reduce((sum, row) => sum + row.sizeBytes, 0);

  const changeOfflineCap = async (mb: number) => {
    await update({ offlineAudioCapMb: mb });
    const evicted = await evictToFit(0, audioCacheCapBytes(mb));
    if (evicted.length > 0) {
      ui.toast({
        title: 'Offline songs removed',
        description: `${evicted.length} downloaded ${evicted.length === 1 ? 'song was' : 'songs were'} removed to fit the new ${mb} MB limit (least recently played first).`,
      });
    }
  };

  const shareApp = async () => {
    const url = appShareUrl();
    const copied = await copyTextToClipboard(buildShareMessage(url));
    if (copied) {
      ui.toast({
        variant: 'success',
        title: 'Link copied',
        description: 'Friends will see the shared cloud songs. Their own imports stay on their devices.',
      });
    } else {
      ui.toast({
        variant: 'error',
        title: 'Copy failed',
        description: `Send this link manually: ${url}`,
      });
    }
  };

  const exportBackup = () => {
    const backup = buildBackup(tracks, playlists, settings);
    downloadFile(backupFileName(), JSON.stringify(backup, null, 2), 'application/json');
    ui.toast({
      variant: 'success',
      title: 'Backup exported',
      description: `${tracks.length} songs' metadata and ${playlists.length} playlists saved. Audio files stay in the browser.`,
    });
  };

  const restoreBackup = async (file: File) => {
    setRestoring(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isBackupFile(parsed)) throw new Error('not a backup');
      const result = await applyBackup(parsed);
      await refresh();
      ui.toast({
        variant: result.matched > 0 ? 'success' : 'default',
        title: result.matched > 0 ? 'Backup restored' : 'Backup read, but no songs matched',
        description:
          result.matched > 0
            ? `${result.matched} songs updated · ${result.playlistsCreated + result.playlistsUpdated} playlists restored${result.missing ? ` · ${result.missing} songs were not in this library` : ''}.`
            : 'Import the original audio files first, then restore this backup to reattach playlists, favourites and lyrics.',
        duration: 9000,
      });
    } catch {
      ui.toast({ variant: 'error', title: 'Could not restore that backup', description: 'Choose a JSON file exported from MyMusic.' });
    } finally {
      setRestoring(false);
    }
  };

  const exportPlaylists = () => {
    if (playlists.length === 0) {
      ui.toast({ title: 'No playlists to export' });
      return;
    }
    downloadFile(
      `${safeFileName('mymusic-playlists')}.json`,
      JSON.stringify(buildPlaylistExport(playlists, tracks), null, 2),
      'application/json',
    );
    ui.toast({ variant: 'success', title: 'Playlists exported', description: `${playlists.length} playlists saved as JSON.` });
  };

  const importPlaylistFile = async (file: File) => {
    try {
      const parsed = await parsePlaylistExport(file);
      const result = await importPlaylists(parsed);
      ui.toast({
        variant: 'success',
        title: 'Playlists imported',
        description: `${result.playlistsCreated} created, ${result.playlistsUpdated} updated · ${result.tracksMatched} songs matched${result.tracksMissing ? `, ${result.tracksMissing} not found` : ''}.`,
        duration: 8000,
      });
    } catch (error) {
      ui.toast({
        variant: 'error',
        title: 'Could not import playlists',
        description: error instanceof Error ? error.message : 'Choose a JSON file exported from MyMusic.',
      });
    }
  };

  const requestPersistence = async () => {
    setRequesting(true);
    const granted = await requestPersistentStorage();
    await refresh();
    setRequesting(false);
    ui.toast({
      variant: granted ? 'success' : 'default',
      title: granted ? 'Persistent storage granted' : 'Persistent storage not granted',
      description: granted
        ? 'Your browser will keep your music unless you clear site data.'
        : 'This browser declined the request. Your music still works, but clearing site data will remove it.',
    });
  };

  const clearListeningHistory = async () => {
    const confirmed = await ui.confirm({
      title: 'Clear listening history?',
      description: 'Play history and play counts will be reset. Songs, albums, lyrics and playlists stay untouched.',
      confirmLabel: 'Clear history',
      tone: 'danger',
    });
    if (!confirmed) return;
    await clearHistory();
    ui.toast({ title: 'Listening history cleared' });
  };

  const percentUsed = info?.quota ? Math.min(100, (info.usage / info.quota) * 100) : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <PageHeader eyebrow="Preferences" title="Settings" subtitle="Everything is stored locally in this browser. Nothing leaves your device." />
      <div className="mt-6">
        <CloudModeBadge variant="card" />
      </div>
      <section className="mt-6 rounded-3xl bg-surface p-4 shadow-glass" aria-label="Supabase project for this device">
        <h2 className="text-sm font-semibold">Supabase project (this device)</h2>
        <p className="mb-3 mt-1 text-xs leading-relaxed text-dim">
          Point this install at your staging project without rebuilding — no environment variables needed.
        </p>
        <SupabaseConfigForm
          onSaved={() => {
            // Reload so every provider (auth/cloud/player) re-resolves with
            // the newly saved config, whichever mode we saved/cleared from.
            window.setTimeout(() => window.location.reload(), 600);
          }}
        />
      </section>

      <section className="mt-6 rounded-3xl bg-surface p-4 shadow-glass" aria-label="Owner login">
        <ErrorBoundary compact title="Owner login unavailable" description="The owner sign-in section hit an unexpected error. Your settings and local library are unaffected — reload the page or try again later.">
          <OwnerLogin />
        </ErrorBoundary>
      </section>

      <Section
        title="Account & sync"
        description="Optional account: sync likes & playlists across devices and connect with friends. Listening and your local library never need sign-in."
        icon={<User size={16} />}
      >
        <ErrorBoundary compact title="Account & sync unavailable" description="The account section hit an unexpected error. You are still signed in as before; reload the page to retry.">
          <AccountSyncSection />
        </ErrorBoundary>
      </Section>

      <Section title="Appearance" description="Choose how MyMusic looks. Dark is the default for late-night listening." icon={<Moon size={16} />}>
        <div className="grid gap-2 sm:grid-cols-3">
          {THEMES.map((theme) => {
            const Icon = theme.icon;
            const active = settings.theme === theme.value;
            return (
              <button
                key={theme.value}
                type="button"
                onClick={() => void update({ theme: theme.value })}
                className={`relative flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                  active ? 'border-accent/60 bg-accent/10' : 'border-line bg-surface hover:border-line-strong'
                }`}
                aria-pressed={active}
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-bg-elev/60 text-ink">
                  <Icon size={16} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-ink">{theme.label}</span>
                  <span className="block text-[11px] text-faint">{theme.description}</span>
                </span>
                {active && <Check size={15} className="ml-auto shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
        <Toggle
          label="Collapse sidebar"
          description="Use the compact icon-only navigation rail on desktop."
          checked={settings.sidebarCollapsed}
          onChange={(checked) => void update({ sidebarCollapsed: checked })}
        />
      </Section>

      <Section title="Playback" description="Small behaviours that make the player feel like yours." icon={<Wifi size={16} />}>
        <Toggle
          label="Resume last session"
          description="Reopen the queue and track you were listening to when you come back."
          checked={settings.resumeOnStart}
          onChange={(checked) => void update({ resumeOnStart: checked })}
        />
        <Toggle
          label="Confirm before deleting songs"
          description="Ask before removing a song and its audio file from this browser."
          checked={settings.confirmBeforeDelete}
          onChange={(checked) => void update({ confirmBeforeDelete: checked })}
        />
        <div className="flex items-center justify-between gap-4 py-3">
          <div>
            <p className="text-[13px] font-medium text-ink">Listening history</p>
            <p className="mt-0.5 text-[11.5px] text-dim">{plays.length} play events recorded.</p>
          </div>
          <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => void clearListeningHistory()}>
            <Trash2 size={14} /> Clear
          </button>
        </div>
      </Section>

      <Section title="Storage" description="Songs on this device live in IndexedDB; the shared cloud library streams read-only." icon={<HardDrive size={16} />}>
        <div className="space-y-5 py-1">
          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-dim">
              <HardDrive size={13} aria-hidden="true" /> This device
            </h3>
            <div className="rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[13px] font-medium text-ink">
                {storageLoading ? 'Calculating…' : info?.supported ? `${formatBytes(info.usage)} used` : 'Storage estimate unavailable'}
              </p>
              <p className="mt-0.5 text-[11.5px] text-dim">
                {localTracks.length} songs · {formatBytes(audioBytes)} of audio
                {info?.quota ? ` · about ${formatBytes(Math.max(0, info.quota - info.usage))} free` : ''}
              </p>
            </div>
            <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
          {info?.supported && info.quota > 0 && (
            <div className="mt-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-line-strong">
                <div
                  className={`h-full rounded-full ${percentUsed > 90 ? 'bg-red-500' : 'bg-gradient-to-r from-accent to-accent-2'}`}
                  style={{ width: `${Math.max(1, percentUsed)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-faint">{percentUsed.toFixed(percentUsed < 1 ? 2 : 1)}% of the browser quota used</p>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-bg-elev/40 px-3 py-2.5">
            <ShieldCheck size={16} className={info?.persisted ? 'text-emerald-400' : 'text-amber-400'} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-ink">{info?.persisted ? 'Persistent storage is active' : 'Storage is not persistent yet'}</p>
              <p className="text-[11px] text-dim">
                {info?.persisted
                  ? 'The browser will not evict your music automatically.'
                  : 'Ask the browser to protect your library from automatic cleanup.'}
              </p>
            </div>
            {!info?.persisted && info?.supported && (
              <button type="button" className="btn btn-ghost h-8 px-3 text-[11px]" onClick={() => void requestPersistence()} disabled={requesting}>
                {requesting ? 'Requesting…' : 'Request persistence'}
              </button>
            )}
          </div>
          {info?.supported && !info.persisted && (
            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              Some browsers grant this automatically based on how often you use the app. Clearing site data or uninstalling the browser will always remove local music.
            </p>
          )}
            </div>
          </div>

          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-dim">
              <Cloud size={13} aria-hidden="true" /> Shared cloud
            </h3>
            <div className="rounded-xl border border-line bg-surface p-4">
              {!cloud?.client ? (
                <p className="text-[12px] leading-relaxed text-dim">
                  No shared cloud library is configured on this device. Songs you import stay on this device only.
                </p>
              ) : cloud.publicStatus === 'loading' ? (
                <p className="text-[12px] text-dim">Loading cloud library…</p>
              ) : cloud.publicStatus === 'error' ? (
                <p className="text-[12px] leading-relaxed text-dim">
                  The cloud library couldn’t be loaded right now. Check your connection — songs on this device still work offline.
                </p>
              ) : (
                <>
                  <p className="text-[13px] font-medium text-ink">
                    {cloudRows.length} {cloudRows.length === 1 ? 'song' : 'songs'} · {formatBytes(cloudBytes)} in the shared cloud
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-dim">
                    Read-only: cloud songs stream over the network and aren’t stored in this browser. Likes and
                    playlists you add for them are kept on this device only.
                  </p>
                  <div className="mt-3 border-t border-line/60 pt-3">
                    <label className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-dim">
                      <span>Offline download limit</span>
                      <select
                        value={settings.offlineAudioCapMb}
                        onChange={(event) => void changeOfflineCap(Number(event.target.value))}
                        className="h-9 rounded-lg border border-line bg-surface px-2 text-[12px] text-ink outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/60"
                        aria-label="Offline download limit"
                      >
                        {!OFFLINE_CAP_OPTIONS.includes(settings.offlineAudioCapMb) && (
                          <option value={settings.offlineAudioCapMb}>{settings.offlineAudioCapMb} MB</option>
                        )}
                        {OFFLINE_CAP_OPTIONS.map((mb) => (
                          <option key={mb} value={mb}>
                            {mb} MB
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="mt-1.5 text-[11px] text-faint">
                      {formatBytes(offlineBytes)} downloaded · {(offlineRows ?? []).length} offline{' '}
                      {(offlineRows ?? []).length === 1 ? 'song' : 'songs'} on this device
                    </p>
                  </div>
                </>
              )}
            </div>
            <Row
              title="Share this app"
              description="Copy a link friends can open to hear the shared cloud songs."
              action={
                <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => void shareApp()}>
                  <Share2 size={13} aria-hidden="true" /> Share this app
                </button>
              }
            />
          </div>
        </div>
      </Section>

      <Section
        title="Backup & restore"
        description="Audio cannot be copied between devices by a website, so backups contain metadata, playlists, favourites and lyrics."
        icon={<Database size={16} />}
      >
        <div className="space-y-2">
          <Row
            title="Export library metadata"
            description={`${tracks.length} songs and ${playlists.length} playlists as a JSON file.`}
            action={
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={exportBackup}>
                <Download size={14} /> Export backup
              </button>
            }
          />
          <Row
            title="Restore a backup"
            description="Reattach metadata to songs already imported in this browser."
            action={
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => backupInput.current?.click()} disabled={restoring}>
                <Upload size={14} /> {restoring ? 'Restoring…' : 'Restore'}
              </button>
            }
          />
          <input
            ref={backupInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void restoreBackup(file);
              event.target.value = '';
            }}
          />
          <Row
            title="Export playlists"
            description="Share or archive your playlists as JSON."
            action={
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={exportPlaylists}>
                <Download size={14} /> Export playlists
              </button>
            }
          />
          <Row
            title="Import playlists"
            description="Merge playlists exported from MyMusic and match songs in your library."
            action={
              <button type="button" className="btn btn-ghost h-9 px-3 text-xs" onClick={() => playlistInput.current?.click()}>
                <Upload size={14} /> Import playlists
              </button>
            }
          />
          <input
            ref={playlistInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importPlaylistFile(file);
              event.target.value = '';
            }}
          />
        </div>
        <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-[11.5px] leading-relaxed text-amber-200/90">
          Backups do not include audio files or artwork. Keep your original music files safe — re-import them and restore this backup if your browser data is cleared.
        </p>
      </Section>

      <Section title="App" description="Install MyMusic for offline playback and a native-feeling window." icon={<Smartphone size={16} />}>
        <Row
          title={installed ? 'Installed' : canInstall ? 'Install MyMusic' : 'Add to home screen'}
          description={
            installed
              ? 'MyMusic is running as an installed app.'
              : canInstall
                ? 'Install this app to launch it offline from your home screen or dock.'
                : 'Use your browser menu → “Install app” or “Add to Home Screen”. Chrome, Edge and Safari all support it.'
          }
          action={
            canInstall ? (
              <button
                type="button"
                className="btn btn-primary h-9 px-3 text-xs"
                onClick={async () => {
                  const outcome = await install();
                  if (outcome === 'accepted') ui.toast({ variant: 'success', title: 'MyMusic installed' });
                }}
              >
                Install
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[11px] text-dim">
                <ShieldCheck size={12} /> Offline ready
              </span>
            )
          }
        />
        <div className="flex items-center gap-2 pt-2 text-[11.5px] text-faint">
          <Info size={12} aria-hidden="true" /> Version 1.0.0 · Built with React, Vite, Dexie and the Web Audio API.
          <span className="ml-auto">Library updated {tracks[0] ? formatDate(tracks[0].addedAt) : '—'}</span>
        </div>
      </Section>

      <div className="rounded-2xl border border-line bg-surface px-4 py-3 text-[11.5px] leading-relaxed text-dim">
        MyMusic only plays files you choose. It does not download music, stream from external services, or upload anything. Add songs you have the
        right to use.
      </div>
    </div>
  );
}

function Section({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="mb-3 flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-bg-elev/60 text-accent">{icon}</span>
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-dim">{description}</p>
        </div>
      </div>
      <div className="divide-y divide-line/60">{children}</div>
    </section>
  );
}

function Row({ title, description, action }: { title: string; description: string; action: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-dim">{description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{action}</div>
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink">{label}</p>
        <p className="mt-0.5 text-[11.5px] text-dim">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors ${checked ? 'border-accent/60 bg-accent' : 'border-line-strong bg-surface-strong'}`}
      >
        <span
          className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`}
        />
      </button>
    </div>
  );
}
