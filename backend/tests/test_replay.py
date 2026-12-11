from __future__ import annotations

import sqlite3

from nekoscope import replay as replay_module
from nekoscope.db import GraphDB
from nekoscope.models import Node
from nekoscope.replay import SessionReplay


def test_session_replay_from_sqlite(tmp_path, monkeypatch):
    state_db = tmp_path / "state.db"
    con = sqlite3.connect(state_db)
    con.execute(
        """
        CREATE TABLE messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            role TEXT,
            content TEXT,
            tool_name TEXT,
            tool_calls TEXT,
            timestamp REAL,
            token_count INTEGER,
            reasoning_content TEXT,
            finish_reason TEXT
        )
        """
    )
    con.executemany(
        "INSERT INTO messages (session_id, role, content, timestamp, token_count) VALUES (?, ?, ?, ?, ?)",
        [
            ("s1", "user", "привет", 1.0, 2),
            ("s1", "assistant", "ответ", 2.0, 5),
        ],
    )
    con.commit()
    con.close()

    monkeypatch.setattr(replay_module, "_profile_home", lambda profile: tmp_path)
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many(
        [
            Node(
                id="session:default:s1",
                kind="session",
                name="demo",
                props={"profile": "default", "session_id": "s1"},
            )
        ],
        [],
    )
    result = SessionReplay(db).messages("session:default:s1")
    assert result["profile"] == "default"
    assert result["count"] == 2
    assert [message["role"] for message in result["messages"]] == ["user", "assistant"]
    assert result["messages"][1]["content"] == "ответ"
