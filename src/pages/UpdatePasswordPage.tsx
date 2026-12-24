import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { PageHeader } from '../components/layout/PageHeader';
import { MIN_PASSWORD_LENGTH, useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

/** Password reset — step 2: land here from the emailed link (Supabase
 *  creates a recovery session and fires PASSWORD_RECOVERY), set a new
 *  password, then sign in fresh with it. */
export default function UpdatePasswordPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!auth.configured) return <CloudNotConfigured />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await auth.updatePassword(password);
      // Force a fresh sign-in with the new password rather than trusting
      // the short-lived recovery session.
      await auth.signOut();
      navigate('/login', { replace: true });
    } catch (err) {
      setError(humanizeSupabaseError(err, { fallback: 'Could not update your password. Please try again.' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <PageHeader eyebrow="Optional account" title="Choose a new password" subtitle="Set a new password for your account, then sign in with it." />
      {auth.loading ? (
        <p className="mt-6 text-sm text-dim">Checking your reset link…</p>
      ) : !auth.passwordRecovery && !auth.user ? (
        <div className="mt-6">
          <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
            This page needs a valid reset link. Open the link from your email, or request a new one.
          </p>
          <Link to="/forgot-password" className="mt-4 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow">
            Request a new link
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
          <div>
            <label htmlFor="update-new-password" className="text-xs font-medium text-dim">
              New password
            </label>
            <input
              id="update-new-password"
              className={`${inputClass} mt-1`}
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              placeholder={`${MIN_PASSWORD_LENGTH}+ characters`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'update-password-error' : undefined}
            />
          </div>
          <div>
            <label htmlFor="update-confirm-password" className="text-xs font-medium text-dim">
              Confirm new password
            </label>
            <input
              id="update-confirm-password"
              className={`${inputClass} mt-1`}
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              placeholder="Repeat the new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'update-password-error' : undefined}
            />
          </div>
          {error && (
            <p id="update-password-error" role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
            {busy ? 'Updating…' : 'Update password'}
          </button>
        </form>
      )}
    </div>
  );
}
