import { useState, type FormEvent } from 'react';
import { humanizeSupabaseError } from '../../lib/cloud/errors';
import { useAuth } from '../../state/AuthProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

/**
 * Discreet owner sign-in, kept inside Settings on purpose: visitors never
 * see a login prompt anywhere in the main UI and can browse/play the
 * public cloud library anonymously. The owner signs in with an email
 * magic link; owner status follows the JWT claim
 * app_metadata.role = 'owner' (set from the Supabase Dashboard — see
 * docs/SETUP.md). Anything else signed in is shown as a non-owner.
 */
export function OwnerLogin() {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fail-closed: ONLY the server-set JWT claim app_metadata.role =
  // 'owner' counts (same derivation as CloudProvider.isOwner). A
  // user_metadata claim or a matching email grants nothing.
  const isOwner = auth.session?.user.app_metadata?.role === 'owner';

  const sendMagicLink = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.signInWithOtp(email.trim());
      setSent(true);
    } catch (err) {
      setError(humanizeSupabaseError(err, { fallback: 'The magic link could not be sent. Please try again.' }));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    setError(null);
    try {
      await auth.signOut();
      setSent(false);
      setEmail('');
    } catch {
      setError('Log out failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div aria-label="Owner login">
      <h2 className="text-sm font-semibold">Owner login</h2>
      <p className="mb-3 mt-1 text-xs leading-relaxed text-dim">
        Only the library owner signs in here (email magic link). Visitors
        never need an account — the cloud library is read-only for them.
      </p>

      {!auth.configured ? (
        <p className="text-xs leading-relaxed text-dim">
          Cloud is not configured on this device yet. Add a Supabase project
          above, or keep using your local library offline.
        </p>
      ) : auth.loading ? (
        <p className="text-xs text-dim">Checking owner session…</p>
      ) : auth.user ? (
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] ${
              isOwner ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-line bg-bg-elev/60 text-dim'
            }`}
          >
            {isOwner ? 'Owner access active' : 'Signed in (not an owner)'}
            {auth.user.email ? ` · ${auth.user.email}` : ''}
          </span>
          <button
            type="button"
            className="btn btn-ghost h-9 px-3 text-xs"
            onClick={() => void logout()}
            disabled={busy}
          >
            {busy ? 'Logging out…' : 'Log out'}
          </button>
          <p className="w-full text-xs leading-relaxed text-dim">
            {isOwner
              ? 'You can manage the public cloud catalogue. Songs you import here stay on this device unless you upload them.'
              : 'This account does not have owner access (app_metadata.role is not “owner”), so it cannot upload or manage cloud songs.'}
          </p>
          {error && <p className="w-full rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
        </div>
      ) : sent ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs leading-relaxed text-dim">
            Magic link sent to <span className="text-ink">{email.trim()}</span> — open it on this device to finish signing in.
          </p>
          <button
            type="button"
            className="btn btn-ghost h-9 px-3 text-xs"
            onClick={() => setSent(false)}
          >
            Send another link
          </button>
        </div>
      ) : (
        <form onSubmit={sendMagicLink} className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label className="sr-only" htmlFor="owner-email">Owner email</label>
            <input
              id="owner-email"
              className={inputClass}
              type="email"
              required
              placeholder="Owner email"
              aria-label="Owner email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Send magic link'}
          </button>
          {error && <p className="w-full rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
        </form>
      )}
    </div>
  );
}
