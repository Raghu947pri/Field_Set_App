#!/usr/bin/env bash
# VF-1 fab digital twin - local start script for Linux / macOS.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8000}"
if [ ! -d .venv ]; then
  echo "Creating Python virtual environment (.venv)..."
  python3 -m venv .venv
fi
. .venv/bin/activate
pip install --upgrade pip >/dev/null
pip install -e ".[postgres]"
if [ ! -f web/dist/index.html ]; then
  if command -v npm >/dev/null 2>&1; then
    echo "Building the web client..."
    (cd web && npm install && npm run build)
  else
    echo "WARNING: npm not found - the API will run, but the 3D web UI needs 'npm install && npm run build' in web/" >&2
  fi
fi
echo "Starting simulation (about 10 s warm-up) - open http://127.0.0.1:${PORT}"
exec python -m fabsim serve --port "$PORT" ${FABSIM_DATABASE_URL:+--db "$FABSIM_DATABASE_URL"} "$@"
