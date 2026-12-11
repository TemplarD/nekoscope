"""Audited service actions with explicit policy gates.

The default policy is read-only: no process is touched. Even in safe/full,
only units listed in permissions.allow_units are accepted; the command is an
argv list, never a shell string. Every attempt (allowed or denied) is written
to a JSONL audit log.
"""

from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path
from typing import Any

from .settings import get_store

UNIT_RE = re.compile(r"^[A-Za-z0-9_.@:-]+\.service$")
SAFE_ACTIONS = {"restart"}
FULL_ACTIONS = {"start", "stop", "restart"}


class ActionError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


class AuditLog:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def append(self, record: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        line = json.dumps(record, ensure_ascii=False)
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")

    def tail(self, limit: int = 100) -> list[dict[str, Any]]:
        limit = max(1, min(int(limit), 500))
        if not self.path.exists():
            return []
        try:
            lines = self.path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return []
        records = []
        for line in lines[-limit:]:
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        return records


class ActionService:
    def __init__(self, audit: AuditLog) -> None:
        self.audit = audit

    def policy(self) -> dict[str, Any]:
        permissions = get_store().current().permissions
        allowed = [unit for unit in permissions.allow_units if UNIT_RE.match(unit)]
        return {
            "mode": permissions.mode,
            "allow_units": allowed,
            "read_only": permissions.mode == "read-only",
            "actions": sorted(FULL_ACTIONS if permissions.mode == "full" else SAFE_ACTIONS),
        }

    def perform(self, action: str, unit: str, confirm: bool, actor: str = "ui") -> dict[str, Any]:
        mode = get_store().current().permissions.mode
        allowed_units = self.policy()["allow_units"]
        record: dict[str, Any] = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "actor": actor[:80],
            "action": action,
            "unit": unit,
            "policy": mode,
            "ok": False,
            "error": "",
        }

        def deny(message: str, status_code: int = 403) -> None:
            record["error"] = message
            self.audit.append(record)
            raise ActionError(message, status_code)

        if not confirm:
            deny("нужно подтверждение действия", 400)
        if mode == "read-only":
            deny("политика read-only: действия запрещены", 403)
        if not UNIT_RE.match(unit or ""):
            deny("недопустимое имя юнита", 400)
        if unit not in allowed_units:
            deny("юнит не входит в permissions.allow_units", 403)
        permitted = FULL_ACTIONS if mode == "full" else SAFE_ACTIONS
        if action not in permitted:
            deny(f"действие {action!r} запрещено политикой {mode}", 403)

        try:
            proc = subprocess.run(
                ["systemctl", action, unit],
                capture_output=True,
                text=True,
                timeout=25,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            record["error"] = f"{type(exc).__name__}: {exc}"
            self.audit.append(record)
            raise ActionError(record["error"], 500) from exc

        record["returncode"] = proc.returncode
        record["stdout"] = proc.stdout.strip()[:1000]
        record["stderr"] = proc.stderr.strip()[:1000]
        record["ok"] = proc.returncode == 0
        if not record["ok"]:
            record["error"] = record["stderr"] or record["stdout"] or "systemctl failed"
        self.audit.append(record)
        if not record["ok"]:
            raise ActionError(record["error"], 400)
        return record
