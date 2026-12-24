import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { CloudOff } from 'lucide-react';
import { useAuth } from '../../state/AuthProvider';
import { EmptyState } from '../ui/EmptyState';

/** Shown when cloud accounts are not configured on this device. The
 *  local library and the public cloud catalogue remain fully usable —
 *  accounts are optional, and this state never blocks listening. */
export function CloudNotConfigured() {
  return (
    <EmptyState
      icon={<CloudOff size={24} />}
      title="Cloud accounts are not configured"
      description="Point this install at a Supabase project (see .env.example or Settings) to enable optional accounts, friends and sync. Your local library keeps working without them, and the public cloud library stays readable when configured."
    />
  );
}

/** Gate for account-only routes (/profile, /friends). Local and public
 *  catalogue routes are never gated — visitors need no account. */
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
