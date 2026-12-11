"""systemd service collector.

Only units that matter to the farm are mapped (plus every failed unit), so the
graph stays readable instead of turning into a list of 200 distro services.
"""

from __future__ import annotations

import json
import re
import socket
import subprocess

from ..models import CollectResult, Edge, Node
from ..settings import get_store


def _list_units() -> list[dict]:
    proc = subprocess.run(
        ["systemctl", "list-units", "--type=service", "--all", "--output=json", "--no-pager"],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        return []
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def _unit_facts(name: str) -> dict[str, object]:
    """Best-effort MainPID / memory / start facts for a unit (read-only)."""
    try:
        proc = subprocess.run(
            [
                "systemctl",
                "show",
                name,
                "--property=MainPID",
                "--property=MemoryCurrent",
                "--property=ActiveEnterTimestamp",
                "--no-pager",
            ],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {}
    facts: dict[str, object] = {}
    for line in proc.stdout.splitlines():
        key, _, value = line.partition("=")
        value = value.strip()
        if key == "MainPID" and value.isdigit():
            facts["pid"] = int(value)
        elif key == "MemoryCurrent" and value.isdigit():
            facts["memory_current_mb"] = round(int(value) / (1024 * 1024), 1)
        elif key == "ActiveEnterTimestamp" and value:
            facts["active_enter_at"] = value
    return facts


def _status(active: str, sub: str) -> str:
    if active == "failed":
        return "failed"
    if active == "active":
        return sub or "active"
    return active or "inactive"


def collect() -> CollectResult:
    host = socket.gethostname()
    nodes: list[Node] = []
    edges: list[Edge] = []
    errors: list[dict] = []

    units = _list_units()
    if not units:
        errors.append({"collector": "systemd", "error": "systemctl вернул пустой список"})

    pattern = re.compile(get_store().current().collectors.systemd_filter, re.IGNORECASE)

    for unit in units:
        name = unit.get("unit", "")
        active = unit.get("active", "")
        sub = unit.get("sub", "")
        if not name:
            continue
        if active != "failed" and not pattern.search(name):
            continue
        facts = _unit_facts(name) if active == "active" else {}
        nodes.append(
            Node(
                id=f"unit:{name}",
                kind="service",
                name=name,
                status=_status(active, sub),
                summary=unit.get("description", ""),
                props={
                    "unit": name,
                    "active": active,
                    "sub": sub,
                    "load": unit.get("load", ""),
                    "scope": "system",
                    **facts,
                },
            )
        )
        edges.append(Edge(source=f"unit:{name}", target=f"machine:{host}", kind="runs-on"))

    return CollectResult(nodes=nodes, edges=edges, errors=errors)
