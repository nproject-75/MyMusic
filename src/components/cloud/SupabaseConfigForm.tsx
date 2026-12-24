import { useState, type FormEvent } from 'react';
import { checkAnonKey } from '../../lib/cloud/anonKeyGuard';
import { probeSupabaseConnection, type ConnectionProbeResult } from '../../lib/cloud/testConnection';
import { clearLocalConfig, getSupabaseConfig, hasLocalConfig, readLocalConfig, saveLocalConfig } from '../../lib/runtimeConfig';
import { useUI } from '../../state/UIProvider';

const inputClass =
  'w-full rounded-xl bg-surface px-4 py-2.5 text-sm text-ink shadow-glass outline-none placeholder:text-dim focus:ring-2 focus:ring-accent';

/**
 * Settings form to point THIS device at a Supabase project (staging)
 * without rebuilding: stores only the project URL + public anon key in
 * localStorage (`mymusic-supabase-config`). The anon key is public by
 * design (RLS is the boundary) — the service-role key must never be
 * entered here. After saving we dispatch 'mymusic:env-ready', which
 * AuthProvider listens for to switch Offline V1 -> Cloud V2 live.
 */
export function SupabaseConfigForm({ onSaved }: { onSaved?: () => void }) {
  const { toast } = useUI();
  // Prefill from the resolved config (device-saved > baked-in build) so
  // Settings shows the project this build actually uses instead of an
  // empty form with placeholder text. The anon key is the public
  // publishable key (already shipped in the bundle); the field is masked.
  const [initialConfig] = useState(() => getSupabaseConfig());
  const [url, setUrl] = useState(() => {
    const local = readLocalConfig();
    const localUrl = typeof local?.supabaseUrl === 'string' ? local.supabaseUrl.trim() : '';
    return localUrl || initialConfig.url || '';
  });
  const [anonKey, setAnonKey] = useState(() => {
    const local = readLocalConfig();
    const localKey = typeof local?.supabaseAnonKey === 'string' ? local.supabaseAnonKey.trim() : '';
    return localKey || initialConfig.anonKey || '';
  });
  const [saved, setSaved] = useState(() => hasLocalConfig());
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionProbeResult | null>(null);
  const keyVerdict = anonKey.trim() ? checkAnonKey(anonKey) : null;

  const notifyShell = () => window.dispatchEvent(new Event('mymusic:env-ready'));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cleanUrl = url.trim().replace(/\/$/, '');
    const cleanKey = anonKey.trim();
    if (!/^https?:\/\/.+\..+/.test(cleanUrl)) {
      setError('Enter a valid project URL, e.g. https://<project-ref>.supabase.co');
      return;
    }
    const verdict = checkAnonKey(cleanKey);
    if (!verdict.ok) {
      setError(verdict.message);
      return;
    }
    try {
      saveLocalConfig(cleanUrl, cleanKey);
    } catch {
      setError('This device could not save the config locally (storage unavailable).');
      return;
    }
    setAnonKey('');
    setSaved(true);
    setError(null);
    notifyShell();
    toast({ title: 'Supabase config saved on this device', description: 'Cloud V2 mode should activate now.' });
    onSaved?.();
  };

  const runTest = async () => {
    setError(null);
    setTestResult(null);
    const cleanUrl = url.trim().replace(/\/$/, '');
    const cleanKey = anonKey.trim();
    if (!/^https?:\/\/.+\..+/.test(cleanUrl)) {
      setTestResult({
        ok: false,
        reason: 'invalid-url',
        message: 'Enter a valid project URL first, e.g. https://<project-ref>.supabase.co',
        status: null,
        detail: 'Local URL check failed (no network call made)',
      });
      return;
    }
    if (!cleanKey) {
      setTestResult({
        ok: false,
        reason: 'invalid-key-format',
        message: 'Enter the anon key above to test it. The test never stores or logs the key.',
        status: null,
        detail: 'No key entered (no network call made)',
      });
      return;
    }
    setTesting(true);
    try {
      setTestResult(await probeSupabaseConnection(cleanUrl, cleanKey));
    } finally {
      setTesting(false);
    }
  };

  const clear = () => {
    clearLocalConfig();
    setUrl('');
    setAnonKey('');
    setSaved(false);
    setError(null);
    setTestResult(null);
    notifyShell();
    toast({ title: 'Saved Supabase config removed' });
    onSaved?.();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Supabase project for this device">
      <div>
        <label className="text-xs font-medium text-dim" htmlFor="supabase-url">Supabase project URL</label>
        <input
          id="supabase-url"
          className={inputClass}
          placeholder="https://<project-ref>.supabase.co"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoComplete="off"
          inputMode="url"
        />
        {initialConfig.source === 'build' && initialConfig.url && (
          <p className="mt-1.5 text-xs text-dim">
            This build already has a Supabase project baked in — the fields are
            prefilled from it. Saving here overrides the config on this device only.
          </p>
        )}
      </div>
      <div>
        <label className="text-xs font-medium text-dim" htmlFor="supabase-anon-key">Anon key (public)</label>
        <input
          id="supabase-anon-key"
          className={inputClass}
          type="password"
          placeholder={saved ? 'Saved on this device — enter a new key to replace it' : 'sb_publishable_… / eyJ… (anon public key)'}
          value={anonKey}
          onChange={(e) => setAnonKey(e.target.value)}
          autoComplete="off"
        />
        {keyVerdict && !keyVerdict.ok && (
          <p className="mt-1.5 text-xs text-red-300" role="alert">{keyVerdict.message}</p>
        )}
        {keyVerdict?.ok && (
          <p className="mt-1.5 text-xs text-emerald-300">Looks like a valid publishable/anon key.</p>
        )}
      </div>
      {error && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
      {testResult && (
        <p
          role="status"
          className={
            testResult.ok
              ? 'rounded-xl bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200'
              : 'rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300'
          }
        >
          {testResult.ok ? 'PASS — ' : 'FAIL — '}{testResult.message}
          {testResult.detail && (
            <span className="mt-1 block text-xs opacity-80">
              Exact: {testResult.detail}
            </span>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow"
        >
          Save on this device
        </button>
        <button
          type="button"
          onClick={() => void runTest()}
          disabled={testing}
          className="rounded-full bg-surface px-4 py-2 text-sm font-semibold text-ink shadow-glass disabled:opacity-60"
        >
          {testing ? 'Testing…' : 'Test connection'}
        </button>
        {saved && (
          <button
            type="button"
            onClick={clear}
            className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-red-300 shadow-glass"
          >
            Remove saved config
          </button>
        )}
        {saved && <span className="text-xs text-dim">Saved locally — takes effect immediately.</span>}
      </div>
      <p className="text-xs leading-relaxed text-dim">
        Stored only in this app's local storage on this device. Only the public anon key is needed;
        never enter the service-role key.
      </p>
    </form>
  );
}
