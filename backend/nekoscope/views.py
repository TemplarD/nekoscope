"""Saved view presets: camera, filters, cluster and encoding settings.

Stored as small JSON files under DATA_DIR/views, so they survive restarts and
can be copied between machines. The graph itself stays untouched.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MAX_VIEWS = 100
MAX_VIEW_BYTES = 200_000


def _slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return base[:48] or uuid.uuid4().hex[:8]


class ViewStore:
    def __init__(self, directory: str | Path) -> None:
        self.directory = Path(directory).expanduser()
        self.directory.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _path(self, view_id: str) -> Path:
        safe = re.sub(r"[^a-z0-9-]", "", view_id)[:64]
        if not safe:
            raise ValueError("bad view id")
        return self.directory / f"{safe}.json"

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            items: list[dict[str, Any]] = []
            for path in self.directory.glob("*.json"):
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    continue
                if isinstance(data, dict) and data.get("id"):
                    items.append(data)
            items.sort(key=lambda item: item.get("updated", ""), reverse=True)
            return items

    def save(self, name: str, view: dict[str, Any]) -> dict[str, Any]:
        name = name.strip()
        if not name:
            raise ValueError("view name is empty")
        if not isinstance(view, dict):
            raise ValueError("view must be an object")
        payload = json.dumps(view, ensure_ascii=False)
        if len(payload.encode("utf-8")) > MAX_VIEW_BYTES:
            raise ValueError("view is too large")

        with self._lock:
            if len(self.list()) >= MAX_VIEWS:
                raise ValueError(f"слишком много видов (максимум {MAX_VIEWS})")
            base = _slug(name)
            view_id = base
            counter = 2
            while self._path(view_id).exists():
                view_id = f"{base}-{counter}"
                counter += 1
            record = {
                "id": view_id,
                "name": name[:60],
                "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "view": view,
            }
            temporary = self.directory / f".{view_id}.tmp"
            temporary.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
            temporary.replace(self._path(view_id))
            return record

    def delete(self, view_id: str) -> bool:
        with self._lock:
            path = self._path(view_id)
            if not path.exists():
                return False
            path.unlink()
            return True
