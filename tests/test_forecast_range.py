"""Task M15 (CR-018): the served forecast is always the blend and the range stretches to include it."""

import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api.db import get_db
from api.main import app
from api.models import NextWeekForecast
from scripts.load_mysql import load_mysql
from src.features import build_custom_features, build_future_features
from src.predict import predict_custom
from src.quantiles import stretch_range_to_forecast
from src.results import generate_next_week_forecast

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "data" / "processed"
MODELS = ROOT / "models"
MOVED = "22197"  # the one product whose blend lies above the calibrated range


def _json(name):
    return json.loads((MODELS / name).read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "p10, point, p90, expected",
    [
        (10, 50, 90, (10, 50, 90)),     # inside: nothing changes
        (10, 120, 90, (10, 120, 120)),  # above: only the top stretches
        (40, 15, 90, (15, 15, 90)),     # below: only the bottom stretches
        (-30, 5, 90, (0, 5, 90)),       # negative low end is clipped
        (10, -8, 90, (0, 0, 90)),       # negative forecast becomes zero
        (80, 50, 20, (50, 50, 50)),     # crossed quantiles still give an ordered range
    ],
)
def test_stretch_rule(p10, point, p90, expected):
    low, mid, high = stretch_range_to_forecast([p10], [point], [p90])
    assert (low[0], mid[0], high[0]) == expected


def test_stretch_rejects_unequal_lengths():
    with pytest.raises(ValueError):
        stretch_range_to_forecast([1, 2], [1], [3])


@pytest.fixture(scope="module")
def live():
    """Blend and calibrated range for the live week, worked out here from the saved models."""
    weekly = pd.read_parquet(PROCESSED / "weekly_demand.parquet")
    closed = pd.read_csv(PROCESSED / "closed_weeks.csv")
    rows = build_future_features(weekly, closed_weeks=closed, target_week="2011-12-05", groups=("base", "g3"))
    X = rows[_json("feature_list.json")]
    weights = _json("config.json")["components"]
    ridge = joblib.load(MODELS / "best_model.joblib").predict(X)
    blend = np.clip(weights["ridge_raw"] * ridge + weights["moving_avg_4"] * rows.roll_mean_4.to_numpy(), 0, None)
    offset = _json("interval_coverage.json")["residual_correction_offset"]
    return pd.DataFrame({
        "product_id": rows.product_id.astype(str),
        "blend": blend,
        "low": joblib.load(MODELS / "q10.joblib").predict(X) - offset,
        "high": joblib.load(MODELS / "q90.joblib").predict(X) + offset,
    }).set_index("product_id")


def _check_file(frame, live):
    frame = frame.set_index("product_id").loc[live.index]
    np.testing.assert_allclose(frame.forecast_weekly, live.blend, atol=0.0051)
    np.testing.assert_allclose(frame.forecast_p10, np.clip(np.minimum(live.low, live.blend), 0, None), atol=0.0051)
    np.testing.assert_allclose(frame.forecast_p90, np.maximum(live.high, live.blend), atol=0.0051)
    assert live.blend[MOVED] > live.high[MOVED], "22197 no longer needs the stretch"
    assert frame.forecast_p90[MOVED] == frame.forecast_weekly[MOVED]
    assert list(live.index[(live.blend > live.high) | (live.blend < live.low)]) == [MOVED]


def test_generated_next_week_forecast_serves_the_blend(live, tmp_path):
    out = generate_next_week_forecast(data_dir=PROCESSED, models_dir=MODELS, output_path=tmp_path / "f.csv")
    _check_file(out, live)


def test_stored_next_week_forecast_serves_the_blend(live):
    _check_file(pd.read_csv(PROCESSED / "next_week_forecast.csv", dtype={"product_id": str}), live)


class _Flat:
    def __init__(self, value):
        self.value = value

    def predict(self, X):
        return np.full(len(X), self.value, dtype=float)


@pytest.mark.parametrize("low, high", [(5000.0, 9000.0), (0.0, 1.0)])
def test_custom_forecast_is_the_blend_when_the_range_misses_it(low, high):
    units = [30, 42, 38, 51, 47, 40, 55, 60]
    X = build_custom_features(series={"recent_units": units})
    for name in _json("feature_list.json"):
        if name not in X:
            X[name] = np.nan
    ridge = float(joblib.load(MODELS / "best_model.joblib").predict(X[_json("feature_list.json")])[0])
    blend = max(0.0, 0.8 * ridge + 0.2 * np.mean(units[-4:]))
    res = predict_custom({"recent_units": units}, q10_model=_Flat(low), q90_model=_Flat(high))
    assert res["forecast_weekly"] == pytest.approx(blend, abs=1e-4)
    assert res["forecast_p10"] <= res["forecast_weekly"] <= res["forecast_p90"]
    if low > blend:
        assert res["forecast_p10"] == res["forecast_weekly"]
    else:
        assert res["forecast_p90"] == res["forecast_weekly"]


# ------------------------------------------------------------------ explain


@pytest.fixture(scope="module")
def sessions():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    load_mysql(engine_instance=engine, raw_path_str="data/raw/__absent__.parquet")
    return sessionmaker(bind=engine, autoflush=False)


@pytest.fixture(scope="module")
def client(sessions):
    def _db():
        s = sessions()
        try:
            yield s
        finally:
            s.close()

    with TestClient(app) as tc:
        app.dependency_overrides[get_db] = _db
        yield tc
        app.dependency_overrides.pop(get_db, None)


def test_explain_shows_the_headline_forecast_for_every_product(client):
    stored = pd.read_csv(PROCESSED / "next_week_forecast.csv", dtype={"product_id": str})
    for row in stored.itertuples():
        body = client.get(f"/api/explain/{row.product_id}").json()
        total = body["base_value"] + sum(f["contribution"] for f in body["features"])
        assert total == pytest.approx(body["model_output"], abs=1e-6), row.product_id
        assert body["prediction"] == pytest.approx(row.forecast_weekly, abs=0.011), row.product_id
        assert body["interval"]["p10"] <= body["prediction"] <= body["interval"]["p90"], row.product_id
        assert body["interval"]["p10"] == pytest.approx(row.forecast_p10, abs=0.011), row.product_id
        assert body["interval"]["p90"] == pytest.approx(row.forecast_p90, abs=0.011), row.product_id


@pytest.mark.parametrize("stale", [(1.0, 2.0), (90000.0, 99000.0)])
def test_explain_stretches_a_stale_stored_range(client, sessions, stale):
    """A database loaded before this change still holds a range that can miss the forecast."""
    with sessions() as s:
        row = s.query(NextWeekForecast).filter(NextWeekForecast.product_id == MOVED).one()
        keep = (row.forecast_p10, row.forecast_p90)
        row.forecast_p10, row.forecast_p90 = stale
        s.commit()
    try:
        body = client.get(f"/api/explain/{MOVED}").json()
    finally:
        with sessions() as s:
            row = s.query(NextWeekForecast).filter(NextWeekForecast.product_id == MOVED).one()
            row.forecast_p10, row.forecast_p90 = keep
            s.commit()
    value, low, high = body["prediction"], body["interval"]["p10"], body["interval"]["p90"]
    assert (low, high) == ((min(stale[0], value), value) if stale[1] < value else (value, stale[1]))


def test_explain_lists_the_last_year_weeks_it_used(client):
    body = client.get("/api/explain/75049L").json()
    weeks = [r["week_start"] for r in body["prior_year"]]
    assert weeks == ["2010-11-22", "2010-11-29", "2010-12-06", "2010-12-13", "2010-12-20"]
    mean = next(f["value"] for f in body["features"] if f["name"] == "yoy_mean_5w")
    assert mean == pytest.approx(np.mean([r["units"] for r in body["prior_year"]]))
    assert min(r["units"] for r in body["prior_year"][2:]) == 0  # the zero-filled week is shown
    assert client.get("/api/explain/22720").json()["prior_year"] == []
