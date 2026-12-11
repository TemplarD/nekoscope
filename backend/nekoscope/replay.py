"""Read-only session replay from Hermes' SQLite state.db.

The replay reads messages for one session and returns compact rows for the UI.
It never writes and never touches .env / prompts.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from . import config
from .db import GraphDB


def _profile_home(profile: str) -> Path | None:
    home = config.HERMES_HOME
    root = home.parent.parent if home.parent.name == "profiles" else home
    if profile == "default":
        return root
    path = root / "profiles" / profile
    return path if path.exists() else None


def _clean(text: Any, limit: int = 4000) -> str:
    value = str(text or "")
    return value[:limit] + ("…" if len(value) > limit else "")


def _tool_names(raw: Any) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except json.JSONDecodeError:
        return []
    names: list[str] = []
    if isinstance(data, list):
        for item in data[:20]:
            if isinstance(item, dict):
                name = item.get("name") or item.get("function", {}).get("name")
                if name:
                    names.append(str(name))
    return names


class SessionReplay:
    def __init__(self, db: GraphDB) -> None:
        self.db = db

    def messages(self, entity_id: str, limit: int = 200) -> dict[str, Any]:
        entity = self.db.entity(entity_id)
        if entity is None:
            raise KeyError(entity_id)
        props = entity.get("props") or {}
        profile = str(props.get("profile") or "default")
        session_id = str(props.get("session_id") or "")
        if not session_id:
            raise KeyError(entity_id)
        home = _profile_home(profile)
        if home is None:
            raise FileNotFoundError(f"profile not found: {profile}")
        state_db = home / "state.db"
        if not state_db.exists():
            raise FileNotFoundError(str(state_db))

        limit = max(1, min(int(limit), 500))
        con = sqlite3.connect(f"file:{state_db}?mode=ro", uri=True, timeout=3)
        con.row_factory = sqlite3.Row
        try:
            rows = con.execute(
                """
                SELECT role, content, tool_name, tool_calls, timestamp, token_count,
                       reasoning_content, finish_reason
                FROM messages
                WHERE session_id = ?
                ORDER BY timestamp ASC, id ASC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
        finally:
            con.close()

        messages = []
        for row in rows:
            messages.append(
                {
                    "role": row["role"],
                    "content": _clean(row["content"]),
                    "tool_name": row["tool_name"] or "",
                    "tools": _tool_names(row["tool_calls"]),
                    "ts": row["timestamp"],
                    "tokens": row["token_count"] or 0,
                    "finish_reason": row["finish_reason"] or "",
                    "has_reasoning": bool(row["reasoning_content"]),
                }
            )
        return {
            "entity_id": entity_id,
            "profile": profile,
            "session_id": session_id,
            "title": entity.get("name", ""),
            "status": entity.get("status", ""),
            "count": len(messages),
            "messages": messages,
        }
