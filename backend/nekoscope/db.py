"""Kuzu-backed property graph store for NekoScope.

Why Kuzu: embedded (no server, no Docker), columnar and fast, real property
graph with Cypher, MIT licensed, pip-installable wheels. One process owns the
database file, so every reader/writer in the app goes through this wrapper.

Schema is intentionally generic: one `Entity` node table and one `Link`
relation table, with `kind` carrying the semantics. This keeps the graph
extensible while the domain model is still taking shape.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Iterable

import kuzu

from .models import Edge, Node

SCHEMA: tuple[str, ...] = (
    """
    CREATE NODE TABLE IF NOT EXISTS Entity(
        id STRING PRIMARY KEY,
        kind STRING,
        name STRING,
        status STRING,
        summary STRING,
        props STRING,
        updated_at STRING
    )
    """,
    """
    CREATE REL TABLE IF NOT EXISTS Link(
        FROM Entity TO Entity,
        kind STRING,
        props STRING
    )
    """,
)


class GraphDB:
    """Thread-safe wrapper around a single Kuzu connection."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        if self.path.parent and str(self.path.parent) != "":
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self._db = kuzu.Database(str(self.path))
        self._conn = kuzu.Connection(self._db)
        self._lock = threading.RLock()
        with self._lock:
            for stmt in SCHEMA:
                self._conn.execute(stmt)

    # -- writes ---------------------------------------------------------------

    def upsert_many(self, nodes: Iterable[Node], edges: Iterable[Edge]) -> None:
        """Upsert a batch: all nodes first, then all relations."""
        with self._lock:
            for node in nodes:
                self._conn.execute(
                    """
                    MERGE (e:Entity {id: $id})
                    SET e.kind = $kind,
                        e.name = $name,
                        e.status = $status,
                        e.summary = $summary,
                        e.props = $props,
                        e.updated_at = $ts
                    """,
                    {
                        "id": node.id,
                        "kind": node.kind,
                        "name": node.name,
                        "status": node.status or "",
                        "summary": node.summary or "",
                        "props": json.dumps(node.props or {}, ensure_ascii=False),
                        "ts": _now_iso(),
                    },
                )
            for edge in edges:
                self._conn.execute(
                    """
                    MATCH (a:Entity {id: $src}), (b:Entity {id: $dst})
                    MERGE (a)-[r:Link {kind: $kind}]->(b)
                    SET r.props = $props
                    """,
                    {
                        "src": edge.source,
                        "dst": edge.target,
                        "kind": edge.kind,
                        "props": json.dumps(edge.props or {}, ensure_ascii=False),
                    },
                )

    # -- links ----------------------------------------------------------------

    def unlink(self, source: str, target: str, kind: str | None = None) -> None:
        query = "MATCH (a:Entity {id: $src})-[r:Link]->(b:Entity {id: $dst})"
        params: dict[str, Any] = {"src": source, "dst": target}
        if kind is not None:
            query += " WHERE r.kind = $kind"
            params["kind"] = kind
        query += " DELETE r"
        with self._lock:
            self._conn.execute(query, params)

    def delete_entity(self, entity_id: str) -> None:
        """Delete an entity and every relation touching it."""
        with self._lock:
            self._conn.execute(
                "MATCH (e:Entity {id: $id})-[r:Link]->() DELETE r", {"id": entity_id}
            )
            self._conn.execute(
                "MATCH ()-[r:Link]->(e:Entity {id: $id}) DELETE r", {"id": entity_id}
            )
            self._conn.execute("MATCH (e:Entity {id: $id}) DELETE e", {"id": entity_id})

    def refresh_session_statuses(self, max_age_seconds: float = 3600.0) -> int:
        """Demote stale `active` sessions that fell out of the collector window.

        Collectors only upsert the latest N sessions per profile. A session that
        was active yesterday stays in the graph with `active` unless something
        explicitly ages it out. This pass makes status match the last activity.
        """
        from datetime import datetime, timezone

        snapshot = self.snapshot()
        now = datetime.now(timezone.utc)
        updates: list[Node] = []
        for node in snapshot["nodes"]:
            if node["kind"] != "session" or node["status"] != "active":
                continue
            props = dict(node.get("props") or {})
            raw = props.get("last_activity_at") or props.get("started_at")
            if not raw:
                continue
            try:
                parsed = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            except ValueError:
                continue
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            age = (now - parsed).total_seconds()
            if age <= max_age_seconds:
                continue
            props["stale"] = True
            props["stale_reason"] = f"нет активности {int(age // 60)} мин"
            updates.append(
                Node(
                    id=node["id"],
                    kind=node["kind"],
                    name=node["name"],
                    status="idle",
                    summary=node.get("summary") or "",
                    props=props,
                )
            )
        if updates:
            self.upsert_many(updates, [])
        return len(updates)

    # -- reads ----------------------------------------------------------------

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            nodes: list[dict[str, Any]] = []
            result = self._conn.execute(
                "MATCH (e:Entity) RETURN e.id, e.kind, e.name, e.status, e.summary, e.props"
            )
            while result.has_next():
                node_id, kind, name, status, summary, props = result.get_next()
                nodes.append(
                    {
                        "id": node_id,
                        "kind": kind,
                        "name": name,
                        "status": status,
                        "summary": summary,
                        "props": _loads(props),
                    }
                )
            edges: list[dict[str, Any]] = []
            result = self._conn.execute(
                "MATCH (a:Entity)-[r:Link]->(b:Entity) "
                "RETURN a.id, b.id, r.kind, r.props"
            )
            while result.has_next():
                src, dst, kind, props = result.get_next()
                edges.append(
                    {
                        "source": src,
                        "target": dst,
                        "kind": kind,
                        "props": _loads(props),
                    }
                )
        nodes.sort(key=lambda n: (n["kind"], n["name"].lower()))
        edges.sort(key=lambda e: (e["kind"], e["source"], e["target"]))
        return {"nodes": nodes, "edges": edges, "generated_at": _now_iso(), "count": len(nodes)}

    def entity(self, entity_id: str) -> dict[str, Any] | None:
        with self._lock:
            result = self._conn.execute(
                "MATCH (e:Entity {id: $id}) "
                "RETURN e.id, e.kind, e.name, e.status, e.summary, e.props, e.updated_at",
                {"id": entity_id},
            )
            if not result.has_next():
                return None
            node_id, kind, name, status, summary, props, updated_at = result.get_next()
        return {
            "id": node_id,
            "kind": kind,
            "name": name,
            "status": status,
            "summary": summary,
            "props": _loads(props),
            "updated_at": updated_at,
        }

    def neighbors(self, entity_id: str) -> dict[str, list[dict[str, Any]]]:
        outgoing: list[dict[str, Any]] = []
        incoming: list[dict[str, Any]] = []
        with self._lock:
            result = self._conn.execute(
                "MATCH (e:Entity {id: $id})-[r:Link]->(n:Entity) "
                "RETURN n.id, n.kind, n.name, n.status, r.kind",
                {"id": entity_id},
            )
            while result.has_next():
                node_id, kind, name, status, rel = result.get_next()
                outgoing.append(
                    {"id": node_id, "kind": kind, "name": name, "status": status, "edge": rel}
                )
            result = self._conn.execute(
                "MATCH (e:Entity {id: $id})<-[r:Link]-(n:Entity) "
                "RETURN n.id, n.kind, n.name, n.status, r.kind",
                {"id": entity_id},
            )
            while result.has_next():
                node_id, kind, name, status, rel = result.get_next()
                incoming.append(
                    {"id": node_id, "kind": kind, "name": name, "status": status, "edge": rel}
                )
        return {"out": outgoing, "in": incoming}

    def stats(self) -> dict[str, Any]:
        snap = self.snapshot()
        kinds: dict[str, int] = {}
        statuses: dict[str, int] = {}
        for node in snap["nodes"]:
            kinds[node["kind"]] = kinds.get(node["kind"], 0) + 1
            key = f'{node["kind"]}:{node["status"] or "unknown"}'
            statuses[key] = statuses.get(key, 0) + 1
        return {
            "nodes": len(snap["nodes"]),
            "edges": len(snap["edges"]),
            "kinds": kinds,
            "statuses": statuses,
            "generated_at": snap["generated_at"],
            "db_path": str(self.path),
        }


def _loads(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        value = json.loads(raw)
        return value if isinstance(value, dict) else {"value": value}
    except json.JSONDecodeError:
        return {"raw": raw}


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")
