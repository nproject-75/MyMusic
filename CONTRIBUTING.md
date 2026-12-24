# Contributing to MyMusic

Thanks for helping out. MyMusic is a local-first PWA (React 18 + TypeScript
strict + Vite 7) with an optional Supabase-backed shared cloud catalogue.
This guide covers local development, the test suite, and the conventions
that keep the security model intact.

## Development setup

```bash
npm ci
npm run dev        # Vite dev server on http://localhost:5173
```

Requirements: Node **20.19+ or 22.12+** (Node 22 recommended; CI uses 22).

You do **not** need a Supabase project to develop or test. Without env vars
the app runs fully local, and every test mocks Supabase — CI never touches
real credentials.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server (binds `0.0.0.0`) |
| `npm run typecheck` | `tsc -b` — app, node (vite.config), and service-worker projects (strict) |
| `npm test` | Vitest suite (unit + UI, fake-indexeddb, mocked Supabase) |
| `npm run build` | Production build incl. `injectManifest` service worker + precache |
| `npm run preview` | Serve the production build locally |

Run typecheck + tests + build before opening a PR; CI runs the same three
steps (plus build-artifact checks and the PostgreSQL RLS proof).

## Cloud / RLS behavioural tests (Python)

```bash
python3 -m venv /tmp/pgtest-venv
/tmp/pgtest-venv/bin/pip install pgserver "psycopg[binary]"
/tmp/pgtest-venv/bin/python tests/database/test_cloud_rls.py
```

This spins up a throwaway local PostgreSQL, applies
`supabase/migrations/0001_init.sql`, and proves the anon / non-owner /
owner permission matrix against the real schema. It is credential-free.

## Conventions

- **Conventional commits** (`feat:`, `fix:`, `docs:`, `test:`, `chore:`…),
  imperative subject lines. One concern per commit where practical.
- **No service-role keys, ever.** Client code uses the anon key only; the
  security boundary is Row Level Security (`app_metadata.role = 'owner'`
  in `supabase/migrations/0001_init.sql`). If you touch RLS, update
  `tests/rls-invariants.test.ts` and `tests/database/test_cloud_rls.py`.
- **Tests mock Supabase.** Follow the existing patterns (`vi.mock` of
  `src/lib/supabase`, fake `CloudContextValue`s, stubbed `fetch`/`caches`)
  — tests must pass with no network and no secrets.
- **Local data first.** Visitor imports, likes and playlists for cloud
  songs stay in device IndexedDB; never write visitor data to the cloud
  project. Cloud failures must degrade to banners/toasts, never break the
  local library (keep new cloud sections inside `ErrorBoundary`).
- **Strict TypeScript.** No `any` escapes without a comment explaining
  why; the service worker (`src/sw.ts`) compiles under WebWorker libs —
  keep it free of DOM-only APIs and keep `self.__WB_MANIFEST` literal so
  `injectManifest` can find the injection point.
- **Accessibility.** Icon-only buttons need `aria-label`s; interactive
  elements need visible focus states; menus should be keyboard navigable.

## Pull requests

1. Branch from `main`, keep the diff scoped (no unrelated refactors mixed in).
2. `npm run typecheck && npm test && npm run build` all green.
3. Describe behaviour changes and any staging/manual verification needed.
   Note: the long-running hybrid-cloud PR is merged only after staging
   sign-off — flag anything that needs a live-project check.

## Reporting bugs

Include the browser + OS, whether cloud mode is configured, and what you
expected vs. saw. For cloud errors, the exact toast/banner text helps —
raw Supabase errors are intentionally mapped to human-readable messages.
