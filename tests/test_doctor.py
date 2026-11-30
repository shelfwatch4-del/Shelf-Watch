"""Tests for scripts/doctor.py. No MySQL server, API server or network is used."""

from __future__ import annotations

import importlib.util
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
