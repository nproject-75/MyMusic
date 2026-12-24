import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';
const labelClass = 'text-xs font-medium text-dim';

export default function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!auth.configured) return <CloudNotConfigured />;
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (auth.user && !auth.loading) return <Navigate to={from} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(humanizeSupabaseError(err, { fallback: 'Sign-in failed. Please check your email and password.' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <PageHeader
        eyebrow="Optional account"
        title="Welcome back"
        subtitle="Sign in to sync your likes & playlists across devices and connect with friends. Listening never needs an account."
      />
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3" noValidate={false}>
        <div>
          <label htmlFor="login-email" className={labelClass}>
            Email
          </label>
          <input
            id="login-email"
            className={`${inputClass} mt-1`}
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'login-error' : undefined}
          />
        </div>
        <div>
          <label htmlFor="login-password" className={labelClass}>
            Password
          </label>
          <input
            id="login-password"
            className={`${inputClass} mt-1`}
            type="password"
            required
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'login-error' : undefined}
          />
        </div>
        {error && (
          <p id="login-error" role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
            {error}
          </p>
        )}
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
      <p className="mt-6 text-center text-xs leading-relaxed text-faint">
        Library owner? Use the magic-link sign-in in{' '}
        <Link to="/settings" className="font-medium text-dim underline-offset-2 hover:underline">
          Settings
        </Link>
        .
      </p>
    </div>
  );
}
