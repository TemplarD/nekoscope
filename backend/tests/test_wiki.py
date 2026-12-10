from __future__ import annotations

from nekoscope.wiki import AUTO_END, AUTO_START, WikiStore


def sample_node():
    return {
        "id": "llm:8805",
        "kind": "provider",
        "name": "llama.cpp :8805",
        "status": "up",
        "summary": "qwen4-35b-a3b · 96k ctx",
        "props": {"port": 8805, "rss_mb": 2526},
    }


def sample_neighbors():
    return {
        "out": [{"id": "model:qwen", "kind": "model", "name": "qwen", "status": "served", "edge": "serves"}],
        "in": [{"id": "hermes:harem", "kind": "harness", "name": "Hermes · harem", "status": "stopped", "edge": "uses"}],
    }


def test_render_page_and_auto_block(tmp_path):
    store = WikiStore(tmp_path / "vault")
    page = store.read_page("llm:8805", sample_node(), sample_neighbors())

    assert page["relative_path"] == "nodes/provider/llm-8805.md"
    assert (tmp_path / "vault" / "nodes" / "provider" / "llm-8805.md").exists()
    content = page["content"]
    assert 'nekoscope_id: "llm:8805"' in content
    assert AUTO_START in content and AUTO_END in content
    assert "serves" in content and "uses" in content
    assert "## Заметки" in content


def test_user_notes_survive_read_and_auto_refresh(tmp_path):
    store = WikiStore(tmp_path / "vault")
    page = store.read_page("llm:8805", sample_node(), sample_neighbors())
    edited = page["content"] + "\n- 2026-12-10: держим q8_0.\n"
    store.save_page("llm:8805", "provider", edited)

    refreshed = store.read_page("llm:8805", sample_node(), sample_neighbors())

    assert "2026-12-10: держим q8_0." in refreshed["content"]
    assert "serves" in refreshed["content"]
    assert refreshed["content"].count(AUTO_START) == 1
