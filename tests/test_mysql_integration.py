"""tests/test_mysql_integration.py - init_db on a real, empty MySQL database (optional).

Set SHELFWATCH_MYSQL_TEST_URL to the URL of an EMPTY scratch database to run it; otherwise it is
skipped. DATABASE_URL and TEST_DATABASE_URL are never used. A database that already has tables is
skipped untouched. The URL is never printed: errors are reported by type and code only.
"""

import os

import pytest
from sqlalchemy import create_engine, inspect, text

from api.db import init_db
from api.models import Base

ENV_NAME = "SHELFWATCH_MYSQL_TEST_URL"


def _safe_error(exc: Exception) -> str:
    args = getattr(getattr(exc, "orig", None), "args", ())
    code = args[0] if args and isinstance(args[0], int) else "n/a"
    return f"{type(exc).__name__} (MySQL error code {code})"


def test_init_db_creates_every_table_on_empty_mysql():
    if not os.environ.get(ENV_NAME, "").startswith("mysql"):
        pytest.skip(f"{ENV_NAME} is not set to a MySQL URL")

    failure = None
    try:
        engine = create_engine(os.environ[ENV_NAME], pool_pre_ping=True)
        existing = inspect(engine).get_table_names()
    except Exception as exc:
        failure = _safe_error(exc)
    if failure:
        pytest.fail(f"cannot open the test database: {failure}", pytrace=False)
    if existing:
        pytest.skip(f"the {ENV_NAME} database is not empty; use an empty scratch database")

    created = set()
    try:
        init_db(engine)
        created = set(inspect(engine).get_table_names())
        init_db(engine)  # a second run must be harmless
    except Exception as exc:
        failure = _safe_error(exc)
    finally:
        # The database was empty at the start, so every table in it was made by this test.
        with engine.begin() as conn:
            conn.execute(text("SET FOREIGN_KEY_CHECKS = 0"))
            for name in inspect(conn).get_table_names():
                if name in Base.metadata.tables:
                    conn.execute(text(f"DROP TABLE `{name}`"))
            conn.execute(text("SET FOREIGN_KEY_CHECKS = 1"))
        engine.dispose()

    if failure:
        pytest.fail(f"init_db failed: {failure}", pytrace=False)
    assert created == set(Base.metadata.tables)
