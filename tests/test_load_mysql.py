"""tests/test_load_mysql.py - Tests for scripts/load_mysql.py and scripts/reset_demo.py."""

import json
import shutil
import subprocess
import sys
from pathlib import Path
import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api.models import (
    ApiLog,
    InventoryLevel,
    PlanLine,
    PurchaseOrder,
    ReplenishmentPlan,
)
from scripts.load_mysql import REFERENCE_TABLES, load_mysql
from scripts.reset_demo import SYSTEM_TABLES, reset_demo


@pytest.fixture
def sqlite_engine():
    """Create an isolated in-memory SQLite database engine."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    return engine


def test_load_mysql_populates_all_tables(sqlite_engine):
    """Verify load_mysql populates all reference tables from data files."""
    counts = load_mysql(
        engine_instance=sqlite_engine,
        data_dir_path="data/processed",
        mock_dir_path="data/mock",
        raw_path_str="data/raw/Online Retail.parquet",
    )

    # Verify all 21 reference tables are present and non-empty
    for tbl in REFERENCE_TABLES:
        assert tbl in counts, f"Missing table {tbl} in load_mysql counts"
        assert counts[tbl] > 0, f"Table {tbl} has 0 rows"

    # Verify FR-DS-2: transactions_top100 has NO CustomerID column, has has_customer flag
    inspector = inspect(sqlite_engine)
    tx_cols = [c["name"] for c in inspector.get_columns("transactions_top100")]
    assert "CustomerID" not in tx_cols
    assert "customer_id" not in tx_cols
    assert "has_customer" in tx_cols
    assert "is_cancelled" in tx_cols
    assert "quantity_capped" in tx_cols

    # Verify FR-DS-3: data_sources has primary, supporting, calendar
    with sqlite_engine.connect() as conn:
        sources = conn.execute(text("SELECT name, role FROM data_sources ORDER BY id;")).fetchall()
        assert len(sources) == 3
        roles = {s[1] for s in sources}
        assert roles == {"primary", "supporting", "calendar"}

        # Verify pipeline_log has cleaning funnel steps with descriptive notes
        logs = conn.execute(text("SELECT step, rows_remaining, note FROM pipeline_log;")).fetchall()
        assert len(logs) >= 8
        for l in logs:
            assert l[2] is not None and len(str(l[2])) > 0, f"Missing note for step {l[0]}"


def test_foreign_key_integrity(sqlite_engine):
    """Verify all child tables reference valid product_ids in products table."""
    load_mysql(
        engine_instance=sqlite_engine,
        data_dir_path="data/processed",
        mock_dir_path="data/mock",
        raw_path_str="data/raw/Online Retail.parquet",
    )

    child_tables = [
        "weekly_demand",
        "next_week_forecast",
        "product_intelligence",
        "enrichment_weekly",
        "transactions_top100",
    ]

    with sqlite_engine.connect() as conn:
        for tbl in child_tables:
            query = f"""
                SELECT DISTINCT c.product_id
                FROM {tbl} c
                LEFT JOIN products p ON c.product_id = p.product_id
                WHERE p.product_id IS NULL;
            """
            orphans = conn.execute(text(query)).fetchall()
            assert len(orphans) == 0, f"Found orphan product_ids in {tbl}: {orphans}"


def test_load_mysql_idempotent(sqlite_engine):
    """Verify load_mysql is idempotent: second run gives identical row counts."""
    counts_first = load_mysql(
        engine_instance=sqlite_engine,
        data_dir_path="data/processed",
        mock_dir_path="data/mock",
        raw_path_str="data/raw/Online Retail.parquet",
    )

    counts_second = load_mysql(
        engine_instance=sqlite_engine,
        data_dir_path="data/processed",
        mock_dir_path="data/mock",
        raw_path_str="data/raw/Online Retail.parquet",
    )

    assert counts_first == counts_second, "Second load_mysql run produced differing row counts"


def test_reset_demo_clears_and_reseeds(sqlite_engine):
    """Verify reset_demo clears system tables and restores exactly the 5 stock and 4 PO rows."""
    # First load base tables (products needed for foreign keys)
    load_mysql(
        engine_instance=sqlite_engine,
        data_dir_path="data/processed",
        mock_dir_path="data/mock",
        raw_path_str="data/raw/Online Retail.parquet",
    )

    SessionLocal = sessionmaker(bind=sqlite_engine)
    session = SessionLocal()

    # Add extra dummy rows to test that reset clears them
    import datetime
    extra_plan = ReplenishmentPlan(week_start=datetime.date(2021, 1, 1), status="Draft", note="Test plan")
    session.add(extra_plan)
    session.commit()

    session.add(PlanLine(plan_id=extra_plan.id, product_id="85123A", quantity=5))
    session.commit()

    extra_log = ApiLog(request_id="test-clear", method="GET", path="/api/health", status=200, duration_ms=10.0)
    session.add(extra_log)
    session.commit()
    session.close()

    # Run reset_demo
    counts = reset_demo(sqlite_engine)

    assert counts["inventory_levels"] == 5
    assert counts["purchase_orders"] == 4
    assert counts["replenishment_plans"] == 0
    assert counts["plan_lines"] == 0
    assert counts["prediction_log"] == 0
    assert counts["api_logs"] == 0

    # Verify order statuses
    with sqlite_engine.connect() as conn:
        statuses = conn.execute(text("SELECT status FROM purchase_orders;")).fetchall()
        status_set = {s[0] for s in statuses}
        assert status_set == {"Pending", "Approved", "Received", "Cancelled"}


# ---------------------------------------------------------------- model_registry comes from the saved files

ROOT = Path(__file__).resolve().parent.parent
REGISTRY_FILES = ("config.json", "feature_list.json", "best_model.joblib")


@pytest.fixture
def models_dir(tmp_path):
    """A private copy of the files the registry row is read from."""
    target = tmp_path / "models"
    target.mkdir()
    for name in REGISTRY_FILES:
        shutil.copy(ROOT / "models" / name, target / name)
    return target


def _load(engine, models_dir):
    return load_mysql(
        engine_instance=engine,
        raw_path_str="data/raw/__absent__.parquet",
        models_dir_path=str(models_dir),
    )


def _registry(engine):
    with engine.connect() as conn:
        rows = conn.execute(text(
            "SELECT model_name, target_mode, feature_groups, trained_on, file_path, library_versions, is_active"
            " FROM model_registry"
        )).mappings().all()
    return [dict(r, library_versions=json.loads(r["library_versions"])) for r in rows]


def _edit_config(models_dir, change):
    path = models_dir / "config.json"
    config = json.loads(path.read_text(encoding="utf-8"))
    change(config)
    path.write_text(json.dumps(config), encoding="utf-8")


def test_registry_is_the_one_served_model_of_the_saved_files(sqlite_engine):
    config = json.loads((ROOT / "models" / "config.json").read_text(encoding="utf-8"))
    counts = load_mysql(engine_instance=sqlite_engine, raw_path_str="data/raw/__absent__.parquet")
    assert counts["model_registry"] == 1
    assert _registry(sqlite_engine) == [{
        "model_name": config["model_name"],
        "target_mode": config["target_mode"],
        "feature_groups": "+".join(config["groups"]),
        "trained_on": config["train_end"],
        "file_path": "models/best_model.joblib",
        "library_versions": config["library_versions"],
        "is_active": 1,
    }]


def test_registry_follows_the_files(sqlite_engine, models_dir):
    _edit_config(models_dir, lambda c: c.update(
        target_mode="changed_mode", groups=["base", "g9"], train_end="2001-01-01", library_versions={"numpy": "0.1"}
    ))
    _load(sqlite_engine, models_dir)
    (row,) = _registry(sqlite_engine)
    assert (row["target_mode"], row["feature_groups"], row["trained_on"], row["library_versions"]) == (
        "changed_mode", "base+g9", "2001-01-01", {"numpy": "0.1"}
    )
    assert row["file_path"] == (models_dir / "best_model.joblib").as_posix()


@pytest.mark.parametrize("name", REGISTRY_FILES)
@pytest.mark.parametrize("damage", ["missing", "empty"])
def test_registry_names_a_missing_or_empty_file(sqlite_engine, models_dir, name, damage):
    if damage == "missing":
        (models_dir / name).unlink()
    else:
        (models_dir / name).write_bytes(b"")
    with pytest.raises(RuntimeError, match=name):
        _load(sqlite_engine, models_dir)


@pytest.mark.parametrize(
    "key", ["model_name", "target_mode", "groups", "train_end", "library_versions", "n_features", "components"]
)
def test_registry_names_a_missing_config_value(sqlite_engine, models_dir, key):
    _edit_config(models_dir, lambda c: c.pop(key))
    with pytest.raises(RuntimeError, match=key):
        _load(sqlite_engine, models_dir)


@pytest.mark.parametrize(
    "key, value", [("groups", "base+g3"), ("groups", ["base", 3]), ("library_versions", "numpy 2")]
)
def test_registry_rejects_a_value_of_the_wrong_shape(sqlite_engine, models_dir, key, value):
    _edit_config(models_dir, lambda c: c.update({key: value}))
    with pytest.raises(RuntimeError, match=key):
        _load(sqlite_engine, models_dir)


def test_a_failed_registry_read_leaves_the_database_untouched(sqlite_engine, models_dir):
    _load(sqlite_engine, models_dir)
    with sqlite_engine.begin() as conn:
        conn.execute(text("UPDATE model_registry SET model_name = 'kept'"))
    (models_dir / "config.json").unlink()
    with pytest.raises(RuntimeError, match="config.json"):
        _load(sqlite_engine, models_dir)
    assert [r["model_name"] for r in _registry(sqlite_engine)] == ["kept"]
    with sqlite_engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM products")).scalar() == 100


def test_command_line_stops_with_the_message_and_no_traceback(tmp_path, models_dir):
    (models_dir / "config.json").unlink()
    database = tmp_path / "loader.db"
    done = subprocess.run(
        [sys.executable, "-B", str(ROOT / "scripts" / "load_mysql.py"),
         "--url", f"sqlite:///{database.as_posix()}", "--models-dir", str(models_dir)],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert done.returncode != 0
    assert "config.json" in done.stderr and "Traceback" not in done.stderr
