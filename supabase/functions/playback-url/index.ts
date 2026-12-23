// MyMusic V2 — playback-url Edge Function (Phase 2, code only).
//
// Mints short-lived (60s) signed URLs for cloud playback AFTER
// re-checking visibility with the caller's own JWT. The service-role
// key exists only in this function's environment (SUPABASE_SERVICE_ROLE_KEY
// is injected by the platform); it is never shipped to clients.
//
// Deploy ( separate, explicit step — not done in Phase 2 development):
//   supabase functions deploy playback-url
//
// Request:  POST { "trackId": "<uuid>" }  with the user's access token.
// Response: { "url": "...", "expiresIn": 60, "trackId": "..." }
// Errors return 401 (no/bad token) or 403 (track not readable).

const TTL_SECONDS = 60;

/**
 * S5: browser-origin allowlist. `ALLOWED_ORIGINS` is a comma-separated
 * function secret (e.g. "https://mymusic.example.com,https://www.mymusic.example.com").
 * Localhost origins are always allowed for development. When the secret
 * is unset, only localhost origins receive an Access-Control-Allow-Origin
 * header (fail-closed for browsers).
 *
 * IMPORTANT: CORS is NOT authorization. This only stops browsers from
 * reading responses cross-origin. The real gate below — a valid user JWT
 * plus the RLS visibility re-check as the caller — is unchanged and
 * applies to every request regardless of Origin.
 */
function allowedOrigins(): string[] {
  const raw = Deno.env.get('ALLOWED_ORIGINS') ?? '';
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

/**
 * Well-known native-shell origins (Tauri 2 desktop/mobile webviews and
 * Capacitor). These are always allowed: a web page in a browser cannot
 * spoof an Origin of `capacitor://localhost` / `tauri.localhost` — the
 * browser sets Origin itself — so treating the shells' fixed origins as
 * trusted does not weaken the browser allowlist. Deployed web origins
 * still require the ALLOWED_ORIGINS secret above.
 */
const NATIVE_SHELL_ORIGINS = [
  'http://tauri.localhost', // Tauri (Windows webview)
  'https://tauri.localhost', // Tauri (macOS/Linux/mobile webview)
  'tauri://localhost', // Tauri legacy/custom-scheme deployments
  'capacitor://localhost', // Capacitor (iOS scheme / Android default)
  'https://localhost', // Capacitor Android with androidScheme=https
  'http://localhost', // Capacitor Android with androidScheme=http / dev
];

function isAllowedOrigin(origin: string): boolean {
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (NATIVE_SHELL_ORIGINS.includes(origin)) return true;
  return allowedOrigins().includes(origin);
}

function corsHeaders(req: Request): HeadersInit {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const origin = req.headers.get('Origin');
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

// Minimal structural types so this file type-checks outside Deno too.
interface QueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}
interface UserScopedClient {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        single: () => Promise<QueryResult<{ id: string; storage_path: string }>>;
      };
    };
  };
}
interface AdminClient {
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (path: string, ttl: number) => Promise<QueryResult<{ signedUrl: string }>>;
    };
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' });

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return json(req, 401, { error: 'Missing bearer token' });
  }

  let trackId: unknown;
  try {
    const body = (await req.json()) as { trackId?: unknown };
    trackId = body.trackId;
  } catch {
    return json(req, 400, { error: 'JSON body with trackId is required' });
  }
  if (typeof trackId !== 'string' || !/^[0-9a-f-]{36}$/i.test(trackId)) {
    return json(req, 400, { error: 'trackId must be a UUID string' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json(req, 500, { error: 'Server is not configured' });
  }

  const { createClient } = await import('npm:@supabase/supabase-js@2');

  // Visibility check AS THE USER: RLS returns the row only when
  // can_read_track() passes (owner / group share / friend share).
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  }) as unknown as UserScopedClient;
  const { data: track, error } = await userClient
    .from('tracks')
    .select('id, storage_path')
    .eq('id', trackId)
    .single();
  if (error || !track) {
    return json(req, 403, { error: 'Track is not available to this user' });
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  }) as unknown as AdminClient;
  const { data, error: signError } = await adminClient.storage
    .from('music')
    .createSignedUrl(track.storage_path, TTL_SECONDS);
  if (signError || !data?.signedUrl) {
    return json(req, 500, { error: 'Could not create playback URL' });
  }

  return json(req, 200, { url: data.signedUrl, expiresIn: TTL_SECONDS, trackId });
});
