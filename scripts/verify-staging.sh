#!/usr/bin/env bash
# MyMusic V2 — staging pre-flight checks (non-mutating).
# Verifies local prerequisites for docs/v2/staging-checklist.md §A.
# Optionally probes the deployed playback-url function when
# STAGING_URL + STAGING_ANON_KEY are exported (values are never printed).
set -u
cd "$(dirname "$0")/.."
fail=0
ok() { printf 'ok   %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1"; fail=1; }

# 1. Migration files 01..07 present in order.
expected="
20261223120001_profiles_and_groups.sql
20261223120002_tracks_and_sharing.sql
20261223120003_favorites_and_listening_history.sql
20261223120004_app_config_and_quotas.sql
20261223120005_private_music_bucket.sql
20261223120006_friends_and_sharing.sql
20261223120007_revoke_expire_stale_reservations.sql
20261223120008_delete_my_account.sql
"
for f in $expected; do
  if [ -f "supabase/migrations/$f" ]; then ok "migration $f"; else bad "missing migration $f"; fi
done

# 2. config.toml must stay unlinked (no hosted project_ref).
if grep -Eq 'project_ref|^[[:space:]]*ref[[:space:]]*=' supabase/config.toml; then
  bad "supabase/config.toml contains a hosted project ref (must stay unlinked)"
else
  ok "supabase/config.toml has no hosted project_ref"
fi

# 3. .env.local presence + required keys (names only, values not printed).
if [ -f .env.local ]; then
  ok ".env.local exists"
  for k in VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY; do
    if grep -Eq "^$k=.+" .env.local; then ok "$k set"; else bad "$k missing/empty in .env.local"; fi
  done
  if grep -Eq "SERVICE_ROLE" .env.local; then
    bad ".env.local mentions SERVICE_ROLE — service-role keys must never be in frontend env"
  else
    ok "no service-role key in .env.local"
  fi
else
  bad ".env.local missing — copy .env.example and fill STAGING values (see architecture §7)"
fi

# 4. Optional: probe deployed Edge Function CORS/auth behaviour.
if [ -n "${STAGING_URL:-}" ] && [ -n "${STAGING_ANON_KEY:-}" ]; then
  origin="${ALLOWED_ORIGIN:-https://evil.example.invalid}"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS \
    -H "Origin: $origin" -H "Access-Control-Request-Method: POST" \
    "$STAGING_URL/functions/v1/playback-url" || echo 000)
  echo "info playback-url OPTIONS from $origin -> HTTP $code (expect 200; check ACAO header manually for allowlist echo)"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    -H "apikey: $STAGING_ANON_KEY" -H "Content-Type: application/json" \
    -d '{"trackId":"11111111-1111-1111-1111-111111111111"}' \
    "$STAGING_URL/functions/v1/playback-url" || echo 000)
  if [ "$code" = "401" ]; then ok "playback-url rejects missing bearer token (401)"; else bad "playback-url no-token probe expected 401, got $code"; fi
else
  echo "info STAGING_URL/STAGING_ANON_KEY not exported — skipping live function probe"
fi

if [ "$fail" -eq 0 ]; then echo "staging pre-flight: PASS"; else echo "staging pre-flight: FAIL (fix items above)"; exit 1; fi
