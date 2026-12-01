"""Task M15 (CR-003): early December 2010 completes the last-year window for late targets.

Rule: every product with at least one row in the original last-year table gets the weeks
2010-12-06, 12-13 and 12-20 from the main weekly table, 0 where it has no row there (the
zero-fill of build_prior_year_weekly applied to those weeks only). A product with no original
rows gets nothing. The product mean behind yoy_seasonal_index uses the original table only.
"""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.features import PRIOR_YEAR_TOPUP_WEEKS, build_features, build_future_features, prior_year_topup

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "data" / "processed"
LIVE = "2011-12-05"
D06, D13, D20 = (pd.Timestamp(d) for d in ("2010-12-06", "2010-12-13", "2010-12-20"))
NOV = [pd.Timestamp(d) for d in ("2010-11-15", "2010-11-22", "2010-11-29")]


def _prior(rows):
    return pd.DataFrame([{"product_id": p, "week_start": w, "units": u, "orders": 1} for p, w, u in rows])


def _weekly(rows):
    history = [(p, w, 5) for p in ("A", "B", "OLD") for w in pd.date_range("2011-09-05", "2011-11-28", freq="W-MON")]
    return pd.DataFrame(
        [{"product_id": p, "week_start": w, "units": u, "orders": 2, "customers": 2, "avg_price": 1.0}
         for p, w, u in list(rows) + history]
    )


PY = _prior(
    [("A", NOV[0], 1000), ("A", NOV[1], 10), ("A", NOV[2], 20)]
    + [("OLD", pd.Timestamp("2010-03-01"), 8), ("OLD", pd.Timestamp("2010-03-08"), 4)]
)
# A has no row on 12-13; B has main-data rows but no last-year history
WEEKLY = _weekly(
    [("A", D06, 40), ("A", D20, 60), ("OLD", D06, 30), ("OLD", D13, 60), ("OLD", D20, 90),
     ("B", D06, 7), ("B", D13, 7), ("B", D20, 7)]
)


def _live(weekly=WEEKLY, prior=PY, closed=None):
    frame = build_future_features(weekly, closed_weeks=closed, target_week=LIVE,
                                  enrichment={"prior_year": prior}, groups=("g3",))
    return frame.set_index("product_id")


def test_the_added_weeks_are_the_three_early_december_mondays():
    assert list(PRIOR_YEAR_TOPUP_WEEKS) == [D06, D13, D20]


def test_missing_added_week_is_zero_and_mean_uses_original_table_only():
    row = _live().loc["A"]
    window = [10, 20, 40, 0, 60]
    assert row["yoy_available"] == 1.0
    assert row["yoy_mean_5w"] == pytest.approx(np.mean(window))
    # 343.33 is the mean of the three original rows; with the added weeks inside it would differ
    assert row["yoy_seasonal_index"] == pytest.approx(np.mean(window) / np.mean([1000, 10, 20]))


def test_a_product_that_stopped_selling_long_before_is_still_filled():
    row = _live().loc["OLD"]
    assert row["yoy_available"] == 1.0
    assert row["yoy_mean_5w"] == pytest.approx(60.0)
    assert row["yoy_seasonal_index"] == pytest.approx(60.0 / 6.0)


def test_a_product_with_no_original_rows_gets_nothing():
    row = _live().loc["B"]
    assert row["yoy_available"] == 0.0 and np.isnan(row["yoy_mean_5w"])
    assert "B" not in set(prior_year_topup(WEEKLY, PY)["product_id"])


def test_an_existing_last_year_row_is_never_overwritten():
    prior = pd.concat([PY, _prior([("A", D06, 999)])], ignore_index=True)
    added = prior_year_topup(WEEKLY, prior)
    assert not ((added.product_id == "A") & (added.week_start == D06)).any()
    assert _live(prior=prior).loc["A", "yoy_mean_5w"] == pytest.approx(np.mean([10, 20, 999, 0, 60]))


def test_a_closed_week_is_not_added():
    added = prior_year_topup(WEEKLY, PY, closed_weeks=[D13])
    assert D13 not in set(added.week_start)
    assert _live(closed=[D13]).loc["A", "yoy_mean_5w"] == pytest.approx(np.mean([10, 20, 40, 60]))


def test_one_product_slice_gives_the_same_rows_as_the_whole_table():
    """The explain service builds from one product's rows."""
    whole = prior_year_topup(WEEKLY, PY)
    one = prior_year_topup(WEEKLY[WEEKLY.product_id == "A"], PY[PY.product_id == "A"])
    pd.testing.assert_frame_equal(one.reset_index(drop=True), whole[whole.product_id == "A"].reset_index(drop=True))


# ------------------------------------------------------------------ real tables


@pytest.fixture(scope="module")
def real():
    weekly = pd.read_parquet(PROCESSED / "weekly_demand.parquet")
    closed = pd.read_csv(PROCESSED / "closed_weeks.csv")
    prior = pd.read_parquet(PROCESSED / "prior_year_weekly.parquet")
    return weekly, closed, prior


def test_real_counts_of_added_zero_filled_and_left_out(real):
    weekly, closed, prior = real
    added = prior_year_topup(weekly, prior, closed_weeks=closed.week_start)
    assert added.product_id.nunique() == 94 and len(added) == 94 * 3
    have = set(zip(weekly.product_id, weekly.week_start))
    filled = [(p, w, u) for p, w, u in zip(added.product_id, added.week_start, added.units) if (p, w) not in have]
    assert [p for p, _, _ in filled] == ["75049L"] and filled[0][2] == 0
    assert weekly.product_id.nunique() - added.product_id.nunique() == 6
    assert (prior.groupby("product_id").week_start.max() == pd.Timestamp("2010-11-29")).all()


def test_real_live_week_availability(real):
    weekly, closed, _ = real
    live = build_future_features(weekly, closed_weeks=closed, target_week=LIVE, groups=("g3",))
    assert (int(live.yoy_available.sum()), len(live)) == (94, 100)


def test_rows_before_the_affected_weeks_are_bit_for_bit_the_original_table_only(real):
    """Training rows (and test weeks up to 11-14) never see an added week."""
    weekly, closed, prior = real
    frame = build_features(weekly, closed_weeks=closed, groups=("g3",))
    old = frame[frame.week_start < "2011-11-21"]
    lookup = prior.set_index(["product_id", "week_start"])["units"].to_dict()
    means = prior.groupby("product_id")["units"].mean().to_dict()
    expected = []
    for p, t in zip(old.product_id, old.week_start):
        vals = [lookup[(p, t - pd.Timedelta(weeks=k))] for k in (54, 53, 52, 51, 50)
                if (p, t - pd.Timedelta(weeks=k)) in lookup]
        if len(vals) >= 3:
            m = float(np.mean(vals))
            expected.append((m, m / means[p] if means[p] > 0 else np.nan, 1.0))
        else:
            expected.append((np.nan, np.nan, 0.0))
    got = old[["yoy_mean_5w", "yoy_seasonal_index", "yoy_available"]].to_numpy()
    assert len(old) > 3467
    np.testing.assert_array_equal(got, np.array(expected))
