"""Tests for Task B3a / CR-006: model information in GET /api/model-info.

The weights, features and stored fold scores are compared with the model files themselves.
"""

from __future__ import annotations

import json
import logging
import shutil
from datetime import date
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api import model_info
from api.db import get_db, init_db
from api.main import OPTIONAL_DATA_FILES, REQUIRED_DATA_FILES, app, data_store, load_application_data
from api.models import NextWeekForecast, WeeklyDemand
from scripts.load_mysql import load_mysql

ROOT = Path(__file__).resolve().parent.parent
OOF_FILE = "models/oof_val_predictions.csv"


def _read(rel: str):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


def _sqlite(create_tables: bool = True):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    if create_tables:
        init_db(engine)
    return sessionmaker(bind=engine, autoflush=False)


def _use_db(session_factory):
    def _db():
        s = session_factory()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _db


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as tc:
        yield tc


@pytest.fixture(autouse=True)
def _restore_overrides():
    before = dict(app.dependency_overrides)
    yield
    app.dependency_overrides.clear()
    app.dependency_overrides.update(before)


@pytest.fixture()
def info(client):
    _use_db(_sqlite())
    response = client.get("/api/model-info")
    assert response.status_code == 200
    return response.json()


@pytest.fixture()
def tree(tmp_path: Path) -> Path:
    """A private copy of every file the API loads at start-up."""
    for rel in [*REQUIRED_DATA_FILES, *OPTIONAL_DATA_FILES, OOF_FILE]:
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / rel, target)
    return tmp_path


def _edit(tree: Path, rel: str, change) -> None:
    path = tree / rel
    data = json.loads(path.read_text(encoding="utf-8"))
    change(data)
    path.write_text(json.dumps(data), encoding="utf-8")


# ---------------------------------------------------------------- the new fields and their sources


def test_weights_features_and_version_match_the_model_files(info):
    config = _read("models/config.json")
    assert info["components"] == config["components"]
    assert info["data_version"] == config["data_version"]
    assert info["trained_on"] == config["train_end"]
    assert info["features"] == _read("models/feature_list.json")
    assert len(info["features"]) == config["n_features"]


def test_feature_list_is_the_one_the_model_was_fitted_on():
    model = joblib.load(ROOT / "models" / "best_model.joblib")
    assert list(model.feature_names_in_) == _read("models/feature_list.json")


def test_changed_files_change_the_response(client, tree, monkeypatch):
    weights = {"ridge_raw": 0.6, "moving_avg_4": 0.4}
    _edit(tree, "models/config.json", lambda c: c.update(components=weights, data_version="9.9"))
    _edit(tree, "models/feature_list.json", lambda f: f.reverse())
    store = load_application_data(base_dir=tree)
    for name in ("config", "feature_list", "fold_scores"):
        monkeypatch.setattr(data_store, name, getattr(store, name))
    _use_db(_sqlite())
    body = client.get("/api/model-info").json()
    assert body["components"] == weights
    assert body["data_version"] == "9.9"
    assert body["features"] == _read("models/feature_list.json")[::-1]


def test_explanation_uses_the_configured_weights(client, monkeypatch):
    sessions = _sqlite(create_tables=False)
    load_mysql(engine_instance=sessions.kw["bind"], raw_path_str="data/raw/__absent__.parquet")
    _use_db(sessions)
    pid = client.get("/api/products").json()[0]["product_id"]
    served = client.get(f"/api/explain/{pid}").json()

    def explain(ridge: float, moving_avg: float):
        components = {"ridge_raw": ridge, "moving_avg_4": moving_avg}
        monkeypatch.setattr(data_store, "config", dict(data_store.config, components=components))
        return client.get(f"/api/explain/{pid}").json()

    ridge_only, ma_only, mixed = explain(1.0, 0.0), explain(0.0, 1.0), explain(0.6, 0.4)
    assert "0.8 x Ridge + 0.2 x roll_mean_4" in served["caption"]
    assert "0.6 x Ridge + 0.4 x roll_mean_4" in mixed["caption"] and "0.8" not in mixed["caption"]
    want = 0.6 * ridge_only["model_output"] + 0.4 * ma_only["model_output"]
    assert mixed["model_output"] == pytest.approx(want, abs=1e-6)


# ---------------------------------------------------------------- a config that lacks them fails clearly


@pytest.mark.parametrize(
    "key", ["model_name", "target_mode", "groups", "train_end", "test_start", "data_version",
            "library_versions", "n_features", "components"]
)
def test_start_up_names_the_missing_config_key(tree, key):
    _edit(tree, "models/config.json", lambda c: c.pop(key))
    with pytest.raises(RuntimeError) as exc:
        load_application_data(base_dir=tree)
    assert "models/config.json" in str(exc.value) and key in str(exc.value)


@pytest.mark.parametrize(
    "components,words",
    [
        ({"ridge_raw": 1.0}, "moving_avg_4"),
        ({"ridge_raw": 0.8, "moving_avg_4": 0.3}, "sum to 1"),
        ({"ridge_raw": 1.2, "moving_avg_4": -0.2}, "moving_avg_4"),
        ({"ridge_raw": "0.8", "moving_avg_4": 0.2}, "ridge_raw"),
        ({"ridge_raw": 0.7, "moving_avg_4": 0.2, "naive": 0.1}, "naive"),
    ],
)
def test_start_up_rejects_unusable_weights(tree, components, words):
    _edit(tree, "models/config.json", lambda c: c.update(components=components))
    with pytest.raises(RuntimeError) as exc:
        load_application_data(base_dir=tree)
    assert "components" in str(exc.value) and words in str(exc.value)


@pytest.mark.parametrize("change", [lambda f: f.pop(), lambda f: f.append(f[0]), lambda f: f.clear()])
def test_start_up_rejects_a_wrong_feature_list(tree, change):
    _edit(tree, "models/feature_list.json", change)
    with pytest.raises(RuntimeError, match="models/feature_list.json"):
        load_application_data(base_dir=tree)


@pytest.mark.parametrize("rel", ["models/feature_list.json", "models/tuned_params.json"])
def test_start_up_needs_the_model_files(tree, rel):
    (tree / rel).unlink()
    with pytest.raises(RuntimeError, match=f"Missing required file: '{rel}'"):
        load_application_data(base_dir=tree)


def test_start_up_needs_stored_fold_scores(tree):
    _edit(tree, "models/tuned_params.json", lambda t: t["candidates"]["ridge_raw"].pop("fold_scores"))
    with pytest.raises(RuntimeError, match="ridge_raw.*fold_scores"):
        load_application_data(base_dir=tree)


# ---------------------------------------------------------------- fold scores


def _tuned_candidates():
    return {k: v for k, v in _read("models/tuned_params.json")["candidates"].items() if "fold_scores" in v}


def test_fold_scores_stored_and_rebuilt(info):
    scores = info["fold_scores"]
    assert (scores["metric"], scores["split"]) == ("WAPE", "validation")
    by_name = {c["candidate"]: c for c in scores["candidates"]}
    stored = _tuned_candidates()
    assert set(by_name) == set(stored) | {"ensemble"}
    for name, entry in stored.items():
        got = by_name[name]
        assert got["source"] == "stored" and got["served"] is False
        assert got["folds"] == entry["fold_scores"]
        assert got["fold_mean_wape"] == pytest.approx(entry["mean_val_wape"], abs=1e-12)

    ensemble = by_name["ensemble"]
    assert ensemble["source"] == "rebuilt" and ensemble["served"] is True
    assert [round(v, 4) for v in ensemble["folds"]] == [0.5641, 0.5289, 0.5257, 0.5427, 0.4677]
    assert round(ensemble["fold_mean_wape"], 4) == 0.5259
    assert round(ensemble["pooled_wape"], 4) == 0.5238
    metrics = pd.read_csv(ROOT / "data" / "processed" / "metrics.csv")
    row = metrics[(metrics["model_name"] == "ensemble") & (metrics["split"] == "val")].iloc[0]
    assert round(ensemble["pooled_wape"], 4) == round(float(row["WAPE"]), 4)
    assert scores["note"] == (
        "fold_mean_wape and pooled_wape differ because one averages the 5 folds and the other pools all rows."
    )


def _inputs():
    oof = pd.read_csv(ROOT / OOF_FILE, dtype={"product_id": str})
    return _read("models/tuned_params.json"), oof


def _assert_stored_only(scores, caplog):
    assert {c["candidate"] for c in scores["candidates"]} == set(_tuned_candidates())
    assert all(c["source"] == "stored" and c["pooled_wape"] is None for c in scores["candidates"])
    assert scores["note"].startswith("Only the stored fold scores are given")
    assert "model-info fold scores" in caplog.text


def test_fold_scores_not_rebuilt_when_a_stored_set_does_not_match(caplog):
    tuned, oof = _inputs()
    tuned["candidates"]["lightgbm_raw"]["fold_scores"][2] += 1e-6
    scores = model_info.build_fold_scores(tuned, oof, "ensemble")
    _assert_stored_only(scores, caplog)
    assert "lightgbm_raw" in scores["note"]


@pytest.mark.parametrize(
    "broken",
    [
        lambda oof: None,
        lambda oof: oof.drop(columns=["predicted"]),
        lambda oof: oof[oof["candidate"] != "ensemble"],
        lambda oof: oof[oof["candidate"] != "ridge_raw"],
        lambda oof: oof.assign(predicted=np.nan),
    ],
)
def test_fold_scores_not_rebuilt_from_unusable_predictions(caplog, broken):
    tuned, oof = _inputs()
    _assert_stored_only(model_info.build_fold_scores(tuned, broken(oof), "ensemble"), caplog)


def test_start_up_without_saved_predictions_still_works(tree):
    (tree / OOF_FILE).unlink()
    store = load_application_data(base_dir=tree)
    assert "missing or unreadable" in store.fold_scores["note"]
    assert {c["candidate"] for c in store.fold_scores["candidates"]} == set(_tuned_candidates())


# ---------------------------------------------------------------- data_to and forecast_week


def test_data_weeks_come_from_the_database(client):
    sessions = _sqlite()
    with sessions() as s:
        for week in (date(2011, 10, 31), date(2011, 11, 7)):
            s.add(WeeklyDemand(product_id="X", week_start=week, units=1, orders=1, customers=1, avg_price=1))
        s.add(NextWeekForecast(product_id="X", week_start=date(2011, 11, 14), forecast_weekly=1.0))
        s.commit()
    _use_db(sessions)
    body = client.get("/api/model-info").json()
    assert (body["data_to"], body["forecast_week"]) == ("2011-11-07", "2011-11-14")


def test_data_weeks_are_null_for_empty_tables(info):
    assert info["data_to"] is None and info["forecast_week"] is None


class _BrokenSession:
    def query(self, *args, **kwargs):
        raise RuntimeError("db down")

    def close(self):
        pass


@pytest.mark.parametrize("factory", [lambda: _BrokenSession, lambda: _sqlite(create_tables=False)])
def test_model_info_answers_when_the_lookup_fails(client, caplog, factory):
    _use_db(factory())
    with caplog.at_level(logging.WARNING, logger="api.main"):
        response = client.get("/api/model-info")
    assert response.status_code == 200
    body = response.json()
    assert body["data_to"] is None and body["forecast_week"] is None
    assert body["components"] and body["features"] and body["fold_scores"]["candidates"]
    assert "data week lookup failed" in caplog.text


# ---------------------------------------------------------------- headline metrics and coverage: stored or null

KEYS = ("MAE", "RMSE", "WAPE", "bias")


def _stored_metrics() -> pd.DataFrame:
    return pd.read_csv(ROOT / "data" / "processed" / "metrics.csv")


def _served_test(frame: pd.DataFrame) -> pd.Series:
    return (frame["model_name"] == _read("models/config.json")["model_name"]) & (frame["split"] == "test")


def _get_info(client, caplog, monkeypatch, **store) -> dict:
    for name, value in store.items():
        monkeypatch.setattr(data_store, name, value)
    _use_db(_sqlite())
    with caplog.at_level(logging.WARNING, logger="api.main"):
        response = client.get("/api/model-info")
    assert response.status_code == 200, response.text
    return response.json()


def test_headline_metrics_and_coverage_are_the_stored_values(client, caplog, monkeypatch):
    body = _get_info(client, caplog, monkeypatch)
    frame = _stored_metrics()
    row = frame[_served_test(frame)].iloc[0]
    stored = _read("models/interval_coverage.json")
    assert body["headline_metrics"] == {k: float(row[k]) for k in KEYS}
    assert body["interval_coverage"] == {"val": stored["val"], "test": stored["test"]}
    assert "not available" not in caplog.text


@pytest.mark.parametrize(
    "broken",
    [
        lambda m: m[~_served_test(m)],                       # other models' test rows remain
        lambda m: m[m["split"] != "test"],
        lambda m: m.iloc[0:0],
        lambda m: None,
        lambda m: m.drop(columns=["WAPE"]),
        lambda m: m.drop(columns=["model_name"]),
        lambda m: m.assign(MAE=m["MAE"].mask(_served_test(m))),
        lambda m: m.assign(bias=np.where(_served_test(m), np.inf, m["bias"])),
        lambda m: m.assign(RMSE=m["RMSE"].astype(object).mask(_served_test(m), "unknown")),
    ],
    ids=["no-served-row", "no-test-rows", "empty", "no-table", "no-column", "no-name-column", "nan", "inf", "text"],
)
def test_headline_metrics_are_null_when_not_stored(client, caplog, monkeypatch, broken):
    body = _get_info(client, caplog, monkeypatch, metrics=broken(_stored_metrics()))
    assert body["headline_metrics"] is None
    assert "data/processed/metrics.csv" in caplog.text and "not available" in caplog.text
    assert body["interval_coverage"]["test"] is not None


@pytest.mark.parametrize("key", ["val", "test"])
@pytest.mark.parametrize("bad", ["absent", None, "0.8", True, float("nan"), -0.1, 1.5])
def test_a_missing_or_unusable_coverage_is_null(client, caplog, monkeypatch, key, bad):
    coverage = _read("models/interval_coverage.json")
    if bad == "absent":
        del coverage[key]
    else:
        coverage[key] = bad
    body = _get_info(client, caplog, monkeypatch, interval_coverage=coverage)
    other = "test" if key == "val" else "val"
    assert body["interval_coverage"] == {key: None, other: coverage[other]}
    assert "models/interval_coverage.json" in caplog.text and f"'{key}'" in caplog.text
    assert body["headline_metrics"] is not None


@pytest.mark.parametrize("content", [{}, [], None])
def test_coverage_is_null_for_an_empty_file(client, caplog, monkeypatch, content):
    body = _get_info(client, caplog, monkeypatch, interval_coverage=content)
    assert body["interval_coverage"] == {"val": None, "test": None}


@pytest.mark.parametrize("value", [0, 1])
def test_coverage_limits_are_accepted(client, caplog, monkeypatch, value):
    body = _get_info(client, caplog, monkeypatch, interval_coverage={"val": value, "test": value})
    assert body["interval_coverage"] == {"val": value, "test": value}
