"""Markdown wiki pages for graph entities.

Each entity gets an Obsidian-compatible page under `vault/nodes/<kind>/<id>.md`.
The page has YAML frontmatter, a generated auto-block (properties + links) and
free-form user notes. The auto-block is refreshed on read; user text outside
the markers is preserved.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

AUTO_START = "<!-- nekoscope:auto:start -->"
AUTO_END = "<!-- nekoscope:auto:end -->"
MAX_PAGE_BYTES = 500_000
LINK_RE = re.compile(r"\[\[([^\]\|]+)(?:\|[^\]]*)?\]\]")


def slugify(value: str) -> str:
    text = re.sub(r"[^a-z0-9]+", "-", str(value).lower()).strip("-")
    return text[:80] or "page"


def _yaml(value: Any) -> str:
    return json.dumps(str(value), ensure_ascii=False)


def _cell(value: Any, limit: int = 120) -> str:
    text = " ".join(str(value).split())
    if len(text) > limit:
        text = text[: limit - 1] + "…"
    return text.replace("|", "\\|")


class WikiStore:
    def __init__(self, vault_path: str | Path) -> None:
        self.root = Path(vault_path).expanduser()

    def entity_path(self, entity_id: str, kind: str) -> Path:
        short = entity_id.split(":", 1)[1] if ":" in entity_id else entity_id
        if kind == "group":
            return self.root / "groups" / f"{slugify(short)}.md"
        if kind == "task":
            return self.root / "tasks" / f"{slugify(short)}.md"
        if kind == "datasource":
            return self.root / "datasources" / f"{slugify(short)}.md"
        return self.root / "nodes" / slugify(kind) / f"{slugify(entity_id)}.md"

    @staticmethod
    def _wiki_link(item: dict[str, Any]) -> str:
        target = str(item.get("id", ""))
        label = str(item.get("name") or target).replace("|", " ").replace("]", "")
        if target.startswith("group:"):
            return f"[[{target}|{label}]]"
        return f"[[node:{target}|{label}]]"

    def auto_block(self, node: dict[str, Any], neighbors: dict[str, Any]) -> str:
        lines: list[str] = [
            f"## {node.get('name') or node.get('id')}",
            "",
            f"- **kind**: `{node.get('kind', '')}`",
            f"- **status**: `{node.get('status', '') or '—'}`",
        ]
        summary = str(node.get("summary") or "").strip()
        if summary:
            lines.append(f"- **summary**: {summary}")

        props = node.get("props") or {}
        if props:
            lines += ["", "### Свойства", "", "| свойство | значение |", "|---|---|"]
            for key, value in props.items():
                if value is None or value == "":
                    continue
                rendered = json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else value
                lines.append(f"| {_cell(key)} | {_cell(rendered)} |")

        outgoing = (neighbors or {}).get("out") or []
        incoming = (neighbors or {}).get("in") or []
        lines += ["", "### Связи", ""]
        if not outgoing and not incoming:
            lines.append("- связей нет")
        for item in outgoing:
            lines.append(
                f"- `{item.get('edge', '')}` → {self._wiki_link(item)}"
            )
        for item in incoming:
            lines.append(
                f"- ← `{item.get('edge', '')}` — {self._wiki_link(item)}"
            )

        return AUTO_START + "\n" + "\n".join(lines) + "\n" + AUTO_END

    def render_page(self, node: dict[str, Any], neighbors: dict[str, Any]) -> str:
        entity_id = str(node.get("id", ""))
        kind = str(node.get("kind", "entity"))
        name = str(node.get("name") or entity_id)
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        frontmatter = "\n".join(
            [
                "---",
                f"nekoscope_id: {_yaml(entity_id)}",
                f"kind: {_yaml(kind)}",
                f"name: {_yaml(name)}",
                f"aliases: [{_yaml(entity_id)}]",
                "tags: []",
                f"updated: {_yaml(now)}",
                "---",
            ]
        )
        return (
            f"{frontmatter}\n\n# {name}\n\n"
            f"{self.auto_block(node, neighbors)}\n\n"
            "## Заметки\n\n"
        )

    @staticmethod
    def replace_auto(content: str, auto: str) -> str:
        if AUTO_START in content and AUTO_END in content:
            start = content.index(AUTO_START)
            end = content.index(AUTO_END, start) + len(AUTO_END)
            return content[:start] + auto + content[end:]
        return content.rstrip() + "\n\n" + auto + "\n"

    def read_page(self, entity_id: str, node: dict[str, Any], neighbors: dict[str, Any]) -> dict[str, Any]:
        path = self.entity_path(entity_id, str(node.get("kind", "entity")))
        existed = path.exists()
        if existed:
            content = path.read_text(encoding="utf-8", errors="replace")
        else:
            content = self.render_page(node, neighbors)
        content = self.replace_auto(content, self.auto_block(node, neighbors))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return {
            "entity_id": entity_id,
            "path": str(path),
            "relative_path": str(path.relative_to(self.root)),
            "exists": existed,
            "content": content,
        }

    def save_page(self, entity_id: str, kind: str, content: str) -> dict[str, Any]:
        data = content.encode("utf-8")
        if len(data) > MAX_PAGE_BYTES:
            raise ValueError("страница слишком большая")
        path = self.entity_path(entity_id, kind)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.tmp")
        temporary.write_text(content, encoding="utf-8")
        temporary.replace(path)
        return {
            "entity_id": entity_id,
            "path": str(path),
            "relative_path": str(path.relative_to(self.root)),
            "exists": True,
            "bytes": len(data),
        }

    def list_pages(self) -> list[dict[str, Any]]:
        if not self.root.is_dir():
            return []
        pages: list[dict[str, Any]] = []
        for path in sorted(self.root.rglob("*.md")):
            try:
                stat = path.stat()
            except OSError:
                continue
            pages.append(
                {
                    "path": str(path),
                    "relative_path": str(path.relative_to(self.root)),
                    "updated": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(timespec="seconds"),
                }
            )
        return pages

    @staticmethod
    def _page_meta(text: str) -> tuple[str, str]:
        entity = ""
        title = ""
        match = re.search(r"^nekoscope_id:\s*\"?(.+?)\"?\s*$", text, re.MULTILINE)
        if match:
            entity = match.group(1).strip().strip('"')
        match = re.search(r"^name:\s*\"?(.+?)\"?\s*$", text, re.MULTILINE)
        if match:
            title = match.group(1).strip().strip('"')
        if not title:
            match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
            if match:
                title = match.group(1).strip()
        return entity, title

    def backlinks(self, entity_id: str, exclude: str = "", limit: int = 100) -> list[dict[str, Any]]:
        """Find pages that contain a wiki-link to this entity."""
        if not self.root.is_dir():
            return []
        wanted = {entity_id, f"node:{entity_id}"}
        if entity_id.startswith("group:"):
            wanted.add(entity_id)
        found: list[dict[str, Any]] = []
        for path in sorted(self.root.rglob("*.md"))[:2000]:
            relative = str(path.relative_to(self.root))
            if relative == exclude:
                continue
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            match = None
            for candidate in LINK_RE.finditer(text):
                if candidate.group(1).strip() in wanted:
                    match = candidate
                    break
            if match is None:
                continue
            page_entity, title = self._page_meta(text)
            start = max(0, match.start() - 70)
            end = min(len(text), match.end() + 90)
            snippet = " ".join(text[start:end].split())
            found.append(
                {
                    "entity_id": page_entity,
                    "relative_path": relative,
                    "title": title or relative,
                    "snippet": snippet,
                }
            )
        found.sort(key=lambda item: item["relative_path"])
        return found[:limit]
