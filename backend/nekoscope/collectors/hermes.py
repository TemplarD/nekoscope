"""Hermes profiles collector.

Reads Hermes' own state (read-only!): profile config, gateway state, the
SQLite session store and cron execution counts. Secrets from .env are never
touched; only settings and aggregate facts are mapped.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml

from .. import config
from ..models import CollectResult, Edge, Node
from ..settings import get_store


def _profiles() -> list[tuple[str, Path]]:
    """Find every Hermes profile, including the one $HERMES_HOME points at.

    HERMES_HOME may be the root (~/.hermes) or a profile dir
    (~/.hermes/profiles/<name>). Both must work.
    """
    home = config.HERMES_HOME
    root = home.parent.parent if home.parent.name == "profiles" else home

    found: list[tuple[str, Path]] = []
    seen: set[Path] = set()

    def add(name: str, path: Path) -> None:
        resolved = path.resolve()
        if resolved not in seen and (path / "config.yaml").exists():
            seen.add(resolved)
            found.append((name, path))

    add("default", root)
    profiles_root = root / "profiles"
    if profiles_root.is_dir():
        for entry in sorted(profiles_root.iterdir()):
            if entry.is_dir():
                add(entry.name, entry)

    # A profile can live outside root/profiles (custom HERMES_HOME).
    if home.resolve() != root.resolve() and home.name not in {"profiles", ".hermes"}:
        add(home.name, home)

    return found


def _iso(ts: float | None) -> str:
    if not ts:
        return ""
    try:
        return datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat(timespec="seconds")
    except (OverflowError, ValueError, OSError):
        return ""


def _clean(text: Any, limit: int = 90) -> str:
    value = " ".join(str(text or "").split())
    return value[:limit] + ("…" if len(value) > limit else "")


def _load_yaml(path: Path) -> dict[str, Any]:
    try:
        data = yaml.safe_load(path.read_text(errors="replace"))
    except (OSError, yaml.YAMLError):
        return {}
    return data if isinstance(data, dict) else {}


def _sqlite_facts(state_db: Path, limit: int) -> dict[str, Any]:
    facts: dict[str, Any] = {"sessions": 0, "active": 0, "messages": 0, "rows": []}
    if not state_db.exists():
        return facts
    try:
        con = sqlite3.connect(f"file:{state_db}?mode=ro", uri=True, timeout=3)
        con.row_factory = sqlite3.Row
    except sqlite3.Error:
        return facts
    try:
        facts["sessions"] = con.execute("SELECT count(*) FROM sessions").fetchone()[0]
        facts["active"] = con.execute(
            "SELECT count(*) FROM sessions WHERE ended_at IS NULL "
            "AND coalesce(last_activity_at, started_at) > CAST(strftime('%s','now') AS REAL) - 3600"
        ).fetchone()[0]
        facts["messages"] = con.execute("SELECT count(*) FROM messages").fetchone()[0]
        rows = con.execute(
            """
            SELECT id, title, source, model, message_count, tool_call_count,
                   input_tokens, output_tokens, started_at, last_activity_at,
                   ended_at, billing_provider
            FROM sessions
            ORDER BY coalesce(last_activity_at, started_at) DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        facts["rows"] = [dict(row) for row in rows]
    except sqlite3.Error:
        pass
    finally:
        con.close()
    return facts


def _cron_count(cron_db: Path) -> int:
    if not cron_db.exists():
        return 0
    try:
        con = sqlite3.connect(f"file:{cron_db}?mode=ro", uri=True, timeout=2)
        try:
            return int(con.execute("SELECT count(*) FROM executions").fetchone()[0])
        finally:
            con.close()
    except sqlite3.Error:
        return 0


def _pid_alive(pid: Any) -> bool:
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, TypeError, ValueError):
        return False


def _port_from_url(url: str) -> int | None:
    match = re.search(r"127\.0\.0\.1:(\d{2,5})", url or "")
    return int(match.group(1)) if match else None


def _collect_profile(name: str, home: Path) -> tuple[list[Node], list[Edge], list[dict]]:
    nodes: list[Node] = []
    edges: list[Edge] = []
    errors: list[dict] = []

    harness_id = f"hermes:{name}"
    cfg = _load_yaml(home / "config.yaml")

    gateway: dict[str, Any] = {}
    gateway_file = home / "gateway_state.json"
    if gateway_file.exists():
        try:
            loaded = json.loads(gateway_file.read_text())
            gateway = loaded if isinstance(loaded, dict) else {}
        except (OSError, json.JSONDecodeError):
            gateway = {}

    state = str(gateway.get("gateway_state") or "unknown")
    platforms = gateway.get("platforms") or {}
    platform_states = {
        key: (value or {}).get("state") if isinstance(value, dict) else str(value)
        for key, value in platforms.items()
    }
    gateway_pid = gateway.get("pid")

    facts = _sqlite_facts(
        home / "state.db", get_store().current().collectors.sessions_per_profile
    )
    if not (home / "state.db").exists():
        errors.append({"collector": "hermes", "error": f"{name}: state.db не найден"})

    nodes.append(
        Node(
            id=harness_id,
            kind="harness",
            name=f"Hermes · {name}",
            status=state,
            summary=f"{facts['active']} активных сессий · gateway {state}",
            props={
                "profile": name,
                "home": str(home),
                "gateway_state": state,
                "gateway_pid": gateway_pid,
                "pid_alive": _pid_alive(gateway_pid),
                "code_version": gateway.get("code_version", ""),
                "platforms": platform_states,
                "sessions_total": facts["sessions"],
                "sessions_active": facts["active"],
                "messages_total": facts["messages"],
                "cron_executions": _cron_count(home / "cron" / "executions.db"),
                "default_model": str(cfg.get("model") or ""),
            },
        )
    )

    # Configured providers (names + base URLs only; secrets live in .env).
    providers = cfg.get("providers") or {}
    if isinstance(providers, dict):
        for provider_name, provider_cfg in list(providers.items())[:12]:
            if not isinstance(provider_cfg, dict):
                continue
            provider_id = f"provider:hermes:{name}:{provider_name}"
            base_url = str(provider_cfg.get("base_url") or provider_cfg.get("baseUrl") or "")
            nodes.append(
                Node(
                    id=provider_id,
                    kind="provider",
                    name=provider_name,
                    status="configured",
                    summary=base_url,
                    props={
                        "profile": name,
                        "base_url": base_url,
                        "api_mode": str(provider_cfg.get("api_mode") or ""),
                    },
                )
            )
            edges.append(Edge(source=harness_id, target=provider_id, kind="uses"))
            port = _port_from_url(base_url)
            if port in config.LLAMA_PORTS:
                edges.append(
                    Edge(source=provider_id, target=f"llm:{port}", kind="resolves-to")
                )

    # Recent sessions become first-class nodes.
    now = time.time()
    for row in facts["rows"]:
        session_id = f"session:{name}:{row.get('id')}"
        last_activity = row.get("last_activity_at") or row.get("started_at") or 0
        fresh = bool(last_activity) and (now - float(last_activity)) < 3600
        if row.get("ended_at") is not None:
            status = "ended"
        else:
            status = "active" if fresh else "idle"
        title = _clean(row.get("title") or row.get("id"), 70)
        nodes.append(
            Node(
                id=session_id,
                kind="session",
                name=title or "untitled session",
                status=status,
                summary=_clean(row.get("source") or "", 40),
                props={
                    "session_id": row.get("id"),
                    "profile": name,
                    "source": row.get("source"),
                    "model": row.get("model"),
                    "messages": row.get("message_count"),
                    "tool_calls": row.get("tool_call_count"),
                    "tokens_in": row.get("input_tokens"),
                    "tokens_out": row.get("output_tokens"),
                    "started_at": _iso(row.get("started_at")),
                    "last_activity_at": _iso(row.get("last_activity_at")),
                    "billing_provider": row.get("billing_provider"),
                },
            )
        )
        edges.append(Edge(source=harness_id, target=session_id, kind="spawns"))

        model_name = str(row.get("model") or "")
        if model_name:
            short = model_name.replace("\\", "/").split("/")[-1]
            model_id = f"model:{short}"
            nodes.append(
                Node(
                    id=model_id,
                    kind="model",
                    name=short,
                    status="in-use",
                    summary=model_name[:80],
                    props={"model_id": model_name},
                )
            )
            edges.append(Edge(source=session_id, target=model_id, kind="uses"))

    return nodes, edges, errors


def collect() -> CollectResult:
    nodes: list[Node] = []
    edges: list[Edge] = []
    errors: list[dict] = []
    allowed = get_store().current().collectors.hermes_profiles
    for name, home in _profiles():
        if allowed and name not in allowed:
            continue
        try:
            p_nodes, p_edges, p_errors = _collect_profile(name, home)
        except Exception as exc:  # isolate one broken profile
            errors.append(
                {"collector": "hermes", "error": f"{name}: {type(exc).__name__}: {exc}"}
            )
            continue
        nodes.extend(p_nodes)
        edges.extend(p_edges)
        errors.extend(p_errors)
    return CollectResult(nodes=nodes, edges=edges, errors=errors)
