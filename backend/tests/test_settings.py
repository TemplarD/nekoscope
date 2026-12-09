from __future__ import annotations

import pytest
from pydantic import ValidationError

from nekoscope.settings import SettingsStore


def test_defaults_and_sources(tmp_path):
    store = SettingsStore(tmp_path / "config.toml")
    described = store.describe()

    assert described["values"]["server"]["port"] == 8787
    assert described["values"]["ui"]["clusters"] is True
    assert described["sources"]["server.port"] == "default"
    assert described["exists"] is False


def test_save_roundtrip_and_file_source(tmp_path):
    store = SettingsStore(tmp_path / "config.toml")
    values = store.describe()["values"]
    values["server"]["refresh_seconds"] = 7
    values["ui"]["cluster_min_count"] = 4

    described = store.save(values)

    assert (tmp_path / "config.toml").exists()
    assert described["sources"]["server.refresh_seconds"] == "file"
    assert store.current().server.refresh_seconds == 7
    assert store.current().ui.cluster_min_count == 4


def test_env_override_wins(tmp_path, monkeypatch):
    monkeypatch.setenv("NEKOSCOPE_PORT", "9999")
    store = SettingsStore(tmp_path / "config.toml")

    described = store.describe()

    assert described["values"]["server"]["port"] == 9999
    assert described["sources"]["server.port"] == "env"


def test_duplicate_endpoint_names_rejected(tmp_path):
    store = SettingsStore(tmp_path / "config.toml")
    values = store.describe()["values"]
    values["ai"]["endpoints"].append(dict(values["ai"]["endpoints"][0]))

    with pytest.raises(ValidationError):
        store.save(values)
