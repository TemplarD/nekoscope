"""Read-only process inspector for services in the graph.

No shell: every lookup is a /proc read, every journal call is an argv list with
a unit name that came from systemd. The module intentionally has no write path.
"""

from __future__ import annotations

import os
import subprocess
import time
from pathlib import Path
from typing import Any

from .db import GraphDB
from .settings import get_store


def _read_text(path: str) -> str:
    try:
        return Path(path).read_text(errors="replace")
    except OSError:
        return ""


def _status_fields(text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in text.splitlines():
        key, _, value = line.partition(":")
        if key and value:
            fields[key.strip()] = value.strip()
    return fields


def _proc_ticks(pid: int) -> tuple[int, int] | None:
    """Return (utime+stime, starttime) from /proc/<pid>/stat."""
    text = _read_text(f"/proc/{pid}/stat")
    if not text:
        return None
    close = text.rfind(")")
    if close < 0:
        return None
    body = text[close + 2 :].split()
    if len(body) < 22:
        return None
    try:
        ticks = int(body[11]) + int(body[12])
        start = int(body[19])
    except (ValueError, IndexError):
        return None
    return ticks, start


def _uptime_s() -> float:
    try:
        return float(Path("/proc/uptime").read_text().split()[0])
    except (OSError, ValueError, IndexError):
        return 0.0


class ProcessService:
    """Build process cards and tails logs for graph service nodes."""

    def __init__(self, db: GraphDB) -> None:
        self.db = db
        self._prev: dict[int, tuple[int, float]] = {}
        self._hz = os.sysconf("SC_CLK_TCK") or 100
        self._page = os.sysconf("SC_PAGE_SIZE") or 4096
        self._boot = _uptime_s() - time.monotonic()

    # -- helpers -------------------------------------------------------------

    def _services(self) -> list[dict[str, Any]]:
        return [node for node in self.db.snapshot()["nodes"] if node.get("kind") == "service"]

    def _read_process(self, pid: int, unit: str = "") -> dict[str, Any] | None:
        ticks = _proc_ticks(pid)
        if ticks is None:
            return None
        now = time.monotonic()
        prev = self._prev.get(pid)
        cpu = 0.0
        if prev is not None:
            delta_ticks = max(0, ticks[0] - prev[0])
            delta_t = now - prev[1]
            if delta_t > 0:
                cpu = round((delta_ticks / self._hz) / delta_t * 100.0, 1)
        self._prev[pid] = (ticks[0], now)

        status = _status_fields(_read_text(f"/proc/{pid}/status"))
        try:
            rss_kb = int(status.get("VmRSS", "0").split()[0])
        except (ValueError, IndexError):
            rss_kb = 0
        cmdline = _read_text(f"/proc/{pid}/cmdline").replace("\x00", " ").strip()
        startup = ticks[1] / self._hz
        uptime = max(0.0, _uptime_s() - startup)
        return {
            "pid": pid,
            "unit": unit,
            "name": status.get("Name", ""),
            "state": status.get("State", ""),
            "rss_mb": round(rss_kb / 1024, 1),
            "cpu_percent": cpu,
            "uptime_s": round(uptime),
            "threads": int(status.get("Threads", "0") or 0),
            "cmdline": cmdline[:1000],
        }

    def _entity_id_for_pid(self, pid: int) -> str:
        for node in self._services():
            props = node.get("props") or {}
            if int(props.get("pid") or 0) == pid:
                return str(node.get("id", ""))
        return ""

    def _unit_for_pid(self, pid: int) -> str:
        entity_id = self._entity_id_for_pid(pid)
        if entity_id:
            return entity_id.removeprefix("unit:")
        return ""

    def _policy(self) -> dict[str, Any]:
        permissions = get_store().current().permissions
        return {
            "mode": permissions.mode,
            "allow_units": list(permissions.allow_units),
            "read_only": permissions.mode == "read-only",
        }

    # -- public API ----------------------------------------------------------

    def list(self) -> dict[str, Any]:
        processes = []
        for node in self._services():
            props = node.get("props") or {}
            pid = int(props.get("pid") or 0)
            if pid <= 0:
                continue
            info = self._read_process(pid, str(props.get("unit") or ""))
            if info is None:
                continue
            info["entity_id"] = node.get("id", "")
            info["label"] = node.get("name", info["unit"])
            info["status"] = node.get("status", "")
            info["summary"] = node.get("summary", "")
            info["memory_current_mb"] = props.get("memory_current_mb")
            processes.append(info)
        processes.sort(key=lambda item: (-item["rss_mb"], item["name"]))
        return {"processes": processes, "policy": self._policy()}

    def detail(self, pid: int) -> dict[str, Any]:
        entity_id = self._entity_id_for_pid(pid)
        unit = entity_id.removeprefix("unit:") if entity_id else ""
        info = self._read_process(pid, unit)
        if info is None:
            raise KeyError(pid)
        info["entity_id"] = entity_id
        info["links"] = []
        if entity_id:
            for edge in self.db.snapshot()["edges"]:
                if edge.get("source") == entity_id:
                    info["links"].append(
                        {"direction": "out", "kind": edge.get("kind"), "id": edge.get("target")}
                    )
                elif edge.get("target") == entity_id:
                    info["links"].append(
                        {"direction": "in", "kind": edge.get("kind"), "id": edge.get("source")}
                    )
        info["policy"] = self._policy()
        return info

    def logs(self, pid: int, lines: int = 200, q: str = "") -> dict[str, Any]:
        unit = self._unit_for_pid(pid)
        limit = max(1, min(int(lines), 1000))
        if unit:
            command = ["journalctl", "-u", unit, "-n", str(limit), "--no-pager", "-o", "short-iso"]
        else:
            command = ["journalctl", f"_PID={int(pid)}", "-n", str(limit), "--no-pager", "-o", "short-iso"]
        try:
            proc = subprocess.run(command, capture_output=True, text=True, timeout=8, check=False)
            text = proc.stdout
            error = proc.stderr.strip() if proc.returncode != 0 else ""
        except (OSError, subprocess.TimeoutExpired) as exc:
            text = ""
            error = f"{type(exc).__name__}: {exc}"
        if q:
            needle = q.lower()
            text = "\n".join(line for line in text.splitlines() if needle in line.lower())
        return {
            "pid": int(pid),
            "unit": unit,
            "lines": text.splitlines(),
            "count": len(text.splitlines()),
            "error": error,
        }

    def sessions(self, pid: int) -> dict[str, Any]:
        """Graph sessions that mention this unit/pid (best-effort, read-only)."""
        unit = self._unit_for_pid(pid)
        snapshot = self.db.snapshot()
        matches = []
        for node in snapshot["nodes"]:
            if node.get("kind") != "session":
                continue
            props = node.get("props") or {}
            haystack = " ".join(
                str(value) for value in (node.get("name"), node.get("summary"), props)
            ).lower()
            if unit and unit.lower() in haystack:
                matches.append(
                    {"id": node.get("id"), "name": node.get("name"), "status": node.get("status")}
                )
        return {"pid": int(pid), "unit": unit, "sessions": matches[:50]}
