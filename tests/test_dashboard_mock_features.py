"""Task F17: dashboard/mock/analysis/features.json still agrees with the saved importance file.

Reads files only: no API and no database. The mock's importance rows and groups are compared with
data/processed/feature_importance.csv (grouped as GET /api/analysis/features groups them) and its
feature names with models/feature_list.json.
"""

import json
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
IMPORTANCE = ROOT / "data" / "processed" / "feature_importance.csv"
FEATURE_LIST = ROOT / "models" / "feature_list.json"
MOCK = ROOT / "dashboard" / "mock" / "analysis" / "features.json"
TOLERANCE = 1e-9
NUMBERS = ("gain_importance", "mean_abs_contribution")


@pytest.fixture(scope="module")
def mock():
    return json.loads(MOCK.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def stored():
    return pd.read_csv(IMPORTANCE)


def _same(field, got, want):
    """Fail naming the field. Floats may differ by TOLERANCE; everything else must be equal."""
    message = f"mock field '{field}' differs from the saved files: mock {got!r}, real {want!r}"
    if isinstance(want, float):
        assert got == pytest.approx(want, rel=0, abs=TOLERANCE), message
    else:
        assert got == want, message


def _field(mapping, key, where=""):
    assert key in mapping, f"mock field '{where}{key}' is missing"
    return mapping[key]


def test_model_name(mock, stored):
    names = sorted(stored["model_name"].unique().tolist())
    _same("available_models", _field(mock, "available_models"), names)
    _same("model_name", _field(mock, "model_name"), names[0])


def test_importance_rows(mock, stored):
    rows = _field(mock, "importance")
    real = stored.to_dict("records")
    _same("importance[].feature", [r.get("feature") for r in rows], [r["feature"] for r in real])
    for mine, theirs in zip(rows, real):
        where = f"importance[{theirs['feature']}]."
        _same(where + "group", _field(mine, "group", where), theirs["group"])
        for key in NUMBERS:
            _same(where + key, _field(mine, key, where), float(theirs[key]))


def test_groups(mock, stored):
    groups = _field(mock, "groups")
    real = list(stored.groupby("group", sort=False))
    _same("groups[].group", [g.get("group") for g in groups], [name for name, _ in real])
    for mine, (name, rows) in zip(groups, real):
        where = f"groups[{name}]."
        _same(where + "features", _field(mine, "features", where), rows["feature"].tolist())
        for key in NUMBERS:
            _same(where + key, _field(mine, key, where), float(rows[key].sum()))


def test_feature_names_are_the_served_list(mock):
    names = [r.get("feature") for r in _field(mock, "importance")]
    served = json.loads(FEATURE_LIST.read_text(encoding="utf-8"))
    _same("importance[].feature (sorted)", sorted(names), sorted(served))
