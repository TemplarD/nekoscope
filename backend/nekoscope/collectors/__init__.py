"""Collectors: each module exposes collect() -> CollectResult."""

from __future__ import annotations

from ..models import CollectResult
from . import hermes, llama, machine, systemd

COLLECTORS = (machine, systemd, hermes, llama)


def collect_all() -> CollectResult:
    merged = CollectResult()
    for module in COLLECTORS:
        name = module.__name__.rsplit(".", 1)[-1]
        try:
            result = module.collect()
        except Exception as exc:  # a broken collector must not kill the loop
            merged.errors.append({"collector": name, "error": f"{type(exc).__name__}: {exc}"})
            continue
        merged.nodes.extend(result.nodes)
        merged.edges.extend(result.edges)
        merged.errors.extend(result.errors)
    return merged
