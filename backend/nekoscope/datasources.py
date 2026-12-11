"""Data sources — declared URLs, files and API endpoints with health checks."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import httpx

from .db import GraphDB
from .groups import slugify
from .models import Node

SOURCE_KIND = "datasource"
TYPES = {"url", "file", "api"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class DatasourceService:
    def __init__(self, db: GraphDB) -> None:
        self.db = db

    @staticmethod
    def _record(node: dict[str, Any]) -> dict[str, Any]:
        props = node.get("props") or {}
        return {
            "id": node["id"],
            "name": node["name"],
            "status": node["status"],
            "summary": node["summary"],
            "props": props,
            "type": props.get("type", ""),
            "target": props.get("target", ""),
            "last_checked": props.get("last_checked", ""),
        }

    def list(self, q: str = "") -> list[dict[str, Any]]:
        needle = q.strip().lower()
        rows = [
            self._record(node)
            for node in self.db.snapshot()["nodes"]
            if node["kind"] == SOURCE_KIND
            and (not needle or needle in f"{node['name']} {node.get('summary', '')}".lower())
        ]
        rows.sort(key=lambda item: item["name"].lower())
        return rows

    def get(self, source_id: str) -> dict[str, Any] | None:
        node = self.db.entity(source_id)
        if node is None or node["kind"] != SOURCE_KIND:
            return None
        return self._record(node)

    def create(
        self,
        name: str,
        source_type: str,
        target: str,
        tags: Iterable[str] = (),
    ) -> dict[str, Any]:
        clean_name = name.strip()
        clean_target = target.strip()
        if not clean_name or not clean_target:
            raise ValueError("нужны имя и адрес/путь источника")
        source_type = source_type if source_type in TYPES else "url"
        snapshot = self.db.snapshot()
        ids = {node["id"] for node in snapshot["nodes"]}
        base = f"{SOURCE_KIND}:{slugify(clean_name, 'source')}"
        source_id = base
        suffix = 2
        while source_id in ids:
            source_id = f"{base}-{suffix}"
            suffix += 1
        props = {
            "type": source_type,
            "target": clean_target,
            "tags": [tag.strip() for tag in tags if str(tag).strip()],
            "created_at": _now(),
            "last_checked": "",
        }
        node = Node(
            id=source_id,
            kind=SOURCE_KIND,
            name=clean_name,
            status="unknown",
            summary=f"{source_type}: {clean_target}"[:180],
            props=props,
        )
        self.db.upsert_many([node], [])
        created = self.get(source_id)
        assert created is not None
        return created

    def update(
        self,
        source_id: str,
        name: str | None = None,
        source_type: str | None = None,
        target: str | None = None,
        tags: Iterable[str] | None = None,
    ) -> dict[str, Any]:
        current = self.get(source_id)
        if current is None:
            raise KeyError(source_id)
        props = dict(current.get("props") or {})
        if source_type is not None:
            props["type"] = source_type if source_type in TYPES else props.get("type", "url")
        if target is not None:
            props["target"] = target.strip()
            props["last_checked"] = ""
            status = "unknown"
        else:
            status = current["status"]
        if tags is not None:
            props["tags"] = [tag.strip() for tag in tags if str(tag).strip()]
        node = Node(
            id=source_id,
            kind=SOURCE_KIND,
            name=(name or current["name"]).strip() or current["name"],
            status=status,
            summary=f"{props.get('type')}: {props.get('target', '')}"[:180],
            props=props,
        )
        self.db.upsert_many([node], [])
        updated = self.get(source_id)
        assert updated is not None
        return updated

    def delete(self, source_id: str) -> bool:
        if self.get(source_id) is None:
            return False
        self.db.delete_entity(source_id)
        return True

    def check(self, source_id: str) -> dict[str, Any]:
        current = self.get(source_id)
        if current is None:
            raise KeyError(source_id)
        props = dict(current.get("props") or {})
        source_type = props.get("type", "url")
        target = str(props.get("target", ""))
        started = time.perf_counter()
        status = "failed"
        status_code: int | None = None
        error = ""
        detail: dict[str, Any] = {}
        try:
            if source_type == "file":
                path = Path(target).expanduser()
                if path.exists():
                    stat = path.stat()
                    status = "ok"
                    detail = {"size": stat.st_size, "modified": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(timespec="seconds")}
                else:
                    status = "missing"
                    error = "файл не найден"
            else:
                response = httpx.get(target, timeout=5.0, follow_redirects=True)
                status_code = response.status_code
                if 200 <= response.status_code < 400:
                    status = "ok"
                else:
                    error = f"HTTP {response.status_code}"
                detail = {"bytes": len(response.content)}
        except Exception as exc:  # network/file errors are data, not crashes
            error = f"{type(exc).__name__}: {exc}"[:240]
        latency = round((time.perf_counter() - started) * 1000, 1)
        props.update(
            {
                "last_checked": _now(),
                "latency_ms": latency,
                "status_code": status_code,
                "error": error,
                "detail": detail,
            }
        )
        node = Node(
            id=source_id,
            kind=SOURCE_KIND,
            name=current["name"],
            status=status,
            summary=f"{source_type}: {target} · {status}"[:180],
            props=props,
        )
        self.db.upsert_many([node], [])
        checked = self.get(source_id)
        assert checked is not None
        return checked
