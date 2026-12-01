"""tests/test_schema_split.py - SQL statement splitting and init_db table creation.

No database server is used: MySQL behaviour is checked with a fake engine that records SQL.
"""

import re
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.pool import StaticPool

import api.db
from api.models import Base

SCHEMA_PATH = Path(__file__).resolve().parent.parent / "sql" / "schema.sql"
STATEMENT_START = re.compile(r"\b(CREATE\s+TABLE|CREATE\s+DATABASE|USE)\b", re.IGNORECASE)
CREATE_TABLE = re.compile(r"CREATE TABLE IF NOT EXISTS\s+(\w+)", re.IGNORECASE)

# The seven tables init_db used to check before returning early.
FORMER_REQUIRED = [
    "products",
    "weekly_demand",
    "inventory_levels",
    "purchase_orders",
    "api_logs",
    "replenishment_plans",
    "prediction_log",
]


def split(sql):
    return api.db.split_sql_statements(sql)


# ---------------------------------------------------------------- splitter


def test_comment_after_semicolon_does_not_glue_statements():
    sql = "CREATE TABLE a (x INT);   -- C1b\n\nCREATE TABLE b (y INT);\n"
    assert split(sql) == ["CREATE TABLE a (x INT)", "CREATE TABLE b (y INT)"]


def test_comment_inside_statement_is_removed():
    sql = "CREATE TABLE a (  -- first; it's a note\n  x INT -- second;\n);"
    statements = split(sql)
    assert len(statements) == 1
    assert "--" not in statements[0]
    assert "note" not in statements[0]
    assert statements[0].split() == ["CREATE", "TABLE", "a", "(", "x", "INT", ")"]


@pytest.mark.parametrize(
    "literal",
    [
        "'a;b'",
        '"a;b"',
        "`a;b`",
        "'-- not a comment;'",
        "'it''s; here'",
        "'it\\'s; here'",
        "'ends with backslash \\\\'",
        "'line one;\nline two'",
    ],
)
def test_quoted_text_is_kept_intact(literal):
    first = f"INSERT INTO t VALUES ({literal})"
    assert split(f"{first}; SELECT 1;") == [first, "SELECT 1"]


def test_double_dash_without_space_is_not_a_comment():
    assert split("SELECT 1--1;\nSELECT 2;") == ["SELECT 1--1", "SELECT 2"]


def test_last_statement_without_semicolon_is_kept():
    assert split("SELECT 1;\nSELECT 2  -- done") == ["SELECT 1", "SELECT 2"]


def test_comment_only_and_empty_input():
    assert split("") == []
    assert split("-- only; a comment\n--\n ;;\n") == []


# ---------------------------------------------------------------- real schema file


def test_every_schema_statement_is_exactly_one_statement():
    statements = split(SCHEMA_PATH.read_text(encoding="utf-8"))
    tables = []
    for stmt in statements:
        assert STATEMENT_START.match(stmt), stmt
        assert len(STATEMENT_START.findall(stmt)) == 1, stmt
        assert ";" not in stmt, stmt
        assert "--" not in stmt, stmt
        assert stmt.count("(") == stmt.count(")"), stmt
        match = CREATE_TABLE.match(stmt)
        if match:
            tables.append(match.group(1))
    assert len(tables) == len(set(tables))
    assert set(tables) == set(Base.metadata.tables)
    # CREATE DATABASE and USE are the only other statements.
    assert len(statements) == len(tables) + 2


# ---------------------------------------------------------------- init_db on MySQL (fake engine)


class RecordingEngine:
    """Looks like a MySQL engine to init_db and records the SQL it is asked to run."""

    dialect = SimpleNamespace(name="mysql")

    def __init__(self):
        self.executed = []

    def connect(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, statement):
        self.executed.append(str(statement))

    def commit(self):
        pass


def run_fake_mysql_init(monkeypatch, existing_tables):
    inspector = SimpleNamespace(get_table_names=lambda: list(existing_tables))
    monkeypatch.setattr(api.db, "inspect", lambda engine: inspector)
    engine = RecordingEngine()
    api.db.init_db(engine, schema_path=str(SCHEMA_PATH))
    return engine.executed


def test_init_db_sends_one_statement_per_execute(monkeypatch):
    executed = run_fake_mysql_init(monkeypatch, [])
    created = []
    for stmt in executed:
        assert len(STATEMENT_START.findall(stmt)) == 1, stmt
        match = CREATE_TABLE.match(stmt)
        assert match, stmt  # CREATE DATABASE and USE are skipped
        created.append(match.group(1))
    assert sorted(created) == sorted(Base.metadata.tables)


def test_init_db_mysql_runs_schema_when_one_table_is_missing(monkeypatch):
    existing = set(Base.metadata.tables) - {"plan_lines"}
    executed = run_fake_mysql_init(monkeypatch, existing)
    assert any(CREATE_TABLE.match(s).group(1) == "plan_lines" for s in executed)
    assert all("IF NOT EXISTS" in s for s in executed)


def test_init_db_mysql_does_nothing_when_all_tables_exist(monkeypatch):
    assert run_fake_mysql_init(monkeypatch, Base.metadata.tables) == []


# ---------------------------------------------------------------- init_db with some tables present


def test_init_db_creates_only_the_missing_tables_and_keeps_rows():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        bind=engine, tables=[Base.metadata.tables[name] for name in FORMER_REQUIRED]
    )
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO products (product_id) VALUES ('KEEP')"))
    assert set(inspect(engine).get_table_names()) == set(FORMER_REQUIRED)

    api.db.init_db(engine)

    assert set(inspect(engine).get_table_names()) == set(Base.metadata.tables)
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT product_id FROM products")).fetchall()
    assert [r[0] for r in rows] == ["KEEP"]


# ---------------------------------------------------------------- week index on the backtest replay

INDEX_NAME = "idx_pbw_product_week"
INDEX_COLUMNS = ["product_id", "week_start"]
INDEX_FILE = SCHEMA_PATH.parent / "add_index_pbw_product_week.sql"


def test_schema_has_the_product_week_index_on_the_weekly_backtest():
    statements = split(SCHEMA_PATH.read_text(encoding="utf-8"))
    (table,) = [s for s in statements if re.match(r"CREATE TABLE IF NOT EXISTS\s+policy_backtest_weekly\b", s)]
    assert re.search(rf"\bINDEX\s+{INDEX_NAME}\s*\(\s*product_id\s*,\s*week_start\s*\)", table)


def test_sqlite_tables_get_the_same_index():
    engine = create_engine("sqlite:///:memory:", poolclass=StaticPool)
    api.db.init_db(engine)
    indexes = {i["name"]: i["column_names"] for i in inspect(engine).get_indexes("policy_backtest_weekly")}
    assert indexes[INDEX_NAME] == INDEX_COLUMNS


def test_the_file_for_an_existing_database_adds_only_that_index():
    statements = split(INDEX_FILE.read_text(encoding="utf-8"))
    assert [" ".join(s.split()) for s in statements] == [
        "USE shelfwatch",
        f"CREATE INDEX {INDEX_NAME} ON policy_backtest_weekly (product_id, week_start)",
    ]
    # it runs on the tables as they were before the index
    engine = create_engine("sqlite:///:memory:", poolclass=StaticPool)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE policy_backtest_weekly (product_id TEXT, week_start DATE)"))
        conn.execute(text(statements[1]))
    assert [i["column_names"] for i in inspect(engine).get_indexes("policy_backtest_weekly")] == [INDEX_COLUMNS]
