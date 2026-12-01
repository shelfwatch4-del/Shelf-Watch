"""Task M17: the forecast, accuracy and error figures in the dashboard mocks still agree with the stored files.

Reads files only: no API and no database. The mocks keep their own rounding: metrics and error figures to four
decimals, error units to two, test predictions to one. The design kit holds sample values, but its accuracy,
coverage and importance samples quote the stored files, so those are compared too.
"""

import json
import re
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
MOCK = ROOT / "dashboard" / "mock"
PROCESSED = ROOT / "data" / "processed"
FORECAST_MOCKS = sorted((MOCK / "forecast").glob("*.json"))
FORECAST_FIELDS = ("forecast_weekly", "forecast_p10", "forecast_p90")
C4_FIELDS = (*FORECAST_FIELDS, "week_start", "sigma_error", "avg_weekly_units_train", "last_avg_price")
METRIC_FIELDS = ("MAE", "RMSE", "WAPE", "bias")
ERROR_PLACES = {**dict.fromkeys(METRIC_FIELDS, 4), "over_forecast_units": 2, "under_forecast_units": 2}
SERVED = "ensemble"
STRETCHED = "22197"  # its blend lies above the calibrated range, so p90 equals the forecast (CR-018)


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _csv(name: str) -> pd.DataFrame:
    return pd.read_csv(PROCESSED / name, dtype={"product_id": str, "key": str})


def _near(value: float):
    return pytest.approx(value, rel=0, abs=1e-9)


@pytest.fixture(scope="module")
def forecast() -> pd.DataFrame:
    return _csv("next_week_forecast.csv").set_index("product_id")


@pytest.fixture(scope="module")
def predictions() -> pd.DataFrame:
    return _csv("predictions.csv")


@pytest.fixture(scope="module")
def metrics() -> list[dict]:
    return _csv("metrics.csv").to_dict("records")


@pytest.fixture(scope="module")
def errors() -> pd.DataFrame:
    return _csv("error_analysis.csv")


def _product_ids() -> list[str]:
    return [row["product_id"] for row in _json(MOCK / "products.json")]


# ---------------------------------------------------------------- next-week forecast


def test_forecast_mocks_cover_the_mock_products():
    ids = _product_ids()
    assert len(ids) == 30
    assert sorted(p.stem for p in FORECAST_MOCKS) == sorted(ids)
    assert [r["product_id"] for r in _json(MOCK / "next-week-forecast.json")] == ids


def test_next_week_list_is_the_stored_forecast(forecast):
    for row in _json(MOCK / "next-week-forecast.json"):
        stored = forecast.loc[row["product_id"]]
        assert {k: row[k] for k in C4_FIELDS} == {k: stored[k] for k in C4_FIELDS}, row["product_id"]


@pytest.mark.parametrize("path", FORECAST_MOCKS, ids=lambda p: p.stem)
def test_product_forecast_is_the_stored_forecast(path, forecast):
    mock = _json(path)
    assert mock["product_id"] == path.stem
    stored = forecast.loc[path.stem]
    assert mock["next_week_forecast"] == {k: stored[k] for k in ("week_start", *FORECAST_FIELDS)}


@pytest.mark.parametrize("path", FORECAST_MOCKS, ids=lambda p: p.stem)
def test_product_test_predictions_are_the_stored_ones(path, predictions):
    own = predictions[(predictions["product_id"] == path.stem) & (predictions["model_name"] == SERVED)
                      & (predictions["split"] == "test")].sort_values("week_start")
    want = [{"week_start": r.week_start, "actual": r.actual, "predicted": round(r.predicted, 1)}
            for r in own.itertuples()]
    assert len(want) == 8 and _json(path)["test_predictions"] == want


def test_stretched_product_shows_the_blend_as_its_upper_end(forecast):
    blend = forecast.loc[STRETCHED, "forecast_weekly"]
    listed = next(r for r in _json(MOCK / "next-week-forecast.json") if r["product_id"] == STRETCHED)
    single = _json(MOCK / "forecast" / f"{STRETCHED}.json")["next_week_forecast"]
    for source in (listed, single):
        assert source["forecast_weekly"] == blend == source["forecast_p90"]


# ---------------------------------------------------------------- accuracy and errors


@pytest.mark.parametrize("name", ["metrics.json", "analysis/evaluation.json"])
def test_metric_rows_are_the_stored_metrics(name, metrics):
    mock = _json(MOCK / name)
    assert (mock if isinstance(mock, list) else mock["metrics"]) == metrics


def _check_error_rows(rows: list[dict], stored: pd.DataFrame) -> None:
    index = ["level", "key", "model_name"]
    want = stored.set_index(index)
    assert sorted(tuple(r[k] for k in index) for r in rows) == sorted(want.index), "the mock has other rows"
    for row in rows:
        real = want.loc[tuple(row[k] for k in index)]
        assert set(row) == {*index, "n", *ERROR_PLACES}
        assert row["n"] == real["n"]
        for field, places in ERROR_PLACES.items():
            assert row[field] == _near(round(float(real[field]), places)), f"{row['level']} {row['key']} {row['model_name']} {field}"


@pytest.mark.parametrize("name, section, levels", [
    ("error-analysis.json", "segments", ["segment", "abc_class", "pattern_class"]),
    ("error-analysis.json", "weeks", ["week"]),
    ("error-analysis.json", "products", ["product"]),
    ("analysis/evaluation.json", "by_week", ["week"]),
    ("analysis/evaluation.json", "by_segment", ["segment", "abc_class"]),
    ("analysis/evaluation.json", "by_pattern", ["pattern_class"]),
])
def test_error_rows_are_the_stored_errors(name, section, levels, errors):
    stored = errors[errors["level"].isin(levels)]
    if section == "products":
        stored = stored[stored["key"].isin(_product_ids())]
    _check_error_rows(_json(MOCK / name)[section], stored)


def test_over_and_under_forecast_come_from_the_stored_predictions(predictions):
    rows = _json(MOCK / "analysis" / "evaluation.json")["over_under"]
    groups = dict(list(predictions[predictions["split"] == "test"].groupby("model_name")))
    assert [(r["model_name"], r["split"]) for r in rows] == [(name, "test") for name in sorted(groups)]
    for row in rows:
        gap = groups[row["model_name"]]["predicted"] - groups[row["model_name"]]["actual"]
        over, under = gap[gap > 0].sum(), -gap[gap < 0].sum()
        assert row["n"] == len(gap)
        for field, value in [("over_forecast_units", over), ("under_forecast_units", under), ("net_bias_units", over - under)]:
            assert row[field] == _near(round(float(value), 2)), f"{row['model_name']} {field}"


def test_coverage_is_the_stored_coverage():
    stored = _json(ROOT / "models" / "interval_coverage.json")
    assert _json(MOCK / "analysis" / "evaluation.json")["coverage"] == [
        {"model_name": SERVED, "split": split, "n": None, "coverage": stored[split], "mean_width": None,
         "target_coverage": stored["target_coverage"]}
        for split in ("val", "test")
    ]


# ---------------------------------------------------------------- design kit samples that quote the files

KIT = (ROOT / "dashboard" / "design-kit.html").read_text(encoding="utf-8")
SCORE_NAMES = {"rf_scale_aware": "random_forest_scale_aware", "rf_raw": "random_forest_raw",
               "lgbm_scale_aware": "lightgbm_scale_aware"}


def _found(pattern: str) -> str:
    match = re.search(pattern, KIT)
    assert match, f"the design kit no longer has {pattern!r}"
    return match.group(1)


def _test_wape() -> dict[str, float]:
    frame = _csv("metrics.csv")
    return {r.model_name: round(100 * r.WAPE, 1) for r in frame[frame["split"] == "test"].itertuples()}


def test_kit_scoreboard_is_the_stored_test_wape():
    shown = re.findall(r"\['(\w+)',([\d.]+)", _found(r"var D=\[(\['ensemble'.*?)\];"))
    assert {SCORE_NAMES.get(n, n): float(v) for n, v in shown} == _test_wape()


@pytest.mark.parametrize("pattern", [
    r'style="font-size:48px">([\d.]+)%<', r'data-count="([\d.]+)" data-dec="1">[\d.]+</span><small>%',
    r'data-dec="1">([\d.]+)</span><small>%', r"</mark>: ([\d.]+)% against",
], ids=["type sample", "stat count", "stat text", "callout"])
def test_kit_served_wape_is_the_stored_one(pattern):
    assert float(_found(pattern)) == _test_wape()[SERVED]


@pytest.mark.parametrize("pattern", [
    r"−([\d.]+) pts</span>vs 4-week average", r"The difference is ([\d.]+) percentage points", r"'tied, ([\d.]+) pts'",
], ids=["stat", "callout", "bracket"])
def test_kit_gap_to_the_moving_average_is_the_stored_one(pattern):
    wape = _test_wape()
    assert float(_found(pattern)) == _near(round(wape["moving_avg_4"] - wape[SERVED], 1))


def test_kit_coverage_stat_is_the_stored_test_coverage():
    stored = _json(ROOT / "models" / "interval_coverage.json")
    card = _found(r"Interval coverage</span>(.*?target \d+%)</span></div>")
    shown = round(100 * stored["test"], 1)
    over = round(shown - 100 * stored["target_coverage"], 1)
    assert re.search(rf'data-count="{shown}" data-dec="1">{shown}</span>', card), card
    assert f"▲ {over} pts" in card, card


def test_kit_importance_shares_are_the_stored_ones():
    shown = re.findall(r"'(\w+)','(?:base|g3)',([\d.]+)\]", _found(r"var IMP=\[(.*?)\];"))
    top = _csv("feature_importance.csv").nlargest(len(shown), "gain_importance")
    assert len(shown) == 9
    assert [(n, float(v)) for n, v in shown] == [(r.feature, round(100 * r.gain_importance, 1)) for r in top.itertuples()]
