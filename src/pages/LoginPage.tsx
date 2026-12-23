import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

export default function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!auth.configured) return <CloudNotConfigured />;
  if (auth.user && !auth.loading) return <Navigate to="/my-uploads" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(email.trim(), password);
      const from = (location.state as { from?: string } | null)?.from ?? '/my-uploads';
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <PageHeader eyebrow="Cloud account" title="Welcome back" subtitle="Sign in to upload, share and stream your cloud songs." />
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <input className={inputClass} type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        <input className={inputClass} type="password" required placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
        <button type="submit" disabled={busy} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-dim">
        <Link to="/forgot-password" className="font-medium text-accent">
          Forgot your password?
        </Link>
      </p>
      <p className="mt-4 text-center text-sm text-dim">
        No account yet?{' '}
        <Link to="/signup" className="font-medium text-accent">
          Create one
        </Link>
      </p>
    </div>
  );
}
