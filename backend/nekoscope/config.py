"""NekoScope runtime settings.

Everything personal (home dirs, disk paths, endpoints) is resolved at runtime.
The repository itself never contains machine-specific paths.
"""

from __future__ import annotations

import os
from pathlib import Path

APP_NAME = "NekoScope"
VERSION = "0.10.0"
TAGLINE = "живая карта агентской фермы"

_HOME = Path.home()


def _path_env(key: str, default: Path) -> Path:
    raw = os.environ.get(key, "").strip()
    return Path(raw).expanduser().resolve() if raw else default


# --- storage -----------------------------------------------------------------
DATA_DIR = _path_env("NEKOSCOPE_DATA_DIR", _HOME / ".local" / "share" / "nekoscope")
DB_PATH = _path_env("NEKOSCOPE_DB", DATA_DIR / "graph.kuzu")
WEB_DIR = _path_env("NEKOSCOPE_WEB_DIR", Path(__file__).resolve().parents[2] / "web")

# --- http --------------------------------------------------------------------
HOST = os.environ.get("NEKOSCOPE_HOST", "127.0.0.1")
PORT = int(os.environ.get("NEKOSCOPE_PORT", "8787"))
PUBLIC_URL = os.environ.get("NEKOSCOPE_URL", f"http://{HOST}:{PORT}")

# --- collectors --------------------------------------------------------------
REFRESH_SECONDS = max(1.0, float(os.environ.get("NEKOSCOPE_REFRESH", "5")))

HERMES_HOME = _path_env("HERMES_HOME", _HOME / ".hermes")
HERMES_SESSIONS_PER_PROFILE = int(os.environ.get("NEKOSCOPE_SESSIONS", "6"))

SYSTEMD_FILTER = os.environ.get(
    "NEKOSCOPE_SYSTEMD_FILTER",
    r"hermes|ciadpi|llama|vpn|nekoscope|antispam|byedpi|docker|redis|postgres|ollama",
)

LLAMA_PORTS = [
    int(p)
    for p in os.environ.get("NEKOSCOPE_LLAMA_PORTS", "8801,8804,8805").split(",")
    if p.strip()
]

# --- local AI ----------------------------------------------------------------
# OpenAI-compatible endpoints, tried in order. Defaults: fast secgemma first,
# then the bigger qwen4vk (slow on a 4 GB GPU, so it is the fallback).
LLM_ENDPOINTS = [
    u.strip().rstrip("/")
    for u in os.environ.get(
        "NEKOSCOPE_LLM_ENDPOINTS",
        "http://127.0.0.1:8801/v1,http://127.0.0.1:8805/v1",
    ).split(",")
    if u.strip()
]
LLM_MODEL = os.environ.get("NEKOSCOPE_LLM_MODEL", "").strip()
LLM_TIMEOUT = float(os.environ.get("NEKOSCOPE_LLM_TIMEOUT", "90"))

LOG_LEVEL = os.environ.get("NEKOSCOPE_LOG_LEVEL", "info")
