import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { humanizeSupabaseError } from '../lib/cloud/errors';
import { PageHeader } from '../components/layout/PageHeader';
import { validateUsername } from '../lib/cloud/username';
import { MIN_PASSWORD_LENGTH, useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';
const labelClass = 'text-xs font-medium text-dim';

export default function SignupPage() {
  const auth = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmationSent, setConfirmationSent] = useState(false);

  if (!auth.configured) return <CloudNotConfigured />;
  if (auth.user && !auth.loading) return <Navigate to="/" replace />;

  const usernameProblem = username ? validateUsername(username) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = validateUsername(username);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await auth.signUp({
        email: email.trim(),
        password,
        username: username.trim().toLowerCase(),
        displayName: displayName.trim(),
      });
      if (result.needsEmailConfirmation) {
        setConfirmationSent(true);
      }
      // With an immediate session, AuthProvider state updates and the
      // Navigate guard above takes the user home.
    } catch (err) {
      setError(humanizeSupabaseError(err, { fallback: 'Sign-up failed. Please try again.' }));
    } finally {
      setBusy(false);
    }
  };

  if (confirmationSent) {
    return (
      <div className="mx-auto max-w-md">
        <PageHeader
          eyebrow="Optional account"
          title="Check your inbox"
          subtitle="We sent a confirmation link to your email. Confirm it, then sign in — your username will be ready to share with friends."
        />
        <Link to="/login" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <PageHeader
        eyebrow="Optional account"
        title="Create your account"
        subtitle="Pick a username friends can find you by. You can keep listening without an account at any time."
      />
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <div>
          <label htmlFor="signup-display-name" className={labelClass}>
            Display name
          </label>
          <input
            id="signup-display-name"
            className={`${inputClass} mt-1`}
            required
            autoComplete="name"
            placeholder="How friends will see you"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="signup-username" className={labelClass}>
            Username
          </label>
          <input
            id="signup-username"
            className={`${inputClass} mt-1`}
            required
            autoComplete="username"
            placeholder="e.g. aria_music"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-invalid={Boolean(usernameProblem)}
            aria-describedby={usernameProblem ? 'signup-username-problem' : 'signup-username-hint'}
          />
          {usernameProblem ? (
            <p id="signup-username-problem" className="mt-1 text-xs text-red-300">
              {usernameProblem}
            </p>
          ) : (
            <p id="signup-username-hint" className="mt-1 text-xs text-faint">
              3–20 characters: lowercase letters, numbers and underscores.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="signup-email" className={labelClass}>
            Email
          </label>
          <input
            id="signup-email"
            className={`${inputClass} mt-1`}
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="signup-password" className={labelClass}>
            Password
          </label>
          <input
            id="signup-password"
            className={`${inputClass} mt-1`}
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            placeholder={`${MIN_PASSWORD_LENGTH}+ characters`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={error ? 'signup-error' : undefined}
          />
        </div>
        {error && (
          <p id="signup-error" role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50">
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-dim">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-accent">
          Sign in
        </Link>
      </p>
    </div>
  );
}
