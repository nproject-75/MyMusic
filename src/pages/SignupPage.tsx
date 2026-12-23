import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { CloudNotConfigured } from '../components/cloud/AuthGuards';
import { PageHeader } from '../components/layout/PageHeader';
import { validateUsername } from '../lib/cloud/username';
import { useAuth } from '../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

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
  if (auth.user && !auth.loading) return <Navigate to="/my-uploads" replace />;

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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-up failed.');
    } finally {
      setBusy(false);
    }
  };

  if (confirmationSent) {
    return (
      <div className="mx-auto max-w-md">
        <PageHeader eyebrow="Cloud account" title="Check your inbox" subtitle="We sent a confirmation link to your email. Confirm it, then sign in — your username will be ready to share with friends." />
        <Link to="/login" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <PageHeader eyebrow="Cloud account" title="Create your account" subtitle="Pick a username friends can find you by. Your songs stay private until you share them." />
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
        <input className={inputClass} required placeholder="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" />
        <div>
          <input
            className={inputClass}
            required
            placeholder="Username (e.g. aria_music)"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            aria-invalid={Boolean(usernameProblem)}
          />
          {usernameProblem && <p className="mt-1 text-xs text-red-300">{usernameProblem}</p>}
        </div>
        <input className={inputClass} type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        <input className={inputClass} type="password" required minLength={6} placeholder="Password (6+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        {error && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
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
