#!/usr/bin/env bash
# NekoScope dev launcher: venv + editable install + server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PYTHON="${PYTHON:-python3.12}"

if [ ! -x .venv/bin/nekoscope ]; then
  echo "→ создаю venv и ставлю зависимости…"
  "$PYTHON" -m venv .venv
  .venv/bin/pip install --no-cache-dir -e "backend[dev]"
fi

exec .venv/bin/nekoscope
