#!/usr/bin/env bash
# Launch the downloaded MyMusic AppImage in Cloud V2 mode (Linux).
#
# Usage:
#   ./scripts/run-appimage-v2.sh [path-to-AppImage]
#   MYMUSIC_SUPABASE_URL=... MYMUSIC_SUPABASE_ANON_KEY=... ./scripts/run-appimage-v2.sh
#
# Values come from the environment, falling back to VITE_SUPABASE_* in
# ./.env.local. The anon key is never printed. Without either source the
# script refuses to launch (rather than silently booting Offline V1) —
# build-time-baked CI artifacts with repo Variables set don't need this.
set -euo pipefail
cd "$(dirname "$0")/.."

APPIMAGE="${1:-}"
if [ -z "$APPIMAGE" ]; then
  APPIMAGE="$(ls -t "$HOME"/Downloads/MyMusic*.AppImage "$HOME"/MyMusic*.AppImage ./MyMusic*.AppImage 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$APPIMAGE" ] || [ ! -f "$APPIMAGE" ]; then
  echo "MyMusic AppImage not found. Pass its path: $0 /path/to/MyMusic_x64.AppImage" >&2
  exit 1
fi

# Optional: pick up VITE_SUPABASE_* from .env.local (values stay unprinted).
if [ -f .env.local ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.local
  set +a
fi
MYMUSIC_SUPABASE_URL="${MYMUSIC_SUPABASE_URL:-${VITE_SUPABASE_URL:-}}"
MYMUSIC_SUPABASE_ANON_KEY="${MYMUSIC_SUPABASE_ANON_KEY:-${VITE_SUPABASE_ANON_KEY:-}}"

if [ -z "$MYMUSIC_SUPABASE_URL" ]; then
  echo "MYMUSIC_SUPABASE_URL is not set (env or .env.local VITE_SUPABASE_URL)." >&2
  echo "Example: MYMUSIC_SUPABASE_URL=https://<staging-ref>.supabase.co MYMUSIC_SUPABASE_ANON_KEY=<staging-anon-key> $0" >&2
  exit 1
fi
if [ -z "$MYMUSIC_SUPABASE_ANON_KEY" ]; then
  echo "MYMUSIC_SUPABASE_ANON_KEY is not set (env or .env.local VITE_SUPABASE_ANON_KEY)." >&2
  exit 1
fi

echo "Launching $APPIMAGE in Cloud V2 mode (sidebar badge should read 'Cloud V2 Mode')."
exec env MYMUSIC_SUPABASE_URL="$MYMUSIC_SUPABASE_URL" MYMUSIC_SUPABASE_ANON_KEY="$MYMUSIC_SUPABASE_ANON_KEY" "$APPIMAGE"
