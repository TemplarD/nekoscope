"""Core data model shared by collectors, storage and the API."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class Node:
    """An entity in the live graph."""

    id: str
    kind: str
    name: str
    status: str = ""
    summary: str = ""
    props: dict[str, Any] = field(default_factory=dict)


@dataclass
class Edge:
    """A typed directed relation between two entities."""

    source: str
    target: str
    kind: str
    props: dict[str, Any] = field(default_factory=dict)


@dataclass
class CollectResult:
    """What one collector observed in a single pass."""

    nodes: list[Node] = field(default_factory=list)
    edges: list[Edge] = field(default_factory=list)
    errors: list[dict[str, Any]] = field(default_factory=list)
