"""tests/test_api_meta.py - Tests for Task B9 app skeleton, schemas, clean helper, and meta endpoints."""

from __future__ import annotations

import math
import os
from datetime import date, datetime
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api.db import get_db, init_db, seed_demo_data

from api.main import (
    REQUIRED_DATA_FILES,
    app,
    clean,
    data_store,
    load_application_data,
)


@pytest.fixture(scope="module")
def client():
    """TestClient with app lifespan, on a private in-memory SQLite seeded with the demo data,
    so results do not depend on what other test modules did to the shared database."""
    engine = create_engine(
        "sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    init_db(engine)
    seed_demo_data(engine)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def _override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    with TestClient(app) as test_client:
        app.dependency_overrides[get_db] = _override
        yield test_client
    app.dependency_overrides.pop(get_db, None)


# -----------------------------------------------------------------------------
# Unit Tests for clean(obj) Helper
# -----------------------------------------------------------------------------

def test_clean_helper_nan_and_inf():
    """Verify clean converts NaN, inf, -inf to None."""
    payload = {
        "nan_val": float("nan"),
        "inf_val": float("inf"),
        "neg_inf_val": float("-inf"),
        "np_nan": np.nan,
        "valid_val": 42.5,
    }
    cleaned = clean(payload)
    assert cleaned["nan_val"] is None
    assert cleaned["inf_val"] is None
    assert cleaned["neg_inf_val"] is None
    assert cleaned["np_nan"] is None
    assert cleaned["valid_val"] == 42.5


def test_clean_helper_numpy_types():
    """Verify clean converts numpy scalars and arrays to native Python types."""
    payload = {
        "np_int": np.int64(100),
        "np_float": np.float64(3.14159),
        "np_bool": np.bool_(True),
        "np_arr": np.array([1, 2, np.nan, 4]),
    }
    cleaned = clean(payload)
    assert isinstance(cleaned["np_int"], int)
    assert cleaned["np_int"] == 100
    assert isinstance(cleaned["np_float"], float)
    assert cleaned["np_float"] == 3.14159
    assert isinstance(cleaned["np_bool"], bool)
    assert cleaned["np_bool"] is True
    assert cleaned["np_arr"] == [1, 2, None, 4]


def test_clean_helper_dates_and_timestamps():
    """Verify clean converts dates and timestamps to ISO 8601 strings."""
    d = date(2011, 12, 5)
    dt = datetime(2011, 12, 5, 10, 30, 0)
    ts = pd.Timestamp("2011-12-05")
    payload = {"date": d, "datetime": dt, "timestamp": ts}
    cleaned = clean(payload)
    assert cleaned["date"] == "2011-12-05"
    assert cleaned["datetime"] == "2011-12-05T10:30:00"
    assert "2011-12-05" in cleaned["timestamp"]


def test_clean_helper_strips_customer_id():
    """Verify clean never exposes CustomerID in any capitalization or naming form."""
    payload = {
        "product_id": "85123A",
        "units": 50,
        "CustomerID": 12345,
        "customer_id": 67890,
        "CustomerID_alt": "allowed_key",
        "nested": {
            "customerid": 99999,
            "Customer_Id": 88888,
            "valid_field": "ok",
        },
        "items": [
            {"CustomerID": 111, "name": "Item 1"},
            {"customer_id": 222, "name": "Item 2"},
        ],
    }
    cleaned = clean(payload)
    assert "CustomerID" not in cleaned
    assert "customer_id" not in cleaned
    assert "customerid" not in cleaned["nested"]
    assert "Customer_Id" not in cleaned["nested"]
    assert cleaned["nested"]["valid_field"] == "ok"
    assert cleaned["items"][0] == {"name": "Item 1"}
    assert cleaned["items"][1] == {"name": "Item 2"}


# -----------------------------------------------------------------------------
# Endpoint Tests: GET /api/health and /health
# -----------------------------------------------------------------------------

@pytest.fixture
def reference_data(client: TestClient):
    """One next_week_forecast row, so the SQLite test database counts as 'has reference data'."""
    from api.models import NextWeekForecast, Product

    db = next(app.dependency_overrides[get_db]())
    pid = db.query(Product.product_id).first()[0]
    db.add(NextWeekForecast(product_id=pid, week_start=date(2011, 12, 5), forecast_weekly=1.0))
    db.commit()
    yield
    db.query(NextWeekForecast).delete()
    db.commit()
    db.close()


def test_health_endpoint(client: TestClient, reference_data):
    """Verify GET /api/health returns status ok and database table counts."""
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert "database" in data
    assert data["database"]["connected"] is True
    assert "tables" in data["database"]
    assert "inventory_levels" in data["database"]["tables"]
    assert data["database"]["tables"]["inventory_levels"] >= 5


# F11 finding 7: /health says which database driver is in use and is honest about SQLite fallback.

def test_health_reports_the_database_driver(client: TestClient):
    for path in ("/api/health", "/health"):
        assert client.get(path).json()["database"]["driver"] == "sqlite"


def test_health_is_degraded_on_sqlite_without_reference_data(client: TestClient):
    """The silent-fallback case: SQLite holds only the seeded demo rows, so the dashboard has no data."""
    body = client.get("/api/health").json()
    assert body["database"]["tables"]["next_week_forecast"] == 0
    assert body["database"]["connected"] is True
    assert body["database"]["driver"] == "sqlite"
    assert body["status"] == "degraded"


def test_health_is_ok_on_sqlite_with_reference_data(client: TestClient, reference_data):
    body = client.get("/api/health").json()
    assert body["database"]["tables"]["next_week_forecast"] == 1
    assert (body["status"], body["database"]["driver"]) == ("ok", "sqlite")


def test_health_only_sqlite_is_judged_by_reference_rows(client: TestClient, monkeypatch):
    """A MySQL server is not marked degraded by this rule; only the SQLite fallback is."""
    import api.main as main

    monkeypatch.setattr(main, "_database_driver", lambda db: "mysql")
    body = client.get("/api/health").json()
    assert (body["status"], body["database"]["driver"]) == ("ok", "mysql")


def test_health_root_alias(client: TestClient):
    """Verify GET /health root alias returns identical response to /api/health."""
    api_resp = client.get("/api/health")
    root_resp = client.get("/health")
    assert root_resp.status_code == 200
    assert root_resp.json() == api_resp.json()


def test_health_lists_multiple_tables(client: TestClient):
    tables = client.get("/api/health").json()["database"]["tables"]
    assert len(tables) > 1
    assert all(isinstance(v, int) for v in tables.values())


def test_health_degraded_when_db_unreachable(client: TestClient):
    from api.main import app, get_db

    class _Broken:
        def execute(self, *a, **k):
            raise RuntimeError("db down")

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = lambda: _Broken()
    try:
        for path in ("/api/health", "/health"):
            r = client.get(path)
            assert r.status_code == 200
            assert r.json() == {
                "status": "degraded",
                "database": {"connected": False, "driver": "sqlite", "tables": {}},
            }
    finally:
        if previous is not None:
            app.dependency_overrides[get_db] = previous
        else:
            app.dependency_overrides.pop(get_db, None)


# -----------------------------------------------------------------------------
# Endpoint Tests: GET /api/disclaimer
# -----------------------------------------------------------------------------

def test_disclaimer_endpoint(client: TestClient):
    """Verify GET /api/disclaimer returns the exact mandatory disclaimer text."""
    response = client.get("/api/disclaimer")
    assert response.status_code == 200
    data = response.json()
    expected_text = (
        "Inventory levels are simulated. The dataset contains sales only, "
        "not stock-on-hand. Risk flags show how the rule behaves under the "
        "stated assumptions, not real stock positions."
    )
    assert data["text"] == expected_text


# -----------------------------------------------------------------------------
# Endpoint Tests: GET /api/model-info
# -----------------------------------------------------------------------------

def test_model_info_endpoint(client: TestClient):
    """Verify GET /api/model-info returns all required contract fields."""
    response = client.get("/api/model-info")
    assert response.status_code == 200
    data = response.json()

    # Core metadata fields
    assert "model_name" in data
    assert data["model_name"] == "ensemble"
    assert "target_mode" in data
    assert "feature_groups" in data
    assert isinstance(data["feature_groups"], list)
    assert "trained_on" in data
    assert "test_start" in data

    # Headline metrics
    assert "headline_metrics" in data
    metrics = data["headline_metrics"]
    for m in ["MAE", "RMSE", "WAPE", "bias"]:
        assert m in metrics
        assert isinstance(metrics[m], (int, float))

    # Ablation entries
    assert "ablation" in data
    assert isinstance(data["ablation"], list)
    if data["ablation"]:
        entry = data["ablation"][0]
        assert "groups" in entry
        assert "val_wape" in entry
        assert "val_bias" in entry

    # Interval coverage
    assert "interval_coverage" in data
    assert "val" in data["interval_coverage"]
    assert "test" in data["interval_coverage"]
    assert isinstance(data["interval_coverage"]["val"], (int, float))
    assert isinstance(data["interval_coverage"]["test"], (int, float))

    # Policy backtest
    assert "policy_backtest" in data
    assert isinstance(data["policy_backtest"], list)
    if data["policy_backtest"]:
        pb = data["policy_backtest"][0]
        assert "policy" in pb
        assert "lead_time_weeks" in pb
        assert "fill_rate" in pb
        assert "stockout_weeks" in pb
        assert "avg_on_hand" in pb
        assert "unmet_units" in pb

    # Library versions
    assert "library_versions" in data
    assert isinstance(data["library_versions"], dict)

    # Kaggle links structure
    assert "kaggle" in data
    assert "dataset_url" in data["kaggle"]
    assert "notebook_url" in data["kaggle"]
    assert "model_url" in data["kaggle"]


def test_model_info_kaggle_env(client: TestClient):
    """Verify Kaggle URLs read from environment variables or default to empty string."""
    env_vars = {
        "KAGGLE_DATASET_URL": "https://kaggle.com/datasets/shelfwatch",
        "KAGGLE_NOTEBOOK_URL": "https://kaggle.com/code/shelfwatch-nb",
        "KAGGLE_MODEL_URL": "https://kaggle.com/models/shelfwatch-ensemble",
    }
    with patch.dict(os.environ, env_vars, clear=False):
        response = client.get("/api/model-info")
        assert response.status_code == 200
        kaggle = response.json()["kaggle"]
        assert kaggle["dataset_url"] == env_vars["KAGGLE_DATASET_URL"]
        assert kaggle["notebook_url"] == env_vars["KAGGLE_NOTEBOOK_URL"]
        assert kaggle["model_url"] == env_vars["KAGGLE_MODEL_URL"]

    # When unset, defaults to empty strings
    with patch.dict(os.environ, {"KAGGLE_DATASET_URL": "", "KAGGLE_NOTEBOOK_URL": "", "KAGGLE_MODEL_URL": ""}):
        response = client.get("/api/model-info")
        assert response.status_code == 200
        kaggle = response.json()["kaggle"]
        assert kaggle["dataset_url"] == ""
        assert kaggle["notebook_url"] == ""
        assert kaggle["model_url"] == ""


# -----------------------------------------------------------------------------
# Missing Required File Check Test
# -----------------------------------------------------------------------------

def test_missing_required_file_stops_startup(tmp_path: Path):
    """Verify load_application_data raises descriptive RuntimeError when a required file is missing."""
    # Pass an empty directory
    with pytest.raises(RuntimeError) as exc_info:
        load_application_data(base_dir=tmp_path)

    err_msg = str(exc_info.value)
    assert "Missing required file:" in err_msg
    # Ensure command name is included in message
    assert "Run '" in err_msg


# -----------------------------------------------------------------------------
# B21: root aliases return identical bodies; mirrors Postman "00 mentor flow"
# -----------------------------------------------------------------------------

_MENTOR_BODY = {"product_id": "85123A", "lead_time_weeks": 1, "service_level": 0.95, "on_hand": None}


def test_root_and_api_health_identical(client: TestClient):
    assert client.get("/health").json() == client.get("/api/health").json()


def test_root_and_api_predict_identical(client: TestClient):
    a = client.post("/api/predict", json=_MENTOR_BODY)
    r = client.post("/predict", json=_MENTOR_BODY)
    assert a.status_code == r.status_code == 200
    assert a.json() == r.json()


def test_postman_mentor_flow_assertions(client: TestClient, reference_data):
    h = client.get("/health")
    assert h.status_code == 200
    j = h.json()
    assert j["status"] == "ok"
    assert j["database"]["connected"] is True
    assert len(j["database"]["tables"]) > 0

    p = client.post("/predict", json=_MENTOR_BODY)
    assert p.status_code == 200
    j = p.json()
    for k in ("forecast_weekly", "risk_level", "action"):
        assert k in j
    assert j["risk_level"] in ("HIGH", "MEDIUM", "LOW")
    assert j["forecast_p10"] <= j["forecast_weekly"] <= j["forecast_p90"]
