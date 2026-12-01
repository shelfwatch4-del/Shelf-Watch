"""Task M16: the backtest figures in the dashboard mocks and API examples agree with the stored files.

Reads files only: no API and no database. The mocks keep their shape: the summary holds the 'ALL' rows,
and a product's replay holds two policies at a lead time of one week (22423 has none on purpose).
"""

import json
from pathlib import Path

import pandas as pd
import pytest

from api.schemas import ModelInfoResponse, PolicyBacktestEntry

ROOT = Path(__file__).resolve().parents[1]
MOCK = ROOT / "dashboard" / "mock"
PROCESSED = ROOT / "data" / "processed"
PRODUCT_MOCKS = sorted((MOCK / "analysis" / "backtest").glob("*.json"))
REPLAY_PAIRS = [("naive", 1), ("best_model_safety", 1)]
NO_REPLAY = "22423"


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _all_rows() -> list[dict]:
    frame = pd.read_csv(PROCESSED / "policy_backtest.csv")
    return frame[frame["abc_class"] == "ALL"].to_dict("records")


@pytest.fixture(scope="module")
def weekly() -> pd.DataFrame:
    return pd.read_csv(PROCESSED / "policy_backtest_weekly.csv", dtype={"product_id": str})


def test_there_are_thirty_product_mocks():
    assert len(PRODUCT_MOCKS) == 30


@pytest.mark.parametrize("path", [MOCK / "analysis" / "backtest.json", *PRODUCT_MOCKS], ids=lambda p: p.stem)
def test_mock_summary_is_the_stored_summary(path):
    assert _json(path)["summary"] == _all_rows()


def test_model_info_mock_is_the_stored_summary():
    assert _json(MOCK / "model-info.json")["policy_backtest"] == _all_rows()


def test_summary_mock_without_a_product_has_no_replay():
    assert _json(MOCK / "analysis" / "backtest.json")["replay"] == []


@pytest.mark.parametrize("path", PRODUCT_MOCKS, ids=lambda p: p.stem)
def test_product_replay_is_the_stored_replay(path, weekly):
    mock = _json(path)
    assert mock["product_id"] == path.stem
    own = weekly[weekly["product_id"] == path.stem]
    want = [row for policy, lead in REPLAY_PAIRS
            for row in own[(own["policy"] == policy) & (own["lead_time_weeks"] == lead)]
            .sort_values("week_start").to_dict("records")]
    if path.stem == NO_REPLAY:
        assert mock["replay"] == []
    else:
        assert len(want) == 16 and mock["replay"] == want


@pytest.mark.parametrize("example", [
    PolicyBacktestEntry.model_config["json_schema_extra"]["example"],
    *ModelInfoResponse.model_config["json_schema_extra"]["example"]["policy_backtest"],
], ids=["entry", "model-info"])
def test_api_example_is_a_stored_row(example):
    assert example in _all_rows()
