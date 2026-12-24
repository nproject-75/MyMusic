#!/usr/bin/env bash
# MyMusic V2 — one-command staging bootstrap (Supabase CLI).
#
#   BOOTSTRAP_CONFIRM_STAGING=1 \
#   SUPABASE_PROJECT_REF=<staging-ref> \
#   STAGING_ANON_KEY=<staging-anon-key> \
#   WEB_ORIGIN=https://<your-app-origin> \        # optional
#   ./scripts/bootstrap-staging.sh [--dry-run]
#
# What it does (idempotent — safe to re-run):
#   1. supabase link (staging ref only)
#   2. supabase db push            -> migrations 01–08 (buckets, RLS,
#                                     policies, FREE app_config seed)
#   3. supabase functions deploy playback-url
#   4. supabase secrets set ALLOWED_ORIGINS=<native shells + localhost
#      + $WEB_ORIGIN if given>   (native origins are also built into the
#      function; the secret mainly adds your deployed web origin)
#   5. Writes ./.env.local (git-ignored, chmod 600) from the ref/anon key
#      if missing, so web/Android/dev builds pick staging up.
#   6. Verifies via scripts/staging/verify.sql when DATABASE_URL is set
#      (expected: 2 private buckets, 45 policies, FREE app_config values,
#      authenticated cannot execute expire_stale_reservations), else
#      prints the expected values + SQL Editor fallback instruction.
#   7. Prints the exact Auth redirect-URL list to paste in the dashboard
#      (the CLI cannot set redirect URLs for a hosted project).
#
# Safety: refuses to run without BOOTSTRAP_CONFIRM_STAGING=1 (guards the
# production project), fails fast listing only MISSING VARIABLE NAMES,
# and never prints key values (dry-run redacts too). The service-role
# key is never read or needed here — the CLI manages it server-side.
set -euo pipefail
cd "$(dirname "$0")/.."

DRY_RUN=0
REF=""
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) REF="$arg" ;;
  esac
done
REF="${SUPABASE_PROJECT_REF:-$REF}"
ANON_KEY="${STAGING_ANON_KEY:-${SUPABASE_ANON_KEY:-}}"
WEB_ORIGIN="${WEB_ORIGIN:-}"
STAGING_URL="https://${REF:-}.supabase.co"

run() {
  if [ "$DRY_RUN" = "1" ]; then
    printf '[dry-run] %s\n' "$*"
  else
    printf '+ %s\n' "$1 $2"
    "$@"
  fi
}

missing=""
[ -n "$REF" ] || missing="$missing SUPABASE_PROJECT_REF"
[ -n "$ANON_KEY" ] || missing="$missing STAGING_ANON_KEY"
if [ -n "$missing" ]; then
  echo "missing required env:$missing" >&2
  echo "example: BOOTSTRAP_CONFIRM_STAGING=1 SUPABASE_PROJECT_REF=<staging-ref> STAGING_ANON_KEY=<staging-anon-key> $0" >&2
  exit 1
fi
if [ "$DRY_RUN" != "1" ] && [ "${BOOTSTRAP_CONFIRM_STAGING:-}" != "1" ]; then
  echo "refusing to run against a hosted project without BOOTSTRAP_CONFIRM_STAGING=1" >&2
  echo "(set it only when SUPABASE_PROJECT_REF is your STAGING project — never production)" >&2
  exit 1
fi
if [ "$DRY_RUN" != "1" ]; then
  command -v supabase >/dev/null 2>&1 || { echo "supabase CLI not found in PATH (see https://supabase.com/docs/guides/cli)" >&2; exit 1; }
fi

echo "== MyMusic staging bootstrap =="
echo "project ref : $REF"
echo "project URL : $STAGING_URL"
echo "anon key    : set (value hidden)"
if [ -n "$WEB_ORIGIN" ]; then echo "web origin  : $WEB_ORIGIN"; else echo "web origin  : (none — set WEB_ORIGIN to add your deployed web origin)"; fi
echo

run supabase link --project-ref "$REF"
run supabase db push
run supabase functions deploy playback-url

ALLOWED="https://tauri.localhost,http://tauri.localhost,capacitor://localhost,https://localhost,http://localhost:5173"
[ -n "$WEB_ORIGIN" ] && ALLOWED="$ALLOWED,$WEB_ORIGIN"
run supabase secrets set "ALLOWED_ORIGINS=$ALLOWED"

# .env.local for web/Android/dev builds (only create when missing).
if [ ! -f .env.local ]; then
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] would write .env.local (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY, chmod 600)"
  else
    ( umask 077; printf 'VITE_SUPABASE_URL=%s\nVITE_SUPABASE_ANON_KEY=%s\n' "$STAGING_URL" "$ANON_KEY" > .env.local )
    echo "wrote .env.local (git-ignored)"
  fi
else
  echo ".env.local already exists — leaving untouched"
fi

echo
echo "== Verify buckets / policies / app_config =="
echo "expected: buckets music+avatars private (52428800 / 2097152), 45 active policies,"
echo "          app_config personal=209715200 max_file=52428800 provider=1073741824, expire_stale EXECUTE=false for authenticated"
if [ -n "${DATABASE_URL:-}" ] && command -v psql >/dev/null 2>&1; then
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] psql \"\$DATABASE_URL\" -f scripts/staging/verify.sql"
  else
    psql "$DATABASE_URL" -f scripts/staging/verify.sql
  fi
else
  echo "SKIP automated SQL verify: set DATABASE_URL (staging connection string) or paste"
  echo "     scripts/staging/verify.sql into the staging SQL Editor."
fi

echo
echo "== Auth redirect URLs (Dashboard -> Authentication -> URL Configuration) =="
echo "Site URL: ${WEB_ORIGIN:-https://<your-app-origin>}"
cat <<'EOF'
http://localhost:5173/**
https://<your-app-origin>/**
https://tauri.localhost/update-password
http://tauri.localhost/update-password
capacitor://localhost/update-password
https://localhost/update-password
EOF

echo
echo "== Done. Next =="
echo "1. Run the pre-flight:  STAGING_URL=$STAGING_URL STAGING_ANON_KEY=<anon> ./scripts/verify-staging.sh"
echo "2. AppImage (Linux):    MYMUSIC_SUPABASE_URL=$STAGING_URL MYMUSIC_SUPABASE_ANON_KEY=<anon> ./MyMusic*.AppImage"
echo "   …or just open the app -> Settings -> enter the same two values on this device."
