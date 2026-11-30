"""tests/test_load_mysql_target.py - Which database load_mysql.py and reset_demo.py write to.

The loading and reset functions are replaced, so nothing connects. All URLs are dummies.
"""

import sys

import pytest

import scripts.load_mysql
import scripts.reset_demo

ENV_URL = "mysql+pymysql://envuser:env-secret@db.invalid:3306/env_db"
CLI_URL = "mysql+pymysql://cliuser:cli-secret@db.invalid:3306/cli_db"

SCRIPTS = [
    pytest.param(scripts.load_mysql, "load_mysql", id="load_mysql"),
    pytest.param(scripts.reset_demo, "reset_demo", id="reset_demo"),
]


@pytest.fixture
def run_main(monkeypatch):
    """Run a script's main() with its worker replaced; return the engines it received."""

    def _run(module, worker, *argv):
        engines = []

        def fake_worker(*args, **kwargs):
            engines.append(kwargs.get("engine_instance", args[0] if args else None))
            return {}

        monkeypatch.setattr(module, worker, fake_worker)
        monkeypatch.setattr(sys, "argv", [f"{worker}.py", *argv])
        module.main()
        return engines

    return _run


@pytest.fixture(autouse=True)
def env_urls(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", ENV_URL)
    monkeypatch.setenv("TEST_DATABASE_URL", "sqlite:///:memory:")


@pytest.mark.parametrize("module, worker", SCRIPTS)
def test_database_url_wins_over_test_database_url(run_main, capsys, module, worker):
    (engine,) = run_main(module, worker)
    assert engine.url.drivername == "mysql+pymysql"
    assert engine.url.database == "env_db"
    out = capsys.readouterr().out
    assert "driver=mysql+pymysql" in out
    assert "database=env_db" in out
    for private in ("env-secret", "envuser", "db.invalid"):
        assert private not in out


@pytest.mark.parametrize("module, worker", SCRIPTS)
def test_url_argument_overrides(run_main, capsys, module, worker):
    (engine,) = run_main(module, worker, "--url", CLI_URL)
    assert engine.url.database == "cli_db"
    out = capsys.readouterr().out
    assert "database=cli_db" in out
    assert "cli-secret" not in out


@pytest.mark.parametrize("module, worker", SCRIPTS)
def test_missing_database_url_stops(run_main, monkeypatch, module, worker):
    # An empty value, not delenv: load_dotenv() must not be able to refill it.
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(SystemExit) as stop:
        run_main(module, worker)
    assert "DATABASE_URL is not set" in str(stop.value.code)


@pytest.mark.parametrize("module, worker", SCRIPTS)
def test_unparseable_url_is_not_echoed(run_main, capsys, module, worker):
    with pytest.raises(SystemExit) as stop:
        run_main(module, worker, "--url", "not a url secret-value")
    assert "secret-value" not in str(stop.value.code)
    assert "secret-value" not in capsys.readouterr().out


@pytest.mark.parametrize("module, worker", SCRIPTS)
def test_call_without_engine_uses_database_url(monkeypatch, module, worker):
    class Stop(Exception):
        pass

    seen = []

    def fake_init_db(engine):
        seen.append(engine)
        raise Stop  # stop before anything connects

    monkeypatch.setattr(module, "init_db", fake_init_db)
    with pytest.raises(Stop):
        getattr(module, worker)()
    assert seen[0].url.database == "env_db"
