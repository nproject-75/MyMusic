import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { CloudOff } from 'lucide-react';
import { useAuth } from '../../state/AuthProvider';
import { EmptyState } from '../ui/EmptyState';

/** Shown when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set.
 *  The local library remains fully usable in this state. */
export function CloudNotConfigured() {
  return (
    <EmptyState
      icon={<CloudOff size={24} />}
      title="Cloud features are not configured"
      description="Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see .env.example) and restart the dev server to enable accounts, friends, uploads and streaming. Your local library keeps working without them."
    />
  );
}

/** Gate for cloud-only routes. Local V1 routes are never gated. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();
  if (!auth.configured) return <CloudNotConfigured />;
  if (auth.loading) {
    return <p className="py-16 text-center text-sm text-dim">Loading account…</p>;
  }
  if (!auth.user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
