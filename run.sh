#!/usr/bin/env bash
# Frame Advantage launcher — no dependencies to install.
set -euo pipefail
cd "$(dirname "$0")"

PYTHON_BIN="${PYTHON:-python3}"
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python 3.9+ is required. Install it from https://www.python.org/downloads/ and run this again."
  exit 1
fi

exec "$PYTHON_BIN" app.py "$@"
