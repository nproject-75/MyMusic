#!/usr/bin/env bash
# Runs the Phase 1 database security tests against a throwaway local
# PostgreSQL (via the `pgserver` pip package). No remote Supabase project
# is linked or touched. Creates a venv under /tmp on first use.
set -euo pipefail

cd "$(dirname "$0")/../.."

PY="${PYTHON:-python3}"
if ! "$PY" -c 'import pgserver, psycopg' 2>/dev/null; then
  VENV="${MYMUSIC_PGTEST_VENV:-/tmp/mymusic-pgtest-venv}"
  if [ ! -x "$VENV/bin/python" ]; then
    echo "Creating test venv at $VENV (installs pgserver + psycopg from PyPI)..." >&2
    "$PY" -m venv "$VENV"
    "$VENV/bin/pip" install -q "pgserver==0.1.4" "psycopg[binary]==3.3.11"
  fi
  PY="$VENV/bin/python"
fi

exec "$PY" tests/database/run_local_tests.py "$@"
