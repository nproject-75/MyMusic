import { Modal } from './Modal';

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['Space'], label: 'Play or pause' },
  { keys: ['←', '→'], label: 'Seek back / forward 5s' },
  { keys: ['⇧', '←/→'], label: 'Previous / next track' },
  { keys: ['↑', '↓'], label: 'Volume up / down' },
  { keys: ['M'], label: 'Mute or unmute' },
  { keys: ['S'], label: 'Toggle shuffle' },
  { keys: ['R'], label: 'Cycle repeat mode' },
  { keys: ['L'], label: 'Like the current song' },
  { keys: ['Q'], label: 'Show the play queue' },
  { keys: ['⌘/Ctrl', 'K'], label: 'Search your library' },
  { keys: ['G', 'H / S / A / P / L / R'], label: 'Jump to Home, Songs, Albums, Playlists, Liked, Recent' },
  { keys: ['?'], label: 'Show this shortcut list' },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" description="Playback works from anywhere in the app." size="md">
      <ul className="divide-y divide-line/70 pb-2">
        {SHORTCUTS.map((shortcut) => (
          <li key={shortcut.label} className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-[13px] text-dim">{shortcut.label}</span>
            <span className="flex shrink-0 items-center gap-1">
              {shortcut.keys.map((key) => (
                <kbd key={key} className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-ink">
                  {key}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
