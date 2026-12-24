import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

/** Password reset — step 1: request the recovery email. The link in the
 *  email lands on /update-password (see AuthProvider.resetPassword). */
export default function ForgotPasswordPage() {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  if (!auth.configured) return <CloudNotConfigured />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.resetPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(humanizeSupabaseError(err, { fallback: 'Could not send the reset email. Please try again.' }));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="mx-auto max-w-md">
        <PageHeader
          eyebrow="Optional account"
          title="Check your inbox"
          subtitle="We sent a password-reset link to your email. Open it on this device, then choose a new password."
        />
        <Link to="/login" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <PageHeader eyebrow="Optional account" title="Reset your password" subtitle="Enter your account email and we will send you a reset link." />
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <div>
          <label htmlFor="forgot-email" className="text-xs font-medium text-dim">
            Email
          </label>
          <input
            id="forgot-email"
            className={`${inputClass} mt-1`}
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'forgot-error' : undefined}
          />
        </div>
        {error && (
          <p id="forgot-error" role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-dim">
        Remembered it?{' '}
        <Link to="/login" className="font-medium text-accent">
          Sign in
        </Link>
      </p>
    </div>
  );
}
