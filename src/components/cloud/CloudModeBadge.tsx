import { Cloud, CloudOff } from 'lucide-react';
import { useAuthOptional } from '../../state/AuthProvider';

/**
 * Mode diagnostics badge: makes it obvious whether this build/session is
 * running Cloud V2 (Supabase configured) or the Offline V1 fallback, and
 * — in V1 — the exact missing piece. Used compactly in the sidebar and
 * as a detailed card in Settings. Never renders secrets, only presence.
 */
export function CloudModeBadge({ variant = 'badge', collapsed = false }: { variant?: 'badge' | 'card'; collapsed?: boolean }) {
  const auth = useAuthOptional();
  if (!auth) return null;
  const { mode, reason } = auth.configDiagnostic;
  const isCloud = mode === 'cloud-v2';

  if (variant === 'card') {
    return (
      <section className="rounded-3xl bg-surface p-4 shadow-glass" aria-label="Cloud mode status">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {isCloud ? <Cloud size={16} className="text-emerald-300" /> : <CloudOff size={16} className="text-amber-300" />}
          {isCloud ? 'Cloud V2 Mode' : 'Offline V1 Fallback'}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-dim">{reason}</p>
        {!isCloud && (
          <div className="mt-3">
            <p className="text-xs text-dim">
              Local music keeps working fully offline. To enable friends, login, uploads and cloud streaming,
              launch with your (staging) project values, or rebuild with them baked in:
            </p>
            <pre className="mt-2 overflow-x-auto rounded-xl bg-elev p-3 text-[11px] leading-relaxed text-ink">{`# Desktop (Tauri) — runtime env, no rebuild:
MYMUSIC_SUPABASE_URL=https://<staging-ref>.supabase.co \\
MYMUSIC_SUPABASE_ANON_KEY=<staging-anon-key> \\
  ./MyMusic*.AppImage

# Web / Android / CI — build-time env (see .env.example):
VITE_SUPABASE_URL=https://<staging-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<staging-anon-key>`}</pre>
            <p className="mt-2 text-xs text-dim">
              Only the public anon key belongs in the app — never the service-role key. Full steps:{' '}
              <span className="text-ink">docs/v2/staging-checklist.md</span>
            </p>
          </div>
        )}
      </section>
    );
  }

  if (collapsed) {
    return (
      <div className="flex justify-center py-1" title={`${isCloud ? 'Cloud V2 Mode' : 'Offline V1 Fallback'} — ${reason}`}>
        {isCloud ? <Cloud size={16} className="text-emerald-300" /> : <CloudOff size={16} className="text-amber-300" />}
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-2 rounded-full bg-elev px-3 py-1.5 text-[11px] font-medium text-dim"
      title={reason}
      aria-label={isCloud ? `Cloud V2 Mode. ${reason}` : `Offline V1 Fallback. ${reason}`}
    >
      {isCloud ? <Cloud size={13} className="shrink-0 text-emerald-300" /> : <CloudOff size={13} className="shrink-0 text-amber-300" />}
      <span className="truncate">{isCloud ? 'Cloud V2 Mode' : 'Offline V1 Fallback'}</span>
    </div>
  );
}
