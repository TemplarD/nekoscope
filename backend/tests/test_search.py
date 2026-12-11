from __future__ import annotations

from nekoscope.search import SearchIndex


def test_fts_search_and_incremental_update(tmp_path):
    vault = tmp_path / "vault"
    (vault / "notes").mkdir(parents=True)
    page = vault / "notes" / "ops.md"
    page.write_text(
        "---\nnekoscope_id: \"note:ops\"\nname: \"Ops runbook\"\n---\n\n"
        "# Ops runbook\n\nПроверить qwen4vk и VRAM на сервере.\n",
        encoding="utf-8",
    )
    index = SearchIndex(tmp_path / "search.db", vault)
    results = index.search("qwen4vk")
    assert results and results[0]["entity_id"] == "note:ops"
    assert "qwen4vk" in results[0]["snippet"]

    page.write_text(
        "---\nnekoscope_id: \"note:ops\"\nname: \"Ops runbook\"\n---\n\n"
        "# Ops runbook\n\nТеперь про secgemma.\n",
        encoding="utf-8",
    )
    results = index.search("secgemma")
    assert results and results[0]["title"] == "Ops runbook"
    assert index.search("qwen4vk") == []


def test_deleted_page_disappears_from_index(tmp_path):
    vault = tmp_path / "vault"
    vault.mkdir()
    page = vault / "page.md"
    page.write_text("# Page\n\nunique-token-xyz\n", encoding="utf-8")
    index = SearchIndex(tmp_path / "search.db", vault)
    assert index.search("unique-token-xyz")
    page.unlink()
    assert index.search("unique-token-xyz") == []
