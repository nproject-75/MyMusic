import { useState, type FormEvent } from 'react';
import { clearLocalConfig, hasLocalConfig, readLocalConfig, saveLocalConfig } from '../../lib/runtimeConfig';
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
  const [url, setUrl] = useState(() => {
    const local = readLocalConfig();
    return typeof local?.supabaseUrl === 'string' ? local.supabaseUrl : '';
  });
  const [anonKey, setAnonKey] = useState('');
  const [saved, setSaved] = useState(() => hasLocalConfig());
  const [error, setError] = useState<string | null>(null);

  const notifyShell = () => window.dispatchEvent(new Event('mymusic:env-ready'));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cleanUrl = url.trim().replace(/\/$/, '');
    const cleanKey = anonKey.trim();
    if (!/^https?:\/\/.+\..+/.test(cleanUrl)) {
      setError('Enter a valid project URL, e.g. https://<staging-ref>.supabase.co');
      return;
    }
    if (cleanKey.length < 10) {
      setError('Enter the project anon key (Dashboard → Settings → API → anon public). Never paste the service-role key.');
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

  const clear = () => {
    clearLocalConfig();
    setUrl('');
    setAnonKey('');
    setSaved(false);
    setError(null);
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
          placeholder="https://<staging-ref>.supabase.co"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoComplete="off"
          inputMode="url"
        />
      </div>
      <div>
        <label className="text-xs font-medium text-dim" htmlFor="supabase-anon-key">Anon key (public)</label>
        <input
          id="supabase-anon-key"
          className={inputClass}
          type="password"
          placeholder={saved ? 'Saved on this device — enter a new key to replace it' : 'eyJ… (anon public key)'}
          value={anonKey}
          onChange={(e) => setAnonKey(e.target.value)}
          autoComplete="off"
        />
      </div>
      {error && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-glow"
        >
          Save on this device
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
