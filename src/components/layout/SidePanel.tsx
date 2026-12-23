import { ListMusic, Mic2, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useUI, type SidePanel as SidePanelType } from '../../state/UIProvider';
import { LyricsPanel } from '../player/LyricsPanel';
import { QueueList } from '../player/QueueList';

const TABS: { id: Exclude<SidePanelType, null>; label: string; icon: typeof ListMusic }[] = [
  { id: 'queue', label: 'Up next', icon: ListMusic },
  { id: 'lyrics', label: 'Lyrics', icon: Mic2 },
];

export function SidePanel() {
  const { sidePanel, setSidePanel } = useUI();
  if (!sidePanel) return null;

  return (
    <aside className="hidden w-[364px] shrink-0 flex-col border-l border-line bg-[color-mix(in_srgb,var(--bg-elev)_58%,transparent)] backdrop-blur-2xl lg:flex" aria-label="Up next and lyrics">
      <div className="flex items-center gap-1 border-b border-line px-3 py-2">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = sidePanel === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSidePanel(tab.id)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                active ? 'bg-surface-strong text-ink' : 'text-dim hover:bg-surface hover:text-ink',
              )}
              aria-pressed={active}
            >
              <Icon size={14} aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
        <button type="button" className="icon-btn h-7 w-7" onClick={() => setSidePanel(null)} aria-label="Close panel">
          <X size={15} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-3">{sidePanel === 'queue' ? <QueueList /> : <LyricsPanel />}</div>
    </aside>
  );
}
