import {
  ARTWORK_CACHE_CAP_BYTES,
  ARTWORK_CACHE_NAME,
  ARTWORK_INDEX_CACHE_NAME,
  isCloudArtworkUrl,
  planLruEviction,
  type CacheEntryInfo,
} from './lib/cacheLimits';

/**
 * Custom service worker (vite-plugin-pwa injectManifest strategy).
 *
 * - App shell: precached from the injected manifest (same asset set the
 *   previous generateSW setup precached), cleaned up on activate.
 * - Cloud artwork (`/storage/v1/object/public/music/*.jpg|png|webp`):
 *   stale-while-revalidate against the Cache API with a ~100 MB LRU cap
 *   tracked in a small index cache (lib/cacheLimits.ts rules).
 * - Audio is deliberately NOT handled here: downloads live in the page's
 *   audio cache (lib/offlineCache.ts) and range-streaming from the
 *   network must reach Supabase directly.
 *
 * Registration stays `registerType: 'autoUpdate'` (main.tsx), so new
 * builds activate immediately via skipWaiting + clients.claim below.
 */

interface PrecacheEntry {
  url: string;
  revision: string | null;
}

interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(promise: Promise<Response>): void;
}

const sw = self as unknown as {
  addEventListener(type: 'install' | 'activate' | 'fetch', listener: (event: never) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: { origin: string };
  __WB_MANIFEST?: PrecacheEntry[];
};

const PRECACHE = 'mymusic-precache-v1';
const ARTWORK_INDEX_KEY = 'https://mymusic.local/artwork-index';

// NOTE: vite-plugin-pwa's injectManifest replaces the literal
// `self.__WB_MANIFEST` below with the precache manifest at build time —
// keep this exact expression (no alias) or injection fails.
const manifest: PrecacheEntry[] =
  (self as unknown as { __WB_MANIFEST?: PrecacheEntry[] }).__WB_MANIFEST ?? [];

/** Normalised path -> cache key (revisioned where the manifest has one). */
const precacheKeyByPath = new Map<string, string>();
for (const entry of manifest) {
  const path = entry.url.startsWith('/') ? entry.url : `/${entry.url}`;
  const key = entry.revision ? `${path}${path.includes('?') ? '&' : '?'}__wb_revision=${entry.revision}` : path;
  precacheKeyByPath.set(path, key);
}

function precacheKeyFor(pathname: string): string | undefined {
  return precacheKeyByPath.get(pathname);
}

async function precacheAll(): Promise<void> {
  const cache = await caches.open(PRECACHE);
  for (const key of precacheKeyByPath.values()) {
    const response = await fetch(new Request(key, { cache: 'reload' }));
    if (!response.ok) throw new Error(`Precache failed for ${key} (${response.status})`);
    await cache.put(key, response);
  }
}

async function cleanupPrecache(): Promise<void> {
  const validKeys = new Set(precacheKeyByPath.values());
  const cache = await caches.open(PRECACHE);
  for (const request of await cache.keys()) {
    if (!validKeys.has(request.url)) {
      // cache.put stores full URLs; precache keys are path-based, so compare by suffix.
      const keyPath = new URL(request.url).pathname + new URL(request.url).search;
      if (!validKeys.has(keyPath)) await cache.delete(request);
    }
  }
  for (const name of await caches.keys()) {
    if (name.startsWith('mymusic-precache-') && name !== PRECACHE) {
      await caches.delete(name);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Artwork: stale-while-revalidate with a byte-capped LRU index       */
/* ------------------------------------------------------------------ */

interface ArtworkIndexEntry {
  size: number;
  lastUsedAt: number;
}
type ArtworkIndex = Record<string, ArtworkIndexEntry>;

async function readArtworkIndex(): Promise<ArtworkIndex> {
  try {
    const indexCache = await caches.open(ARTWORK_INDEX_CACHE_NAME);
    const response = await indexCache.match(ARTWORK_INDEX_KEY);
    if (!response) return {};
    return (await response.json()) as ArtworkIndex;
  } catch {
    return {};
  }
}

async function writeArtworkIndex(index: ArtworkIndex): Promise<void> {
  const indexCache = await caches.open(ARTWORK_INDEX_CACHE_NAME);
  await indexCache.put(ARTWORK_INDEX_KEY, new Response(JSON.stringify(index)));
}

async function responseSize(response: Response): Promise<number> {
  const header = Number(response.headers.get('content-length') ?? 0);
  if (header > 0) return header;
  return (await response.clone().blob()).size;
}

async function putArtworkWithCap(url: string, response: Response): Promise<void> {
  const size = await responseSize(response);
  const cache = await caches.open(ARTWORK_CACHE_NAME);
  const index = await readArtworkIndex();
  const entries: CacheEntryInfo[] = Object.entries(index)
    .filter(([key]) => key !== url)
    .map(([key, value]) => ({ key, sizeBytes: value.size, lastUsedAt: value.lastUsedAt }));
  const plan = planLruEviction(entries, size, ARTWORK_CACHE_CAP_BYTES);
  for (const key of plan.evictKeys) {
    await cache.delete(key);
    delete index[key];
  }
  await cache.put(url, response);
  index[url] = { size, lastUsedAt: Date.now() };
  await writeArtworkIndex(index);
}

async function touchArtwork(url: string): Promise<void> {
  const index = await readArtworkIndex();
  const entry = index[url];
  if (!entry) return;
  entry.lastUsedAt = Date.now();
  await writeArtworkIndex(index);
}

async function staleWhileRevalidate(event: FetchEventLike, request: Request): Promise<Response> {
  const cache = await caches.open(ARTWORK_CACHE_NAME);
  const cached = await cache.match(request);
  const network = (async () => {
    const response = await fetch(request);
    if (response.ok) {
      event.waitUntil(putArtworkWithCap(request.url, response.clone()));
    }
    return response;
  })();
  if (cached) {
    event.waitUntil(touchArtwork(request.url));
    return cached;
  }
  return network;
}

/* ------------------------------------------------------------------ */
/* Lifecycle + fetch routing                                          */
/* ------------------------------------------------------------------ */

sw.addEventListener('install', ((event: ExtendableEventLike) => {
  event.waitUntil(sw.skipWaiting());
  event.waitUntil(precacheAll());
}) as never);

sw.addEventListener('activate', ((event: ExtendableEventLike) => {
  event.waitUntil(
    (async () => {
      await cleanupPrecache();
      await sw.clients.claim();
    })(),
  );
}) as never);

sw.addEventListener('fetch', ((event: FetchEventLike) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === sw.location.origin;

  // App-shell navigations: serve the precached index (SPA fallback).
  if (request.mode === 'navigate' && sameOrigin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PRECACHE);
        const key = precacheKeyFor('/index.html');
        const shell = key ? await cache.match(key) : undefined;
        return shell ?? fetch(request);
      })(),
    );
    return;
  }

  // Cloud artwork: stale-while-revalidate, byte-capped.
  if (isCloudArtworkUrl(request.url)) {
    event.respondWith(staleWhileRevalidate(event, request));
    return;
  }

  // Precached static assets: cache-first.
  if (sameOrigin && precacheKeyFor(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PRECACHE);
        const key = precacheKeyFor(url.pathname) as string;
        return (await cache.match(key)) ?? fetch(request);
      })(),
    );
  }
  // Everything else (audio streams, downloads, API) goes to the network.
}) as never);
