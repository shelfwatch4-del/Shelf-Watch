"""Tests for scripts/doctor.py. No MySQL server, API server or network is used."""

from __future__ import annotations

import importlib.util
import re
from collections import namedtuple
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[1]
Version = namedtuple("Version", "major minor micro")


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("doctor", ROOT / "scripts" / "doctor.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def doc() -> ModuleType:
    """A fresh module per test, so FAILS and ROOT never leak between tests."""
    return _load()


def _write(path: Path, text: str = "x") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _fill_project(doc: ModuleType, root: Path) -> None:
    for name in doc.PROCESSED_FILES:
        _write(root / "data" / "processed" / name)
    for name in doc.MODEL_FILES:
        _write(root / "models" / name, '{"model_name": "lightgbm"}')
    _write(root / "data" / "raw" / "Online Retail.xlsx")


def test_python_311_passes(doc, monkeypatch, capsys) -> None:
    monkeypatch.setattr(doc.sys, "version_info", Version(3, 11, 9))
    doc.check_python()
    assert doc.FAILS == []
    assert "[ OK ] Python 3.11.9" in capsys.readouterr().out


@pytest.mark.parametrize("minor", [10, 12, 14])
def test_other_python_versions_fail_with_reason(doc, monkeypatch, minor) -> None:
    monkeypatch.setattr(doc.sys, "version_info", Version(3, minor, 0))
    doc.check_python()
    assert len(doc.FAILS) == 1
    message = doc.FAILS[0]
    assert f"Python 3.{minor}.0 found" in message
    assert "install Python 3.11" in message and "shap" in message and "holidays" in message


def test_versions_listing_and_mismatch(doc, monkeypatch, tmp_path, capsys) -> None:
    _write(tmp_path / "requirements.txt", "alpha==1.0\nbeta==2.0\ngamma==3.0\n\n# note\n")
    installed = {"alpha": "1.0", "beta": "9.9"}

    def fake_version(name: str) -> str:
        if name not in installed:
            raise doc.metadata.PackageNotFoundError(name)
        return installed[name]

    monkeypatch.setattr(doc, "ROOT", tmp_path)
    monkeypatch.setattr(doc.metadata, "version", fake_version)
    doc.print_versions()
    doc.check_packages()
    lines = [line.split() for line in capsys.readouterr().out.splitlines()]
    assert ["alpha", "1.0", "1.0"] in lines
    assert ["beta", "9.9", "2.0"] in lines
    assert ["gamma", "missing", "3.0"] in lines
    assert doc.FAILS == [
        "Pinned packages differ: beta 9.9 installed, need 2.0; gamma missing (need 3.0)"
    ]


def test_required_libraries_are_pinned(doc) -> None:
    names = {name.lower() for name, _, _ in doc.read_pins()}
    assert {"pandas", "numpy", "scikit-learn", "lightgbm", "fastapi", "sqlalchemy",
            "holidays", "httpx"} <= names


@pytest.mark.parametrize("name", ["Online Retail.xlsx", "Online Retail.parquet"])
def test_raw_file_present(doc, monkeypatch, tmp_path, name) -> None:
    _write(tmp_path / "data" / "raw" / name)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.check_raw_file()
    assert doc.FAILS == []


def test_raw_file_missing_or_empty(doc, monkeypatch, tmp_path) -> None:
    _write(tmp_path / "data" / "raw" / "Online Retail.xlsx", "")
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.check_raw_file()
    assert len(doc.FAILS) == 1 and "Raw file missing" in doc.FAILS[0]


def test_processed_missing_and_empty_are_named(doc, monkeypatch, tmp_path) -> None:
    _fill_project(doc, tmp_path)
    (tmp_path / "data" / "processed" / "metrics.csv").unlink()
    _write(tmp_path / "data" / "processed" / "predictions.csv", "")
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.check_processed()
    assert len(doc.FAILS) == 1
    assert "metrics.csv" in doc.FAILS[0] and "predictions.csv" in doc.FAILS[0]
    assert "basket_pairs.csv" not in doc.FAILS[0]


def test_processed_list_covers_api_required_files(doc) -> None:
    from api.main import REQUIRED_DATA_FILES

    required = {Path(p).name for p in REQUIRED_DATA_FILES if p.startswith("data/processed/")}
    assert required <= set(doc.PROCESSED_FILES)


def test_model_check_output_unchanged(doc, monkeypatch, tmp_path, capsys) -> None:
    _fill_project(doc, tmp_path)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.check_models()
    out = capsys.readouterr().out
    assert "[ OK ] models/ files present: " + ", ".join(doc.MODEL_FILES) in out
    assert "[ OK ] Served model (models/config.json): lightgbm" in out


def _stub_environment(doc: ModuleType, monkeypatch, env: dict) -> None:
    for name in ("check_python", "print_versions", "check_packages"):
        monkeypatch.setattr(doc, name, lambda: None)
    monkeypatch.setattr(doc, "load_env", lambda: env)
    monkeypatch.setattr(doc, "check_mysql", lambda env: None)
    monkeypatch.setattr(doc, "check_health", lambda base: None)


def test_summary_all_pass(doc, monkeypatch, tmp_path, capsys) -> None:
    _fill_project(doc, tmp_path)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    _stub_environment(doc, monkeypatch, {"DATABASE_URL": "mysql+pymysql://u:p@localhost/x"})
    assert doc.main([]) == 0
    out = capsys.readouterr().out
    assert out.startswith("OS: ")
    for label in ("Raw file", "Processed tables", "Model files", "Database"):
        assert f"PASS  {label}" in out
    assert out.rstrip().endswith("All checks passed.")


def test_summary_reports_failures(doc, monkeypatch, tmp_path, capsys) -> None:
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    _stub_environment(doc, monkeypatch, {})
    assert doc.main([]) == 1
    out = capsys.readouterr().out
    for label in ("Raw file", "Processed tables", "Model files", "Database"):
        assert f"FAIL  {label}" in out
    assert "check(s) FAILED." in out


def test_summary_database_fails_when_mysql_check_fails(doc, monkeypatch, tmp_path, capsys) -> None:
    _fill_project(doc, tmp_path)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    _stub_environment(doc, monkeypatch, {"DATABASE_URL": "mysql+pymysql://u:p@localhost/x"})
    monkeypatch.setattr(doc, "check_mysql", lambda env: doc.fail("MySQL not reachable"))
    assert doc.main([]) == 1
    out = capsys.readouterr().out
    assert "FAIL  Database" in out and "PASS  Raw file" in out


def test_versions_only_skips_env_database_and_server(doc, monkeypatch, capsys) -> None:
    def forbidden(*args: object) -> None:
        raise AssertionError("must not run with --versions-only")

    for name in ("load_env", "check_mysql", "check_health", "check_raw_file"):
        monkeypatch.setattr(doc, name, forbidden)
    monkeypatch.setattr(doc, "check_python", lambda: None)
    monkeypatch.setattr(doc, "check_packages", lambda: None)
    assert doc.main(["--versions-only"]) == 0
    out = capsys.readouterr().out
    assert "OS: " in out and "lightgbm" in out and "Summary" not in out


def test_model_list_covers_api_required_files(doc) -> None:
    from api.main import REQUIRED_DATA_FILES

    required = {Path(p).name for p in REQUIRED_DATA_FILES if p.startswith("models/")}
    assert "tuned_params.json" in required
    assert required <= set(doc.MODEL_FILES)


@pytest.mark.parametrize("damage", ["missing", "empty"])
@pytest.mark.parametrize(
    "name",
    ["best_model.joblib", "q10.joblib", "q90.joblib", "config.json", "feature_list.json",
     "tuned_params.json", "ablation.json", "interval_coverage.json"],
)
def test_each_missing_or_empty_model_file_is_named(doc, monkeypatch, tmp_path, name, damage) -> None:
    _fill_project(doc, tmp_path)
    target = tmp_path / "models" / name
    target.unlink(missing_ok=True)
    if damage == "empty":
        _write(target, "")
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.check_models()
    named = [m for m in doc.FAILS if m.startswith("models/ files missing or empty: ")]
    assert named == [f"models/ files missing or empty: {name}"]


class _Result:
    def __init__(self, value) -> None:
        self.value = value

    def scalar(self):
        return self.value

    def __iter__(self):
        return iter(self.value)


class _FakeMySql:
    """Stands in for the SQLAlchemy engine and connection: every table exists, counts are given."""

    def __init__(self, tables, counts) -> None:
        self.tables, self.counts = tables, counts

    def connect(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc) -> None:
        return None

    def execute(self, statement):
        sql = str(statement)
        if sql == "SHOW TABLES":
            return _Result([(t,) for t in self.tables])
        if "DISTINCT product_id" in sql:
            return _Result(100)
        return _Result(self.counts.get(sql.split("`")[1], 1))


def _check_fake_database(doc, monkeypatch, capsys, counts, absent=()) -> str:
    import sqlalchemy

    schema = (ROOT / "sql" / "schema.sql").read_text(encoding="utf-8")
    tables = [t for t in re.findall(r"CREATE TABLE IF NOT EXISTS\s+(\w+)", schema) if t not in absent]
    monkeypatch.setattr(sqlalchemy, "create_engine", lambda *a, **k: _FakeMySql(tables, counts))
    doc.check_mysql({"DATABASE_URL": "mysql+pymysql://u:p@localhost/x"})
    return capsys.readouterr().out


def test_empty_inventory_prints_how_to_load_it_and_does_not_fail(doc, monkeypatch, capsys) -> None:
    out = _check_fake_database(doc, monkeypatch, capsys, {"inventory_levels": 0})
    hints = [line for line in out.splitlines() if line.startswith("[HINT]")]
    assert len(hints) == 1
    assert r"venv\Scripts\python.exe scripts\reset_demo.py" in hints[0]
    for word in ("stock", "plans", "orders", "logs"):
        assert word in hints[0]
    assert doc.FAILS == []


@pytest.mark.parametrize("counts, absent", [({"inventory_levels": 5}, ()), ({"purchase_orders": 0}, ()),
                                            ({}, ("inventory_levels",))])
def test_no_inventory_hint_otherwise(doc, monkeypatch, capsys, counts, absent) -> None:
    assert "[HINT]" not in _check_fake_database(doc, monkeypatch, capsys, counts, absent)


def test_the_hint_command_exists(doc) -> None:
    assert (ROOT / "scripts" / "reset_demo.py").is_file()


# --- F11 finding 7: the TEST_DATABASE_URL warning and the health line name the database in use ------


def _env_file(tmp_path: Path, extra: str = "") -> None:
    _write(tmp_path / ".env", "API_KEY=abcdefghijklmnopqrst\nDATABASE_URL=mysql+pymysql://u:p@localhost/x\n" + extra)


def test_test_database_url_warning_is_prominent_and_states_the_consequence(doc, monkeypatch, tmp_path, capsys) -> None:
    _env_file(tmp_path, "TEST_DATABASE_URL=sqlite:///:memory:\n")
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.load_env()
    lines = [l for l in capsys.readouterr().out.splitlines() if l.startswith("[WARN]")]
    assert len(lines) == 1 and len(doc.WARNS) == 1 and not doc.FAILS
    line = lines[0]
    for needle in ("TEST_DATABASE_URL", "instead of MySQL", "SQLite", "'degraded'", "nothing is saved to MySQL", "ignores that line", "Remove the line"):
        assert needle in line, needle
    # api/db.py ignores the .env line (CR-021 follow-up, Task M18), so the warning must not say it is read
    assert "reads it from .env" not in line
    assert "(which blanks it)" not in line


def test_no_warning_when_test_database_url_is_absent(doc, monkeypatch, tmp_path, capsys) -> None:
    _env_file(tmp_path)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    doc.load_env()
    assert "[WARN]" not in capsys.readouterr().out and doc.WARNS == []


def test_warning_is_repeated_in_the_summary_and_is_not_a_failure(doc, monkeypatch, tmp_path, capsys) -> None:
    _fill_project(doc, tmp_path)
    monkeypatch.setattr(doc, "ROOT", tmp_path)
    _stub_environment(doc, monkeypatch, {"DATABASE_URL": "mysql+pymysql://u:p@localhost/x"})

    def env_with_warning() -> dict:
        doc.warn(doc.TEST_DATABASE_URL_WARNING)
        return {"DATABASE_URL": "mysql+pymysql://u:p@localhost/x"}

    monkeypatch.setattr(doc, "load_env", env_with_warning)
    assert doc.main([]) == 0
    out = capsys.readouterr().out
    assert out.count(doc.TEST_DATABASE_URL_WARNING) == 2
    assert out.index("Warnings") < out.rindex("All checks passed.")
    assert out.rstrip().endswith("All checks passed.")


class _Reply:
    def __init__(self, status_code: int, body: dict) -> None:
        self.status_code, self._body = status_code, body

    def json(self) -> dict:
        return self._body


def _health(doc, monkeypatch, status_code: int, body: dict, capsys) -> str:
    import httpx

    monkeypatch.setattr(httpx, "get", lambda *a, **k: _Reply(status_code, body))
    doc.check_health("http://x")
    return capsys.readouterr().out


def test_health_line_names_the_driver_when_ok(doc, monkeypatch, capsys) -> None:
    out = _health(doc, monkeypatch, 200, {"status": "ok", "database": {"driver": "mysql"}}, capsys)
    assert "[ OK ] GET http://x/health -> ok (database: mysql)" in out and not doc.FAILS


def test_health_on_sqlite_is_a_failure_that_says_so(doc, monkeypatch, capsys) -> None:
    out = _health(doc, monkeypatch, 200, {"status": "degraded", "database": {"driver": "sqlite"}}, capsys)
    assert len(doc.FAILS) == 1 and "sqlite" in doc.FAILS[0] and "clear TEST_DATABASE_URL in the shell" in doc.FAILS[0]
    assert "[FAIL]" in out
