import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../../lib/utils';

export type ToastVariant = 'default' | 'success' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  action?: { label: string; onClick: () => void };
}

const ICONS = {
  default: Info,
  success: CheckCircle2,
  error: AlertTriangle,
} as const;

const ACCENTS = {
  default: 'text-ink',
  success: 'text-emerald-400',
  error: 'text-red-400',
} as const;

export function ToastViewport({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-[100] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-28 sm:right-5 sm:items-end"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon = ICONS[toast.variant];
        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex w-full max-w-sm animate-fade-up items-start gap-3 rounded-2xl border border-line bg-[color-mix(in_srgb,var(--bg-elev)_88%,transparent)] p-3.5 shadow-glass backdrop-blur-2xl"
            role={toast.variant === 'error' ? 'alert' : 'status'}
          >
            <Icon size={18} className={cn('mt-0.5 shrink-0', ACCENTS[toast.variant])} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium leading-snug text-ink">{toast.title}</p>
              {toast.description && <p className="mt-0.5 text-xs leading-relaxed text-dim">{toast.description}</p>}
              {toast.action && (
                <button
                  type="button"
                  className="mt-2 rounded-full border border-line-strong bg-surface px-3 py-1 text-xs font-semibold text-ink transition-colors hover:bg-surface-strong"
                  onClick={() => {
                    toast.action?.onClick();
                    onDismiss(toast.id);
                  }}
                >
                  {toast.action.label}
                </button>
              )}
            </div>
            <button type="button" className="icon-btn -mr-1.5 -mt-1.5 h-7 w-7" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
