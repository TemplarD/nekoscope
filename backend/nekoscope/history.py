"""Small SQLite event history for status/summary changes.

Collectors refresh every few seconds; storing every snapshot would be noise.
Only created entities and real status/summary changes are appended.
"""

from __future__ import annotations

import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Iterable

from .models import Node


class HistoryStore:
    def __init__(self, path: str | Path, max_rows: int = 20_000) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.max_rows = max_rows
        self._lock = threading.Lock()
        self._db = sqlite3.connect(str(self.path), check_same_thread=False)
        self._db.execute(
            """
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                node_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                status TEXT NOT NULL,
                event TEXT NOT NULL,
                detail TEXT NOT NULL
            )
            """
        )
        self._db.execute("CREATE INDEX IF NOT EXISTS idx_events_node ON events(node_id, ts)")
        self._db.commit()

    def count(self) -> int:
        with self._lock:
            return int(self._db.execute("SELECT count(*) FROM events").fetchone()[0])

    def seed(self, nodes: Iterable[Node]) -> int:
        """Give a fresh history DB a baseline so the timeline is not empty."""
        if self.count():
            return 0
        now = time.time()
        rows = [
            (now, node.id, node.kind, node.name[:200], node.status or "", "observed", "текущее состояние")
            for node in nodes
        ]
        if not rows:
            return 0
        with self._lock:
            self._db.executemany(
                "INSERT INTO events (ts, node_id, kind, name, status, event, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
            self._db.commit()
        return len(rows)

    def record(self, before: dict[str, dict[str, Any]], nodes: Iterable[Node]) -> int:
        now = time.time()
        rows: list[tuple[Any, ...]] = []
        for node in nodes:
            previous = before.get(node.id)
            if previous is None:
                event, detail = "created", "появился"
            elif str(previous.get("status", "")) != str(node.status or ""):
                event = "status"
                detail = f"{previous.get('status', '') or '—'} → {node.status or '—'}"
            elif str(previous.get("summary", "")) != str(node.summary or ""):
                event, detail = "summary", "изменилось описание"
            else:
                continue
            rows.append(
                (
                    now,
                    node.id,
                    node.kind,
                    node.name[:200],
                    node.status or "",
                    event,
                    detail[:500],
                )
            )
        if not rows:
            return 0
        with self._lock:
            self._db.executemany(
                "INSERT INTO events (ts, node_id, kind, name, status, event, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
            self._db.execute(
                "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
                (self.max_rows,),
            )
            self._db.commit()
        return len(rows)

    def list(self, node_id: str = "", limit: int = 100) -> list[dict[str, Any]]:
        limit = max(1, min(int(limit), 500))
        query = "SELECT ts, node_id, kind, name, status, event, detail FROM events"
        params: list[Any] = []
        if node_id:
            query += " WHERE node_id = ?"
            params.append(node_id)
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)
        with self._lock:
            rows = self._db.execute(query, params).fetchall()
        return [
            {
                "ts": row[0],
                "node_id": row[1],
                "kind": row[2],
                "name": row[3],
                "status": row[4],
                "event": row[5],
                "detail": row[6],
            }
            for row in rows
        ]

    def series(self, node_id: str, hours: int = 24) -> list[dict[str, Any]]:
        hours = max(1, min(int(hours), 24 * 30))
        since = time.time() - hours * 3600
        with self._lock:
            rows = self._db.execute(
                """
                SELECT CAST(ts / 3600 AS INTEGER) AS bucket, count(*)
                FROM events
                WHERE node_id = ? AND ts >= ?
                GROUP BY bucket ORDER BY bucket
                """,
                (node_id, since),
            ).fetchall()
        return [{"hour": int(row[0]), "count": int(row[1])} for row in rows]
