"""Task F16: dashboard/mock/model-info.json still agrees with the saved model files.

Reads files only: no API and no database. The mock's served features, blend weights, data version and fold
scores are compared with what GET /api/model-info would take from models/.
"""

import json
from pathlib import Path

import pandas as pd
import pytest

from api import model_info

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "models"
MOCK = ROOT / "dashboard" / "mock" / "model-info.json"
TOLERANCE = 1e-9


def _json(path):
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def mock():
    return _json(MOCK)


@pytest.fixture(scope="module")
def config():
    return _json(MODELS / "config.json")


@pytest.fixture(scope="module")
def real_scores(config):
    """The fold scores as api/main.py builds them."""
    oof = pd.read_csv(MODELS / "oof_val_predictions.csv", dtype={"product_id": str})
    return model_info.build_fold_scores(
        _json(MODELS / "tuned_params.json"), oof, model_info.served_candidate(config)
    )


def _same(field, got, want):
    """Fail naming the field. Numbers may differ by TOLERANCE; everything else must be equal."""
    message = f"mock field '{field}' differs from the model files: mock {got!r}, real {want!r}"
    if isinstance(want, float) or (isinstance(want, list) and want and isinstance(want[0], float)):
        assert got == pytest.approx(want, rel=0, abs=TOLERANCE), message
    else:
        assert got == want, message


def _field(mapping, key, where=""):
    assert key in mapping, f"mock field '{where}{key}' is missing"
    return mapping[key]


def test_features_and_their_order(mock):
    _same("features", _field(mock, "features"), _json(MODELS / "feature_list.json"))


@pytest.mark.parametrize("key", ["components", "data_version"])
def test_config_values(mock, config, key):
    _same(key, _field(mock, key), config[key])


@pytest.mark.parametrize("key", ["metric", "split", "note"])
def test_fold_score_labels(mock, real_scores, key):
    scores = _field(mock, "fold_scores")
    _same(f"fold_scores.{key}", _field(scores, key, "fold_scores."), real_scores[key])


def test_headline_metrics(mock, config):
    """Task M17: the served model's test row of metrics.csv, as api/main.py picks it."""
    frame = pd.read_csv(ROOT / "data" / "processed" / "metrics.csv")
    row = frame[(frame["model_name"] == config["model_name"]) & (frame["split"] == "test")].iloc[0]
    real = {key: float(row[key]) for key in ("MAE", "RMSE", "WAPE", "bias")}
    _same("headline_metrics", _field(mock, "headline_metrics"), real)


def test_interval_coverage(mock):
    stored = _json(MODELS / "interval_coverage.json")
    _same("interval_coverage", _field(mock, "interval_coverage"), {key: stored[key] for key in ("val", "test")})


def test_fold_score_candidates(mock, real_scores):
    scores = _field(mock, "fold_scores")
    names = [c.get("candidate") for c in _field(scores, "candidates", "fold_scores.")]
    real = [c["candidate"] for c in real_scores["candidates"]]
    assert len(real) == 7 and "ensemble" in real, f"the model files no longer give 7 candidates with the ensemble: {real}"
    _same("fold_scores.candidates[].candidate", names, real)
    for mine, theirs in zip(scores["candidates"], real_scores["candidates"]):
        where = f"fold_scores.candidates[{theirs['candidate']}]."
        assert set(mine) == set(theirs), f"mock field '{where[:-1]}' has the keys {sorted(mine)}, real {sorted(theirs)}"
        for key in ("served", "source", "folds", "fold_mean_wape", "pooled_wape"):
            _same(where + key, mine[key], theirs[key])
