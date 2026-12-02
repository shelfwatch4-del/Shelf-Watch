"""TEST_DATABASE_URL counts only when it is in the real process environment (Task M18, CR-021).

`set TEST_DATABASE_URL=` in a .bat deletes the variable; load_dotenv() used to read it back from
.env, so the API ran on in-memory SQLite. api.db.load_env_file() must not let .env bring it back.
"""

import os
import sys
from pathlib import Path

import pytest

from api import db

ROOT = Path(__file__).resolve().parent.parent
MYSQL = "mysql+pymysql://user:pw@localhost:3306/shelfwatch"


def _env_file(tmp_path, *lines):
    path = tmp_path / ".env"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_env_file_cannot_bring_back_a_deleted_test_url(tmp_path, monkeypatch):
    monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    path = _env_file(tmp_path, "TEST_DATABASE_URL=sqlite:///:memory:", f"DATABASE_URL={MYSQL}")
    db.load_env_file(path)
    assert "TEST_DATABASE_URL" not in os.environ
    assert db.get_database_url() == MYSQL


def test_env_file_still_supplies_the_other_values(tmp_path, monkeypatch):
    monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    monkeypatch.delenv("API_KEY", raising=False)
    db.load_env_file(_env_file(tmp_path, "TEST_DATABASE_URL=sqlite:///:memory:", "API_KEY=from-env-file"))
    assert os.environ["API_KEY"] == "from-env-file"
    monkeypatch.delenv("API_KEY")


def test_a_test_url_in_the_real_environment_wins(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_DATABASE_URL", "sqlite:///other.db")
    monkeypatch.setenv("DATABASE_URL", MYSQL)
    db.load_env_file(_env_file(tmp_path, "TEST_DATABASE_URL=sqlite:///:memory:"))
    assert db.get_database_url() == "sqlite:///other.db"


def test_an_empty_test_url_in_the_environment_selects_database_url(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_DATABASE_URL", "")
    monkeypatch.setenv("DATABASE_URL", MYSQL)
    db.load_env_file(_env_file(tmp_path, "TEST_DATABASE_URL=sqlite:///:memory:"))
    assert db.get_database_url() == MYSQL


def test_importing_api_db_with_no_test_url_never_reads_one_from_the_real_env_file():
    """The module-level call: a fresh interpreter, no TEST_DATABASE_URL in its environment."""
    import subprocess

    env = {k: v for k, v in os.environ.items() if k != "TEST_DATABASE_URL"}
    code = "import os, api.db; print('TEST' if 'TEST_DATABASE_URL' in os.environ else 'CLEAN')"
    out = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
    assert out.stdout.strip().endswith("CLEAN"), out.stderr[-500:]


def test_both_postman_health_requests_assert_the_mysql_driver():
    import json

    collection = json.loads((ROOT / "postman" / "Shelfwatch.postman_collection.json").read_text(encoding="utf-8"))
    found = []

    def walk(items):
        for item in items:
            if "item" in item:
                walk(item["item"])
            elif item["name"] in ("GET /health", "GET /api/health"):
                found.append("\n".join(line for e in item["event"] for line in e["script"]["exec"]))

    walk(collection["item"])
    assert len(found) == 2
    for script in found:
        assert '"status is ok"' in script.replace("\\", "") or "status is ok" in script
        assert "j.database.driver" in script and "mysql" in script
