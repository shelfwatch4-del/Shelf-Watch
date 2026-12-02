"""Task M13: docs/MODEL_CARD.md still agrees with the project files.

Reads files only. PAIRS names every fact in the card: the getter reads values from a project file and
the template says how the card must write them, label and number together. A second test refuses any
digit in the card that no pair covers, so a number cannot be changed or added unchecked.
"""

import csv
import json
import re
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.backtest import run_policy_backtest
from src.features import PRIOR_YEAR_TOPUP_WEEKS, build_features, build_future_features, prior_year_topup

ROOT = Path(__file__).resolve().parents[1]
CARD = ROOT / "docs" / "MODEL_CARD.md"
SECTIONS = [
    "Purpose and intended use",
    "Data",
    "The target and the features",
    "The model",
    "Performance",
    "Uncertainty: the p10 to p90 range",
    "What drives the forecast",
    "Limitations and known gaps",
    "Privacy",
    "Reproducibility",
    "Three honest points to say in the viva",
]


def _text(path: str) -> str:
    return (ROOT / path).read_bytes().decode("utf-8").replace("\r\n", "\n")


@lru_cache(maxsize=None)
def _json(path: str):
    return json.loads(_text(path))


@lru_cache(maxsize=None)
def _csv(path: str) -> list[dict]:
    return list(csv.DictReader(_text(path).splitlines()))


@lru_cache(maxsize=None)
def _parquet(path: str) -> pd.DataFrame:
    return pd.read_parquet(ROOT / path)


def _row(path: str, **match) -> dict:
    found = [r for r in _csv(path) if all(r[k] == str(v) for k, v in match.items())]
    assert len(found) == 1, f"{path}: expected one row for {match}, found {len(found)}"
    return found[0]


def _find(path: str, pattern: str) -> tuple[str, ...]:
    """The groups of the first match of ``pattern`` in a text file."""
    found = re.search(pattern, _text(path), re.S)
    assert found, f"{path} no longer contains /{pattern}/"
    return found.groups()


def _lines(path: str, pattern: str) -> tuple[int, ...]:
    return tuple(n for n, line in enumerate(_text(path).split("\n"), 1) if re.search(pattern, line))


CONFIG = "models/config.json"
TUNED = "models/tuned_params.json"
COVER = "models/interval_coverage.json"
METRICS = "data/processed/metrics.csv"
IMPORTANCE = "data/processed/feature_importance.csv"
BACKTEST = "data/processed/policy_backtest.csv"
WEEKLY = "data/processed/weekly_demand.parquet"
PRIOR = "data/processed/prior_year_weekly.parquet"
SRS = "docs/SRS.md"
FORECAST = "data/processed/next_week_forecast.csv"
CHANGES = "CHANGE_REQUESTS.md"

PAIRS: list[tuple] = []


def pair(name: str, source: str, template: str, values) -> None:
    """``values()`` returns the tuple that fills ``template``."""
    PAIRS.append((name, source, template, values))


def srs(name: str, template: str, pattern: str) -> None:
    pair(name, SRS, template, lambda: _find(SRS, pattern))


# 1 and 2: purpose and data
srs("out of scope list", "(SRS {})", r"### (1\.2) Scope")
srs("simulation limits section", "(SRS {})", r"### (6\.4) Modelling limitations")
srs("primary dataset id", "UCI Online Retail (id {})", r"Online Retail \(id (\d+)\)")
srs("transaction period", "from {} to {}.", r"transactions from (1 December 2010) to (9 December 2011)")
srs("second dataset id", "UCI Online Retail II (id {})", r"Online Retail II \(id (\d+)\)")
srs("prior year sheet", "Its {} sheet", r"whose (2009-2010) sheet")
pair("weekly rows and products", WEEKLY, "has {:,} rows for {} products",
     lambda: (len(_parquet(WEEKLY)), _parquet(WEEKLY)["product_id"].nunique()))
pair("weekly range", WEEKLY, "from week {:%Y-%m-%d} to week {:%Y-%m-%d}, which is {} weeks",
     lambda: (_parquet(WEEKLY)["week_start"].min(), _parquet(WEEKLY)["week_start"].max(),
              _parquet(WEEKLY)["week_start"].nunique()))
pair("closed week", "data/processed/closed_weeks.csv", "closed in week {}",
     lambda: tuple(r["week_start"] for r in _csv("data/processed/closed_weeks.csv")))
srs("top product rule", "top sellers by units in the training period, with sales in at least {} training weeks",
    r"requiring sales in at least (\d+) training weeks")
srs("top product count", "The {} products are the top sellers", r"select the Top (\d+) products")
pair("prior year coverage", PRIOR, "exist for {} of the {} products",
     lambda: (_parquet(PRIOR)["product_id"].nunique(), _parquet(WEEKLY)["product_id"].nunique()))
pair("data version", CONFIG, "records {}.", lambda: (_json(CONFIG)["data_version"],))
pair("train end", CONFIG, "(`train_end`): {}.", lambda: (_json(CONFIG)["train_end"],))
pair("test start", CONFIG, "(`test_start`): {}.", lambda: (_json(CONFIG)["test_start"],))
pair("train and test rows", SRS, "on {} training rows and tested on {} test rows",
     lambda: _find(SRS, r"measured on the real data, ([\d,]+) training rows.*?and (\d+) test rows"))
for _step in [r["step"] for r in _csv("data/processed/cleaning_log.csv")]:
    pair(f"cleaning step {_step}", "data/processed/cleaning_log.csv", "| {} | {:,} |",
         lambda s=_step: (s, int(_row("data/processed/cleaning_log.csv", step=s)["rows_remaining"])))
srs("external series section", "(SRS {})", r"### (4\.6) Enrichment")
srs("missing customer rule", "({})", r"\| (FR-D-3) \| The system MUST keep rows with missing")

# 3: features
pair("feature counts", "models/feature_list.json", "uses {} features: {} in the `base` group and {} in the last-year group",
     lambda: (len(_json("models/feature_list.json")),
              sum(r["group"] == "base" for r in _csv(IMPORTANCE)), sum(r["group"] == "g3" for r in _csv(IMPORTANCE))))
for _i, _name in enumerate(_json("models/feature_list.json")):
    pair(f"feature {_name}", "models/feature_list.json", "| {} | `{}` | {} |",
         lambda i=_i: (i + 1, _json("models/feature_list.json")[i],
                       _row(IMPORTANCE, feature=_json("models/feature_list.json")[i])["group"]))
pair("group decision", "models/chosen_groups.json", "improved at least {} of {} folds",
     lambda: _find("models/chosen_groups.json", r"improving at least (\d) of (\d) folds"))
pair("group decision WAPE", "models/chosen_groups.json", "Its WAPE was {:.4f}, against {:.4f}",
     lambda: (_json("models/chosen_groups.json")["winning_val_wape"], _json("models/chosen_groups.json")["base_val_wape"]))
pair("group file served model", "models/chosen_groups.json", "That file names `{}` as the served model.",
     lambda: (_json("models/chosen_groups.json")["served_model"],))

# 4: model
pair("blend weights", CONFIG, "= {} x ridge regression + {} x four-week moving average",
     lambda: (_json(CONFIG)["components"]["ridge_raw"], _json(CONFIG)["components"]["moving_avg_4"]))
pair("ridge alpha", CONFIG, "`alpha` is {:.4f}.", lambda: (_json(CONFIG)["best_params"]["alpha"],))
pair("why a blend", METRICS, "validation WAPE: {:.4f}. Ridge alone had {:.4f}.",
     lambda: tuple(float(_row(METRICS, model_name=m, split="val")["WAPE"]) for m in ("ensemble", "ridge_raw")))
srs("selection rule", "validation WAPE only ({})", r"\| (FR-M-7) \|")
srs("ensemble rule", "listed candidate ({})", r"\| (FR-M-12) \|")
pair("weight grid", "src/diagnostics.py", "from {} to {} in {} steps",
     lambda: _find("src/diagnostics.py", r"np\.linspace\(([\d.]+), ([\d.]+), (\d+)\)"))

# 5: performance
LABELS = {
    "ensemble": "Blend (`ensemble`)",
    "moving_avg_4": "Moving average (`moving_avg_4`)",
    "ridge_raw": "Ridge (`ridge_raw`)",
    "random_forest_scale_aware": "Random forest, scale-aware (`random_forest_scale_aware`)",
    "lightgbm_raw": "LightGBM (`lightgbm_raw`)",
    "random_forest_raw": "Random forest (`random_forest_raw`)",
    "lightgbm_scale_aware": "LightGBM, scale-aware (`lightgbm_scale_aware`)",
    "naive": "Naive, last week (`naive`)",
    "ridge_scale_aware": "Ridge, scale-aware (`ridge_scale_aware`)",
}
for _model, _label in LABELS.items():
    pair(f"metrics {_model}", METRICS, "| {} | {:.4f} | {:.4f} | {:.2f} | {:.2f} |",
         lambda m=_model, t=_label: (t, float(_row(METRICS, model_name=m, split="val")["WAPE"]),
                                     *(float(_row(METRICS, model_name=m, split="test")[k]) for k in ("WAPE", "MAE", "bias"))))


def _wape(model: str, split: str) -> float:
    return float(_row(METRICS, model_name=model, split=split)["WAPE"])


pair("near tie on test", METRICS, "test WAPE is {:.4f} against {:.4f}, a gap of {:.2f} percentage points",
     lambda: (_wape("ensemble", "test"), _wape("moving_avg_4", "test"),
              100 * (_wape("moving_avg_4", "test") - _wape("ensemble", "test"))))
pair("gap on validation", METRICS, "on validation: {:.4f} against {:.4f}.",
     lambda: (_wape("ensemble", "val"), _wape("moving_avg_4", "val")))

OOF = "models/oof_val_predictions.csv"


@lru_cache(maxsize=None)
def _folds(candidate: str) -> tuple:
    """(WAPE per fold, actual units per fold), each fold being an equal block of validation weeks."""
    frame = pd.read_csv(ROOT / OOF)
    n_folds = len(_json(TUNED)["candidates"]["ridge_raw"]["fold_scores"])
    blocks = np.array_split(np.sort(frame["week_start"].unique()), n_folds)
    rows = frame[frame["candidate"] == candidate]
    parts = [rows[rows["week_start"].isin(block)] for block in blocks]
    return (tuple(float((p.actual - p.predicted).abs().sum() / p.actual.sum()) for p in parts),
            tuple(float(p.actual.sum()) for p in parts))


pair("fold layout", OOF, "There are {} folds. Each fold trains on earlier weeks and scores the next {} weeks.",
     lambda: (len(_folds("ensemble")[0]),
              pd.read_csv(ROOT / OOF)["week_start"].nunique() // len(_folds("ensemble")[0])))
pair("validation predictions", OOF, "hold {:,} predictions, from week {} to week {}",
     lambda: (lambda f: (len(f), f["week_start"].min(), f["week_start"].max()))(
         pd.read_csv(ROOT / OOF).query("candidate == 'ensemble'")))
pair("fold table head", OOF, "| Candidate | " + " | ".join(["Fold {}"] * 5) + " |", lambda: (1, 2, 3, 4, 5))
for _model, _label in [("ensemble", "Blend"), ("ridge_raw", "Ridge"),
                       ("random_forest_raw", "Random forest"), ("lightgbm_raw", "LightGBM")]:
    pair(f"folds {_model}", OOF, "| {} |" + " {:.4f} |" * 7,
         lambda m=_model, t=_label: (t, *_folds(m)[0], float(np.mean(_folds(m)[0])), _wape(m, "val")))
pair("folds moving average", TUNED, "| Moving average |" + " not recorded |" * 5 + " {:.4f} | {:.4f} |",
     lambda: tuple(_json(TUNED)["moving_avg_4_baseline"][k] for k in ("mean_val_wape", "pooled_val_wape")))


def _largest_fold() -> tuple:
    scores, units = _folds("ensemble")
    biggest, best = int(np.argmax(units)), int(np.argmin(scores))
    assert biggest == best, "the fold with the most units no longer has the blend's lowest WAPE"
    return biggest + 1, int(units[biggest]), scores[biggest]


pair("largest fold", OOF, "Fold {} has the most units ({:,}) and the blend's lowest WAPE ({:.4f})", _largest_fold)
pair("tuned ensemble field", TUNED, "`ensemble` holds {:.4f}, which is the pooled value",
     lambda: (_json(TUNED)["candidates"]["ensemble"]["mean_val_wape"],))
pair("rebuilt ensemble mean", OOF, "The mean of folds, {:.4f}, is rebuilt",
     lambda: (float(np.mean(_folds("ensemble")[0])),))
pair("trial count", "models/tuning_trials.csv", "ran {} trials", lambda: (len(_csv("models/tuning_trials.csv")),))
pair("backtest lead time", BACKTEST, "lead time of {} week, all products",
     lambda: (("one",) if _row(BACKTEST, policy="naive", lead_time_weeks=1, abc_class="ALL") else ()))
for _policy in ("naive", "moving_avg_4", "best_model", "best_model_safety"):
    pair(f"backtest {_policy}", BACKTEST, "| `{}` | {:.2%} | {} | {:.2f} |",
         lambda p=_policy: (lambda r: (p, float(r["fill_rate"]), int(r["stockout_weeks"]), float(r["avg_on_hand"])))(
             _row(BACKTEST, policy=p, lead_time_weeks=1, abc_class="ALL")))
pair("backtest document model", "docs/BACKTEST.md", "use the served blend (`{}`)",
     lambda: _find("docs/BACKTEST.md", r"`best_model_safety`:\*\* `(\w+)` \(the served blend\)"))


def _backtest_row(policy: str) -> dict:
    return _row(BACKTEST, policy=policy, lead_time_weeks=1, abc_class="ALL")


def _against_naive() -> tuple:
    own, naive = _backtest_row("best_model"), _backtest_row("naive")
    values = tuple(float(r[k]) for k in ("fill_rate", "avg_on_hand") for r in (own, naive))
    assert values[0] < values[1] and values[2] < values[3], "best_model is no longer below naive on both"
    return values


pair("backtest against naive", BACKTEST,
     "filled less demand than `naive` ({:.2%} against {:.2%}) and held less stock ({:.2f} against {:.2f} units)",
     _against_naive)


@lru_cache(maxsize=None)
def _stockout_weeks(policy: str) -> tuple[int, ...]:
    """Stockout weeks of the blend (stored) then of ridge (replayed in memory), at lead times 1 and 2."""
    def read(path: str) -> pd.DataFrame:
        return pd.read_csv(ROOT / path, dtype={"product_id": str})

    ridge = run_policy_backtest(
        read("data/processed/predictions.csv"), _parquet(WEEKLY), read(FORECAST),
        intelligence=read("data/processed/product_intelligence.csv"), best_model_name="ridge_raw",
        oof_val=read(OOF), segments=read("data/processed/product_segments.csv"),
    ).set_index(["policy", "lead_time_weeks", "abc_class"])["stockout_weeks"]
    stored = tuple(int(_row(BACKTEST, policy=policy, lead_time_weeks=n, abc_class="ALL")["stockout_weeks"]) for n in (1, 2))
    return (*stored, *(int(ridge[(policy, n, "ALL")]) for n in (1, 2)))


def _worse_without_safety() -> tuple:
    values = _stockout_weeks("best_model")
    assert values[0] > values[2] and values[1] > values[3], "the blend is no longer worse than ridge"
    return values


pair("backtest against ridge", "data/processed/predictions.csv",
     "the blend had {} and {} stockout weeks against {} and {} for ridge, at lead times of one and two weeks",
     _worse_without_safety)
pair("backtest against ridge with safety", "data/processed/predictions.csv",
     "With safety stock the blend had {} and {} stockout weeks against {} and {} for ridge",
     lambda: _stockout_weeks("best_model_safety"))

# 6: uncertainty
srs("quantile requirement", "quantile models ({})", r"\| (FR-M-13) \|")
pair("coverage target", COVER, "inside the range {:.0%} of the time", lambda: (_json(COVER)["target_coverage"],))
pair("range offset", COVER, "the same {} units", lambda: (_json(COVER)["residual_correction_offset"],))
for _split, _label in [("val", "Validation"), ("test", "Test")]:
    pair(f"coverage {_split}", COVER, "| {} | {:.2%} | {:.2%} |",
         lambda s=_split, t=_label: (t, _json(COVER)[f"{s}_raw"], _json(COVER)[f"{s}_calibrated"]))
pair("coverage by construction", COVER, "So {:.2%} on validation", lambda: (_json(COVER)["val_calibrated"],))

# 7: importance
pair("explain weights", CONFIG, "{} x ridge weight x scaled value",
     lambda: (_json(CONFIG)["components"]["ridge_raw"],))
pair("centred weight", CONFIG, "also gets {} x (its value minus its training average)",
     lambda: (_json(CONFIG)["components"]["moving_avg_4"],))
for _name in _json("models/feature_list.json"):
    pair(f"importance {_name}", IMPORTANCE, "| `{}` | {:.2%} | {:.2f} |",
         lambda f=_name: (f, float(_row(IMPORTANCE, feature=f)["gain_importance"]),
                          float(_row(IMPORTANCE, feature=f)["mean_abs_contribution"])))
pair("group shares", IMPORTANCE, "`base` {:.1%}, `g3` {:.1%}",
     lambda: tuple(sum(float(r["gain_importance"]) for r in _csv(IMPORTANCE) if r["group"] == g) for g in ("base", "g3")))


# 8: gaps
@lru_cache(maxsize=None)
def _features(live: bool) -> pd.DataFrame:
    """Last-year features as served: the live week, or every row of the feature table."""
    weekly, closed = _parquet(WEEKLY), pd.DataFrame(_csv("data/processed/closed_weeks.csv"))
    if live:
        return build_future_features(weekly, closed_weeks=closed, target_week=_live_week(), groups=("g3",))
    return build_features(weekly, closed_weeks=closed, groups=("base", "g3"))


def _live_week() -> str:
    weeks = {r["week_start"] for r in _csv(FORECAST)}
    assert len(weeks) == 1
    return weeks.pop()


def _added() -> tuple:
    """Products given the added weeks, then products and weeks that had no sales row and got zero."""
    weekly = _parquet(WEEKLY)
    added = prior_year_topup(weekly, _parquet(PRIOR))
    have = set(zip(weekly["product_id"], weekly["week_start"]))
    zero = [p for p, w in zip(added["product_id"], added["week_start"]) if (p, w) not in have]
    return added["product_id"].nunique(), len(set(zero)), len(zero)


def _live_available() -> tuple:
    live = _features(True)
    return _live_week(), int(live["yoy_available"].sum()), len(live)


def _above_training() -> tuple:
    """Live products whose last-year index is above every training row, with that maximum."""
    table = _features(False)
    top = float(table.loc[table["week_start"] < pd.Timestamp(_json(CONFIG)["test_start"]), "yoy_seasonal_index"].max())
    above = _features(True).query("yoy_seasonal_index > @top").sort_values("product_id")
    assert len(above) == 2, "the number of live rows above the training maximum has changed"
    ids, values = list(above["product_id"]), [float(v) for v in above["yoy_seasonal_index"]]
    return (*ids, *values, top)


def _stretched() -> tuple:
    """Products whose served p90 equals the forecast."""
    rows = [r for r in _csv(FORECAST) if r["forecast_p90"] == r["forecast_weekly"]]
    assert len(rows) == 1, "the number of products with p90 equal to the forecast has changed"
    return rows[0]["product_id"], float(rows[0]["forecast_weekly"])


def _mostly_available() -> tuple:
    """Share of test rows with enough last-year weeks must stay above one half."""
    table = _features(False)
    assert table.loc[table["week_start"] >= pd.Timestamp(_json(CONFIG)["test_start"]), "yoy_available"].mean() > 0.5
    return ()


pair("added weeks", "src/features.py", "the weeks {:%Y-%m-%d}, {:%Y-%m-%d} and {:%Y-%m-%d} of the main data",
     lambda: PRIOR_YEAR_TOPUP_WEEKS)
pair("added week coverage", WEEKLY, "{} products get these weeks. {} product had no sales row in {} of them and gets zero",
     _added)
pair("live availability", FORECAST, "For week {}, `yoy_available` is 1 for {} of the {} products", _live_available)
pair("live index above training", PRIOR, "Products {} and {} have an index of {:.2f} and {:.2f}, above the training maximum of {:.2f}",
     _above_training)
pair("stretched range", FORECAST, "For product {}, p90 equals the forecast: {:,.2f} units", _stretched)
pair("test rows with last year", PRIOR, "The test scores had it for most rows", _mostly_available)
pair("typed weight lines", "src/train.py", "`src/train.py` (lines {}, {} and {}) and `src/results.py` (lines {} and {})",
     lambda: _lines("src/train.py", r'"ridge_raw": 0\.8|"moving_avg_4": 0\.2|0\.8 \* raw_ridge \+')
     + _lines("src/results.py", r"raw_pt = 0\.8 \*|ensemble_w: float = 0\.8"))
pair("trial requirement", CHANGES, "so {} is not met", lambda: _find(CHANGES, r"(FR-M-16) is not met"))
pair("stale ridge score", CONFIG, "ridge validation WAPE of {}, while tuning records a mean of folds of {:.4f}",
     lambda: (_json(CONFIG)["metrics_validation"]["ridge_raw_val_wape"],
              _json(TUNED)["candidates"]["ridge_raw"]["mean_val_wape"]))
pair("old Python wording", CHANGES, "still allow Python {}", lambda: _find(CHANGES, r"documents say Python (3\.10) or"))
pair("python only", CHANGES, "to Python {} only", lambda: _find(CHANGES, r"CR-011: Python (3\.11) only"))
pair("missing model status", CHANGES, "do not list the {} error", lambda: _find(CHANGES, r"CR-012: HTTP (503)"))

# 9: privacy
srs("api privacy rule", "personal data ({})", r"\| (FR-A-7) \| The API MUST NOT")
srs("database privacy rule", "yes or no flag ({})", r"\| (FR-DB-9) \|")

# 10: reproducibility
pair("seed", CONFIG, "Random seed: {}.", lambda: (_json(CONFIG)["seed"],))
for _library in _json(CONFIG)["library_versions"]:
    pair(f"version {_library}", CONFIG, "| {} | {} |",
         lambda n=_library: (n, _json(CONFIG)["library_versions"][n]))

# 11: viva points repeat three facts in their own words
pair("viva test WAPE", METRICS, "Test WAPE is {:.4f} for the blend and {:.4f} for the moving average",
     lambda: (_wape("ensemble", "test"), _wape("moving_avg_4", "test")))
pair("viva coverage", COVER, "coverage was {:.2%} against a target of {:.0%}. After widening, test coverage was {:.2%}",
     lambda: tuple(_json(COVER)[k] for k in ("val_raw", "target_coverage", "test_calibrated")))

# Text with digits that is a name or a reference, not a measured value.
NAMES = [
    r"^## \d+\. ",                                  # section headings
    r"\bCR-\d{3}\b",                                # change requests (checked against the file below)
    r"\bTask F1[67]\b",                             # task names (checked against the tests below)
    r"\bp[19]0\b",
    r"\bsection \d\b",                              # sections of this card
    r"\btest_\w+",                                  # test names (checked below)
    r"`[\w./-]+\.(?:py|json|csv|md|joblib|txt)`",   # file names
    r"```bash.*?```",                               # commands (checked below)
    r"`(?:g3|(?:lag|roll_mean|roll_std|yoy_mean)_\w+|moving_avg_4)`",
]


def _problem(name: str, text: str) -> str | None:
    """None if the card states the pair's current value, otherwise a message naming it."""
    _, source, template, values = next(p for p in PAIRS if p[0] == name)
    return _check(name, source, template, values(), text)


def _check(name, source, template, values, text) -> str | None:
    expected = template.format(*values)
    if expected in text:
        return None
    return f"{name}: {source} gives {values}, but the card does not say '{expected}'"


def _unchecked(text: str) -> list[str]:
    """Every line holding a digit that no pair, name or dated check covers."""
    covered = bytearray(len(text))
    spans = [p[2].format(*p[3]()) for p in PAIRS]
    for span in spans:
        for found in re.finditer(re.escape(span), text):
            covered[found.start():found.end()] = b"\x01" * (found.end() - found.start())
    for pattern in NAMES:
        for found in re.finditer(pattern, text, re.M | re.S if "```" in pattern else re.M):
            covered[found.start():found.end()] = b"\x01" * (found.end() - found.start())
    problems, start = [], 0
    for number, line in enumerate(text.split("\n"), 1):
        loose = [m.group() for m in re.finditer(r"\d(?:[\d.,]*\d)?", line)
                 if not all(covered[start + m.start():start + m.end()])]
        if loose:
            problems.append(f"line {number}: unchecked number {', '.join(loose)} in '{line}'")
        start += len(line) + 1
    return problems


def _bump(text: str) -> str:
    """The text with its last digit changed."""
    at = max(i for i, c in enumerate(text) if c.isdigit())
    return text[:at] + str((int(text[at]) + 1) % 10) + text[at + 1:]


CARD_TEXT = CARD.read_bytes().decode("utf-8").replace("\r\n", "\n") if CARD.exists() else ""
NAMES_OF_PAIRS = [p[0] for p in PAIRS]


def test_pair_names_are_unique():
    assert len(NAMES_OF_PAIRS) == len(set(NAMES_OF_PAIRS))


@pytest.mark.parametrize("name", NAMES_OF_PAIRS)
def test_card_matches_the_project_file(name):
    problem = _problem(name, CARD_TEXT)
    assert problem is None, problem


def test_no_number_in_the_card_is_unchecked():
    assert not _unchecked(CARD_TEXT), "\n".join(_unchecked(CARD_TEXT))


@pytest.mark.parametrize("name", [p[0] for p in PAIRS if re.search(r"\d", p[2].format(*p[3]()))])
def test_a_changed_value_fails_and_names_it(name):
    _, source, template, values = next(p for p in PAIRS if p[0] == name)
    current = values()
    expected = template.format(*current)
    changed = _bump(expected)
    # changed in the card
    problem = _check(name, source, template, current, CARD_TEXT.replace(expected, changed))
    assert problem and problem.startswith(f"{name}:") and expected in problem
    assert any(re.search(r"unchecked number", p) for p in _unchecked(CARD_TEXT.replace(expected, changed))) \
        or changed in [p[2].format(*p[3]()) for p in PAIRS]
    # changed in the file: one value at a time differs from what the card says
    for at, value in enumerate(current):
        other = (*current[:at], _other(value), *current[at + 1:])
        if template.format(*other) != expected:
            problem = _check(name, source, template, other, CARD_TEXT)
            assert problem and problem.startswith(f"{name}:") and source in problem


def _other(value):
    if isinstance(value, str):
        return _bump(value) if any(c.isdigit() for c in value) else value
    if isinstance(value, (int, np.integer)):
        return value + 1
    if isinstance(value, float):
        return value * 1.5 + 1
    return value + pd.Timedelta(days=1)


def test_there_are_eleven_sections_in_order_and_none_is_empty():
    parts = re.split(r"^## (.+)$", CARD_TEXT, flags=re.M)
    assert parts[1::2] == [f"{i}. {title}" for i, title in enumerate(SECTIONS, 1)]
    assert all(body.strip() for body in parts[2::2])


def _section(number: int) -> str:
    return re.split(r"^## .+$", CARD_TEXT, flags=re.M)[number]


def test_every_gap_says_what_we_would_do_next():
    gaps, requests = _section(8).split("### Change requests still marked Proposed")
    bold = re.findall(r"^\*\*.+\*\*$", gaps, re.M)
    assert bold and len(bold) == len(re.findall(r"^What we would do next: .+\.$", gaps, re.M))
    rows = re.findall(r"^\| CR-\d{3} \|(.*)\|$", requests, re.M)
    assert rows and all(len(r.split("|")) == 2 and all(cell.strip() for cell in r.split("|")) for r in rows)


def test_first_viva_point_is_the_unproven_last_year_signal():
    points = re.findall(r"^- \*\*(.+?)\*\*", _section(11), re.M)
    assert len(points) == 3 and "last-year signal" in points[0] and "unproven" in points[0]


def test_the_open_change_requests_are_exactly_the_proposed_ones():
    entries = re.split(r"^## (CR-\d{3}):", _text(CHANGES), flags=re.M)[1:]
    proposed = {name for name, body in zip(entries[::2], entries[1::2])
                if re.search(r"^- \*\*Status:\*\* Proposed", body, re.M)}
    assert set(re.findall(r"^\| (CR-\d{3}) \|", _section(8), re.M)) == proposed
    assert set(re.findall(r"CR-\d{3}", CARD_TEXT)) <= set(entries[::2])
    assert "CR-014" in entries[::2]  # written in Task M18


def test_named_tasks_tests_and_files_exist_and_no_commit_hash_is_cited():
    sources = {p.name: p.read_text(encoding="utf-8") for p in (ROOT / "tests").glob("test_*.py")}
    assert "Task F16" in sources["test_dashboard_mock_model_info.py"]
    assert "Task F17" in sources["test_dashboard_mock_features.py"]
    for name in set(re.findall(r"`(test_\w+)`", CARD_TEXT)) - {"test_start"}:
        assert any(f"def {name}(" in body for body in sources.values()), f"no test called {name}"
    for path in set(re.findall(r"`((?:src|tests|docs|models|data)/[\w./-]+\.\w+)`", CARD_TEXT)):
        assert (ROOT / path).is_file(), f"the card names a missing file: {path}"
    for module in re.findall(r"^python -m src\.(\w+)", CARD_TEXT, re.M):
        assert '__name__ == "__main__"' in _text(f"src/{module}.py")
    hashes = [h for h in re.findall(r"\b[0-9a-f]{7,40}\b", CARD_TEXT) if re.search("[a-f]", h) and re.search(r"\d", h)]
    assert not hashes, f"commit hashes are not allowed: {hashes}"


def test_both_importance_files_agree():
    assert _csv(IMPORTANCE) == _csv("models/feature_importance.csv")
