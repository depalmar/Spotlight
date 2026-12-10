#!/usr/bin/env bash
# Start Spotlight for local use: API (:8001) + React dashboard (:5173).
# Press Ctrl+C to stop both.  Usage:  bash scripts/start.sh
set -uo pipefail
cd "$(dirname "$0")/.."

# Pick a Python interpreter. Prefer a project venv, then `python3` (Ubuntu/WSL
# usually ships only `python3`, not `python`), then `python`.
if [ -x .venv/bin/python ]; then
  PY=".venv/bin/python"
else
  PY="$(command -v python3 || command -v python || true)"
fi
if [ -z "${PY:-}" ]; then
  echo "Error: Python not found. Install Python 3.10+ (e.g. 'sudo apt install python3')," >&2
  echo "       or create a venv: python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt" >&2
  exit 1
fi

cleanup() { echo; echo "Stopping Spotlight..."; kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

echo "→ API:       http://localhost:8001"
"$PY" -m uvicorn api:app --host 127.0.0.1 --port 8001 --no-proxy-headers &

if [ -d frontend/node_modules ]; then
  echo "→ Dashboard: http://localhost:5173  (React)"
  ( cd frontend && npm run dev ) &
else
  echo "frontend/node_modules not found — run 'cd frontend && npm install' to use the React UI."
  echo "→ Dashboard: http://localhost:8501  (Streamlit fallback)"
  "$PY" -m streamlit run app.py --server.port 8501 --server.address "${STREAMLIT_HOST:-127.0.0.1}" --server.headless true &
fi

echo "(Ctrl+C to stop)"
wait
