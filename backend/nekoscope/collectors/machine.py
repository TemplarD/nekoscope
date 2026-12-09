"""Machine-level facts: host, OS, uptime, load, memory."""

from __future__ import annotations

import os
import platform
import socket
from pathlib import Path

from ..models import CollectResult, Node


def _meminfo() -> dict[str, int]:
    info: dict[str, int] = {}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            key, _, rest = line.partition(":")
            parts = rest.strip().split()
            if parts and parts[0].isdigit():
                info[key] = int(parts[0])  # kB
    except OSError:
        pass
    return info


def _os_name() -> str:
    try:
        for line in Path("/etc/os-release").read_text().splitlines():
            if line.startswith("PRETTY_NAME="):
                return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return platform.system()


def collect() -> CollectResult:
    host = socket.gethostname()
    load1, load5, load15 = os.getloadavg()
    mem = _meminfo()
    try:
        uptime_s = float(Path("/proc/uptime").read_text().split()[0])
    except OSError:
        uptime_s = 0.0

    node = Node(
        id=f"machine:{host}",
        kind="machine",
        name=host,
        status="up",
        summary=f"{_os_name()} · {platform.release()}",
        props={
            "hostname": host,
            "os": _os_name(),
            "kernel": platform.release(),
            "python": platform.python_version(),
            "uptime_h": round(uptime_s / 3600, 1),
            "load_1m": round(load1, 2),
            "load_5m": round(load5, 2),
            "load_15m": round(load15, 2),
            "cpu_count": os.cpu_count(),
            "mem_total_mb": round(mem.get("MemTotal", 0) / 1024),
            "mem_available_mb": round(mem.get("MemAvailable", 0) / 1024),
        },
    )
    return CollectResult(nodes=[node])
