"""SQLite FTS5 index over the markdown vault.

Kuzu remains the graph store; SQLite is used only as a full-text sidecar. The
index is incremental (mtime+size), safe to rebuild at any time, and falls back
to LIKE if FTS5 is unavailable.
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
import threading
from pathlib import Path
from typing import Any

import httpx

MAX_DOCUMENTS = 5000


class SearchIndex:
    def __init__(self, db_path: str | Path, vault_path: str | Path) -> None:
        self.db_path = Path(db_path).expanduser()
        self.vault = Path(vault_path).expanduser()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.db_path, timeout=5, check_same_thread=False)
        con.row_factory = sqlite3.Row
        con.execute(
            "CREATE TABLE IF NOT EXISTS documents("
            "path TEXT PRIMARY KEY, mtime REAL, size INTEGER, entity_id TEXT, title TEXT, body TEXT)"
        )
        con.execute(
            "CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5("
            "path UNINDEXED, entity_id UNINDEXED, title, body)"
        )
        con.execute(
            "CREATE TABLE IF NOT EXISTS document_vectors("
            "path TEXT PRIMARY KEY, mtime REAL, vector TEXT)"
        )
        return con

    @staticmethod
    def _meta(text: str, fallback: str) -> tuple[str, str]:
        entity = ""
        title = ""
        match = re.search(r'^nekoscope_id:\s*"?(.+?)"?\s*$', text, re.MULTILINE)
        if match:
            entity = match.group(1).strip().strip('"')
        match = re.search(r'^name:\s*"?(.+?)"?\s*$', text, re.MULTILINE)
        if match:
            title = match.group(1).strip().strip('"')
        if not title:
            match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
            if match:
                title = match.group(1).strip()
        return entity, title or fallback

    def sync(self) -> int:
        if not self.vault.is_dir():
            return 0
        files = sorted(self.vault.rglob("*.md"))[:MAX_DOCUMENTS]
        with self._lock:
            con = self._connect()
            try:
                seen: set[str] = set()
                changed = 0
                for path in files:
                    relative = str(path.relative_to(self.vault))
                    seen.add(relative)
                    try:
                        stat = path.stat()
                        text = path.read_text(encoding="utf-8", errors="replace")
                    except OSError:
                        continue
                    row = con.execute(
                        "SELECT rowid, mtime, size FROM documents WHERE path = ?", (relative,)
                    ).fetchone()
                    if row and abs(float(row["mtime"]) - stat.st_mtime) < 0.001 and int(row["size"]) == stat.st_size:
                        continue
                    entity, title = self._meta(text, relative)
                    con.execute(
                        "INSERT INTO documents(path, mtime, size, entity_id, title, body) "
                        "VALUES(?, ?, ?, ?, ?, ?) "
                        "ON CONFLICT(path) DO UPDATE SET mtime=excluded.mtime, size=excluded.size, "
                        "entity_id=excluded.entity_id, title=excluded.title, body=excluded.body",
                        (relative, stat.st_mtime, stat.st_size, entity, title, text),
                    )
                    rowid = con.execute(
                        "SELECT rowid FROM documents WHERE path = ?", (relative,)
                    ).fetchone()["rowid"]
                    con.execute("DELETE FROM documents_fts WHERE rowid = ?", (rowid,))
                    con.execute(
                        "INSERT INTO documents_fts(rowid, path, entity_id, title, body) "
                        "VALUES(?, ?, ?, ?, ?)",
                        (rowid, relative, entity, title, text),
                    )
                    con.execute("DELETE FROM document_vectors WHERE path = ?", (relative,))
                    changed += 1
                for row in con.execute("SELECT path, rowid FROM documents").fetchall():
                    if row["path"] not in seen:
                        con.execute("DELETE FROM documents_fts WHERE rowid = ?", (row["rowid"],))
                        con.execute("DELETE FROM documents WHERE path = ?", (row["path"],))
                        con.execute("DELETE FROM document_vectors WHERE path = ?", (row["path"],))
                con.commit()
                return changed
            finally:
                con.close()

    def search(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        query = query.strip()
        if not query:
            return []
        self.sync()
        tokens = re.findall(r"[\w\-]{2,}", query, re.UNICODE)
        if not tokens:
            return []
        fts_query = " OR ".join(f'"{token}"' for token in tokens[:8])
        limit = max(1, min(int(limit), 100))
        with self._lock:
            con = self._connect()
            try:
                rows = con.execute(
                    "SELECT d.path, d.entity_id, d.title, "
                    "snippet(documents_fts, 3, '<b>', '</b>', '…', 14) AS snippet "
                    "FROM documents_fts JOIN documents d ON d.rowid = documents_fts.rowid "
                    "WHERE documents_fts MATCH ? ORDER BY rank LIMIT ?",
                    (fts_query, limit),
                ).fetchall()
            except sqlite3.Error:
                needle = f"%{query}%"
                rows = con.execute(
                    "SELECT path, entity_id, title, substr(body, 1, 240) AS snippet "
                    "FROM documents WHERE title LIKE ? OR body LIKE ? LIMIT ?",
                    (needle, needle, limit),
                ).fetchall()
            finally:
                con.close()
        return [
            {
                "path": row["path"],
                "relative_path": row["path"],
                "entity_id": row["entity_id"],
                "title": row["title"],
                "snippet": row["snippet"],
            }
            for row in rows
        ]

    @staticmethod
    def _embed(endpoint: str, model: str, text: str) -> list[float]:
        base = endpoint.rstrip("/")
        url = base + "/embeddings" if base.endswith("/v1") else base + "/v1/embeddings"
        response = httpx.post(
            url,
            json={"model": model, "input": text[:4000]},
            timeout=30.0,
        )
        response.raise_for_status()
        data = response.json().get("data") or []
        vector = data[0].get("embedding") if data else None
        if not isinstance(vector, list) or not vector:
            raise ValueError("embeddings endpoint returned no vector")
        return [float(value) for value in vector]

    @staticmethod
    def _cosine(a: list[float], b: list[float]) -> float:
        if not a or not b:
            return 0.0
        size = min(len(a), len(b))
        dot = sum(a[index] * b[index] for index in range(size))
        norm_a = math.sqrt(sum(value * value for value in a[:size]))
        norm_b = math.sqrt(sum(value * value for value in b[:size]))
        return dot / (norm_a * norm_b) if norm_a and norm_b else 0.0

    @staticmethod
    def _chunk(text: str, size: int = 600, limit: int = 8) -> list[str]:
        text = " ".join(text.split())
        return [text[index : index + size] for index in range(0, min(len(text), size * limit), size)] or [text]

    def semantic(
        self,
        query: str,
        endpoint: str,
        model: str,
        limit: int = 10,
    ) -> list[dict[str, Any]]:
        """Cosine search over locally cached chunk embeddings (RAG-lite)."""
        query = query.strip()
        if not query:
            return []
        self.sync()
        limit = max(1, min(int(limit), 50))
        query_vector = self._embed(endpoint, model, query)
        with self._lock:
            con = self._connect()
            try:
                rows = con.execute(
                    "SELECT d.path, d.mtime, d.entity_id, d.title, d.body, v.vector "
                    "FROM documents d LEFT JOIN document_vectors v ON v.path = d.path"
                ).fetchall()
                scored: list[tuple[float, sqlite3.Row, str]] = []
                for row in rows:
                    vectors: list[list[float]] | None = None
                    if row["vector"]:
                        try:
                            loaded = json.loads(row["vector"])
                            if loaded and isinstance(loaded[0], list):
                                vectors = loaded
                            elif loaded:
                                vectors = [loaded]
                        except (json.JSONDecodeError, TypeError):
                            vectors = None
                    if not vectors:
                        chunks = self._chunk(f"{row['title']}\n{row['body']}")
                        vectors = [self._embed(endpoint, model, chunk) for chunk in chunks]
                        con.execute(
                            "INSERT INTO document_vectors(path, mtime, vector) VALUES(?, ?, ?) "
                            "ON CONFLICT(path) DO UPDATE SET mtime=excluded.mtime, vector=excluded.vector",
                            (row["path"], row["mtime"], json.dumps(vectors)),
                        )
                    score = max((self._cosine(query_vector, vector) for vector in vectors), default=0.0)
                    scored.append((score, row, row["body"]))
                con.commit()
            finally:
                con.close()
        scored.sort(key=lambda item: item[0], reverse=True)
        results: list[dict[str, Any]] = []
        for score, row, body in scored[:limit]:
            text = " ".join(body.split())
            results.append(
                {
                    "path": row["path"],
                    "relative_path": row["path"],
                    "entity_id": row["entity_id"],
                    "title": row["title"],
                    "snippet": text[:240],
                    "score": round(score, 4),
                }
            )
        return results
