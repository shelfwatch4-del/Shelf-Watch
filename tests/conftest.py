"""Shared test settings.

Database selection in tests: api.db.get_database_url() returns TEST_DATABASE_URL first,
then DATABASE_URL, then in-memory SQLite. api/db.py also calls load_dotenv(), which
would otherwise pull the MySQL DATABASE_URL from a developer's .env, so TEST_DATABASE_URL
is forced to in-memory SQLite here, before anything imports api.db. A session-start check
refuses to run if the engine is not SQLite.
Served files: nothing under models/ or data/processed/ may be touched by a test run; the
guard below fails the session naming every file that was changed, rewritten, added or removed.
API key: an explicit throwaway value; rate limiter off unless a test turns it on.
"""

import hashlib
import os
from pathlib import Path

import pytest

os.environ["TEST_DATABASE_URL"] = "sqlite:///:memory:"
os.environ["API_KEY"] = "test-api-key"
os.environ["RATE_LIMIT"] = "0"


ROOT = Path(__file__).resolve().parent.parent
GUARDED_DIRS = ("models", "data/processed")
_baseline = pytest.StashKey[dict]()


def _snapshot() -> dict[str, tuple[str, int]]:
    """(SHA-256, mtime_ns) of every file in the guarded folders; nothing is skipped."""
    return {
        path.relative_to(ROOT).as_posix(): (hashlib.sha256(path.read_bytes()).hexdigest(), path.stat().st_mtime_ns)
        for folder in GUARDED_DIRS
        for path in (ROOT / folder).rglob("*")
        if path.is_file()
    }


def _differences(before: dict, after: dict) -> list[str]:
    lines = []
    for name in sorted(before.keys() | after.keys()):
        if name not in before:
            lines.append(f"appeared: {name}")
        elif name not in after:
            lines.append(f"deleted: {name}")
        elif before[name][0] != after[name][0]:
            lines.append(f"content changed: {name}")
        elif before[name][1] != after[name][1]:
            lines.append(f"rewritten with identical content: {name}")
    return lines


@pytest.fixture(scope="session", autouse=True)
def served_files_guard(request):
    yield
    lines = _differences(request.config.stash[_baseline], _snapshot())
    if lines:
        pytest.fail(
            "the test run touched served files (write into tmp_path instead; restore with Git):\n  "
            + "\n  ".join(lines),
            pytrace=False,
        )


def _engine_url() -> str:
    from api.db import engine

    return str(engine.url)


def pytest_report_header(config):
    return f"database: TEST_DATABASE_URL={os.environ['TEST_DATABASE_URL']} -> engine {_engine_url()}"


def pytest_sessionstart(session):
    # taken before collection, so writes made while test modules are imported are caught too
    session.config.stash[_baseline] = _snapshot()

    from api.db import engine

    if engine.dialect.name != "sqlite":
        raise RuntimeError(f"tests must use SQLite, engine is {engine.url}")
