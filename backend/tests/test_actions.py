from __future__ import annotations

import pytest

from nekoscope.actions import ActionError, ActionService, AuditLog
from nekoscope.settings import SettingsStore, set_store


def test_read_only_policy_denies_and_audits(tmp_path):
    store = set_store(SettingsStore(tmp_path / "config.toml"))
    audit = AuditLog(tmp_path / "audit.jsonl")
    service = ActionService(audit)

    with pytest.raises(ActionError) as exc:
        service.perform("restart", "ciadpi.service", confirm=True)
    assert exc.value.status_code == 403
    assert "read-only" in str(exc.value)

    records = audit.tail(10)
    assert len(records) == 1
    assert records[0]["ok"] is False
    assert records[0]["action"] == "restart"
    assert store.current().permissions.mode == "read-only"


def test_safe_policy_requires_allowlist_and_confirm(tmp_path):
    store = set_store(SettingsStore(tmp_path / "config.toml"))
    store.save({"permissions": {"mode": "safe", "allow_units": ["zapret.service"]}})
    audit = AuditLog(tmp_path / "audit.jsonl")
    service = ActionService(audit)

    with pytest.raises(ActionError) as exc:
        service.perform("restart", "zapret.service", confirm=False)
    assert exc.value.status_code == 400

    with pytest.raises(ActionError) as exc:
        service.perform("start", "zapret.service", confirm=True)
    assert exc.value.status_code == 403
    assert "safe" in str(exc.value)

    with pytest.raises(ActionError) as exc:
        service.perform("restart", "not-allowed.service", confirm=True)
    assert exc.value.status_code == 403
    assert "allow_units" in str(exc.value)

    assert len(audit.tail(10)) == 3


def test_unit_name_validation(tmp_path):
    store = set_store(SettingsStore(tmp_path / "config.toml"))
    store.save({"permissions": {"mode": "full", "allow_units": ["ok.service"]}})
    service = ActionService(AuditLog(tmp_path / "audit.jsonl"))
    with pytest.raises(ActionError) as exc:
        service.perform("restart", "ok.service; rm -rf /", confirm=True)
    assert exc.value.status_code == 400
