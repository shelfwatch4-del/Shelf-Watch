"""Tests for replenishment-policy backtesting engine (src/backtest.py)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
import numpy as np
import pandas as pd
import pytest
from scipy.stats import norm

from src.backtest import (
    C14_COLUMNS,
    C15_COLUMNS,
    POLICIES,
    compute_sigma_map,
    generate_backtest_report,
    resolve_best_model,
    run_policy_backtest,
    simulate_product_policy,
)

ROOT = Path(__file__).resolve().parents[1]
MOCK_DIR = Path("data/mock")
WEEKS = ["2011-10-10", "2011-10-17", "2011-10-24", "2011-10-31"]
VAL_WEEKS = [f"2011-08-{d:02d}" for d in (1, 8, 15, 22, 29)] + [f"2011-09-{d:02d}" for d in (5, 12, 19)]


def make_oof(errors: dict[str, float], products: tuple[str, ...] = ("PROD_A",)) -> pd.DataFrame:
    """Validation rows whose error (predicted - actual) is +e, -e, ... for each candidate."""
    return pd.DataFrame(
        [
            {"product_id": pid, "week_start": w, "actual": 50.0,
             "predicted": 50.0 + (e if i % 2 == 0 else -e), "candidate": name}
            for name, e in errors.items()
            for pid in products
            for i, w in enumerate(VAL_WEEKS)
        ]
    )


def make_segments(products: tuple[str, ...] = ("PROD_A",)) -> pd.DataFrame:
    return pd.DataFrame({"product_id": list(products), "segment": "high"})


def sigma_of(error: float) -> float:
    return round(float(np.std([error, -error] * (len(VAL_WEEKS) // 2), ddof=1)), 2)


@pytest.fixture
def toy_validation() -> dict[str, pd.DataFrame]:
    return {"oof_val": make_oof({"ensemble": 10.0}), "segments": make_segments()}


@pytest.fixture
def toy_predictions_and_meta() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Create a toy 1-product 4-week dataset for deterministic tests."""
    weeks = ["2011-10-10", "2011-10-17", "2011-10-24", "2011-10-31"]
    records = []
    for pol in ("naive", "moving_avg_4", "ensemble"):
        for w in weeks:
            records.append(
                {
                    "product_id": "PROD_A",
                    "week_start": w,
                    "actual": 50.0,
                    "predicted": 50.0,
                    "model_name": pol,
                    "split": "test",
                }
            )
    preds_df = pd.DataFrame(records)

    weekly_df = pd.DataFrame(
        [
            {
                "product_id": "PROD_A",
                "week_start": "2011-09-12",
                "units": 50,
                "orders": 5,
                "customers": 5,
                "avg_price": 2.0,
            },
            {
                "product_id": "PROD_A",
                "week_start": "2011-09-19",
                "units": 50,
                "orders": 5,
                "customers": 5,
                "avg_price": 2.0,
            },
            {
                "product_id": "PROD_A",
                "week_start": "2011-09-26",
                "units": 50,
                "orders": 5,
                "customers": 5,
                "avg_price": 2.0,
            },
            {
                "product_id": "PROD_A",
                "week_start": "2011-10-03",
                "units": 50,
                "orders": 5,
                "customers": 5,
                "avg_price": 2.0,
            },
        ]
    )

    meta_df = pd.DataFrame(
        [
            {
                "product_id": "PROD_A",
                "week_start": "2011-12-05",
                "forecast_weekly": 50.0,
                "forecast_p10": 30.0,
                "forecast_p90": 70.0,
                "sigma_error": 10.0,
                "avg_weekly_units_train": 50.0,
                "last_avg_price": 2.0,
            }
        ]
    )
    return preds_df, weekly_df, meta_df


def test_perfect_forecast_enough_stock_fill_rate_one(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """With perfect forecasts and ample stock, fill rate must be 1.0 and stockouts 0."""
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    summary_df = run_policy_backtest(
        predictions=preds_df,
        weekly=weekly_df,
        forecast_meta=meta_df,
        lead_times=(1,),
        **toy_validation,
    )
    assert not summary_df.empty
    for _, row in summary_df.iterrows():
        assert row["fill_rate"] == 1.0, f"Policy {row['policy']} fill rate is {row['fill_rate']}, expected 1.0"
        assert row["stockout_weeks"] == 0
        assert row["unmet_units"] == 0.0


def test_safety_stock_never_lowers_fill_rate() -> None:
    """Adding safety stock never lowers fill rate or increases unmet units in a toy case."""
    test_rows = pd.DataFrame(
        {
            "product_id": ["P1", "P1", "P1", "P1"],
            "week_start": ["2011-10-10", "2011-10-17", "2011-10-24", "2011-10-31"],
            "demand": [100.0, 150.0, 200.0, 250.0],
            "forecast": [80.0, 80.0, 80.0, 80.0],
        }
    )
    init_stock = 100.0
    lead_time = 1
    sigma = 30.0

    trace_base = simulate_product_policy(
        test_rows=test_rows,
        initial_stock=init_stock,
        lead_time=lead_time,
        policy="best_model",
        sigma=sigma,
    )
    trace_safety = simulate_product_policy(
        test_rows=test_rows,
        initial_stock=init_stock,
        lead_time=lead_time,
        policy="best_model_safety",
        sigma=sigma,
    )

    sold_base = sum(r["sold"] for r in trace_base)
    dem_base = sum(r["demand"] for r in trace_base)
    fill_base = sold_base / dem_base

    sold_safety = sum(r["sold"] for r in trace_safety)
    dem_safety = sum(r["demand"] for r in trace_safety)
    fill_safety = sold_safety / dem_safety

    assert fill_safety >= fill_base, f"Safety fill {fill_safety} < base fill {fill_base}"
    assert sum(r["unmet"] for r in trace_safety) <= sum(r["unmet"] for r in trace_base)


def test_backtest_determinism(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """Backtest output is strictly deterministic for identical inputs."""
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    res1 = run_policy_backtest(preds_df, weekly_df, meta_df, lead_times=(1, 2), **toy_validation)
    res2 = run_policy_backtest(preds_df, weekly_df, meta_df, lead_times=(1, 2), **toy_validation)
    pd.testing.assert_frame_equal(res1, res2)


def test_no_future_leakage_in_forecast(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """Decisions at week t depend only on week t forecast and prior orders, not future data."""
    test_rows_orig = pd.DataFrame(
        {
            "product_id": ["P1", "P1", "P1"],
            "week_start": ["2011-10-10", "2011-10-17", "2011-10-24"],
            "demand": [50.0, 60.0, 70.0],
            "forecast": [50.0, 60.0, 70.0],
        }
    )
    test_rows_perturbed = test_rows_orig.copy()
    # Drastically perturb future weeks (t=1 and t=2)
    test_rows_perturbed.loc[1:, "demand"] = [1000.0, 5000.0]
    test_rows_perturbed.loc[1:, "forecast"] = [2000.0, 8000.0]

    trace_orig = simulate_product_policy(test_rows_orig, 100.0, 1, "best_model", 10.0)
    trace_pert = simulate_product_policy(test_rows_perturbed, 100.0, 1, "best_model", 10.0)

    # Week 0 metrics MUST be completely unchanged
    assert trace_orig[0]["order_qty"] == trace_pert[0]["order_qty"]
    assert trace_orig[0]["sold"] == trace_pert[0]["sold"]
    assert trace_orig[0]["on_hand_end"] == trace_pert[0]["on_hand_end"]

    # Also verify via run_policy_backtest end-to-end
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    preds_orig = preds_df.copy()
    preds_pert = preds_df.copy()

    # Modify weeks after 2011-10-10 in predictions
    future_mask = preds_pert["week_start"] > "2011-10-10"
    preds_pert.loc[future_mask, "predicted"] = 9999.0
    preds_pert.loc[future_mask, "actual"] = 8888.0

    _, trace_df_orig = run_policy_backtest(preds_orig, weekly_df, meta_df, lead_times=(1,), return_weekly=True, **toy_validation)
    _, trace_df_pert = run_policy_backtest(preds_pert, weekly_df, meta_df, lead_times=(1,), return_weekly=True, **toy_validation)

    # For week 2011-10-10, every single metric must be identical across all policies
    w0_orig = trace_df_orig[trace_df_orig["week_start"] == "2011-10-10"].sort_values("policy").reset_index(drop=True)
    w0_pert = trace_df_pert[trace_df_pert["week_start"] == "2011-10-10"].sort_values("policy").reset_index(drop=True)

    pd.testing.assert_frame_equal(
        w0_orig[["policy", "lead_time_weeks", "on_hand_start", "order_qty", "arrived_qty", "sold", "unmet", "on_hand_end"]],
        w0_pert[["policy", "lead_time_weeks", "on_hand_start", "order_qty", "arrived_qty", "sold", "unmet", "on_hand_end"]],
    )


def test_backtest_abc_classes(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """When intelligence is provided, results include ALL and per ABC class slices."""
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    intel_df = pd.DataFrame(
        [
            {
                "product_id": "PROD_A",
                "abc_class": "A",
            }
        ]
    )

    summary = run_policy_backtest(
        preds_df,
        weekly_df,
        meta_df,
        intelligence=intel_df,
        lead_times=(1,),
        **toy_validation,
    )
    classes = set(summary["abc_class"].unique())
    assert "ALL" in classes
    assert "A" in classes


def test_backtest_without_intelligence(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """When intelligence is None, results include only ALL slice."""
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    summary = run_policy_backtest(
        preds_df,
        weekly_df,
        meta_df,
        intelligence=None,
        lead_times=(1,),
        **toy_validation,
    )
    classes = list(summary["abc_class"].unique())
    assert classes == ["ALL"]


def test_backtest_contract_schemas_and_bounds(
    toy_predictions_and_meta: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame],
    toy_validation: dict[str, pd.DataFrame],
) -> None:
    """Validate Contract C14 and C15 column order, types, and metric bounds."""
    preds_df, weekly_df, meta_df = toy_predictions_and_meta
    summary_df, weekly_df_out = run_policy_backtest(
        preds_df,
        weekly_df,
        meta_df,
        lead_times=(1, 2),
        return_weekly=True,
        **toy_validation,
    )

    assert list(summary_df.columns) == C14_COLUMNS
    assert list(weekly_df_out.columns) == C15_COLUMNS

    assert (summary_df["fill_rate"] >= 0.0).all() and (summary_df["fill_rate"] <= 1.0).all()
    assert (summary_df["stockout_weeks"] >= 0).all()
    assert (summary_df["avg_on_hand"] >= 0.0).all()
    assert (summary_df["unmet_units"] >= 0.0).all()
    assert set(summary_df["policy"].unique()).issubset(set(POLICIES))


def test_backtest_end_to_end_mock_data() -> None:
    """Run backtest on real mock files in data/mock/ if present."""
    preds_path = MOCK_DIR / "predictions.csv"
    weekly_path = MOCK_DIR / "weekly_demand.parquet"
    meta_path = MOCK_DIR / "next_week_forecast.csv"
    intel_path = MOCK_DIR / "product_intelligence.csv"

    if not (preds_path.exists() and weekly_path.exists() and meta_path.exists()):
        pytest.skip("Mock files not present for end-to-end test.")

    preds = pd.read_csv(preds_path)
    weekly = pd.read_parquet(weekly_path)
    meta = pd.read_csv(meta_path)
    intel = pd.read_csv(intel_path) if intel_path.exists() else None

    oof = preds[preds["split"] == "val"].rename(columns={"model_name": "candidate"})
    segments = pd.DataFrame({"product_id": preds["product_id"].unique(), "segment": "high"})

    summary = run_policy_backtest(
        predictions=preds,
        weekly=weekly,
        forecast_meta=meta,
        intelligence=intel,
        lead_times=(1, 2),
        best_model_name="ridge",
        oof_val=oof,
        segments=segments,
    )

    assert not summary.empty
    assert list(summary.columns) == C14_COLUMNS
    assert "ALL" in summary["abc_class"].values
    if intel is not None:
        assert any(c in summary["abc_class"].values for c in ("A", "B", "C"))


# ---------------------------------------------------------------- M16 (CR-019): which model, which sigma

MODELS_IN_TOY = ("ensemble", "ridge_raw", "lightgbm_raw", "random_forest_raw", "ridge_scale_aware")


def _many_models(names: tuple[str, ...] = MODELS_IN_TOY) -> dict[str, pd.DataFrame]:
    """One product; every model forecasts a different level and has a different validation error."""
    preds = pd.DataFrame(
        [
            {"product_id": "PROD_A", "week_start": w, "actual": 60.0, "predicted": level, "model_name": name, "split": "test"}
            for name, level in [("naive", 40.0), ("moving_avg_4", 45.0)] + [(n, 50.0 + 3 * i) for i, n in enumerate(names)]
            for w in WEEKS
        ]
    )
    weekly = pd.DataFrame({"product_id": "PROD_A", "week_start": ["2011-09-26", "2011-10-03"], "units": 20, "avg_price": 2.0})
    meta = pd.DataFrame([{"product_id": "PROD_A", "sigma_error": 777.0, "avg_weekly_units_train": 20.0}])
    return {
        "predictions": preds, "weekly": weekly, "forecast_meta": meta,
        "oof_val": make_oof({n: 10.0 + 5 * i for i, n in enumerate(names)}),
        "segments": make_segments(),
    }


def _trace(data: dict, **kwargs) -> pd.DataFrame:
    return run_policy_backtest(**data, lead_times=(1,), return_weekly=True, **kwargs)[1]


def _first(trace: pd.DataFrame, policy: str) -> pd.Series:
    return trace[trace["policy"] == policy].iloc[0]


def _expected_order(forecast: float, sigma: float, start: float = 60.0) -> float:
    return forecast * 2 + float(norm.ppf(0.95)) * sigma * np.sqrt(2) - start


def test_default_model_is_the_blend() -> None:
    data = _many_models()
    trace = _trace(data)
    pd.testing.assert_frame_equal(trace, _trace(data, best_model_name="ensemble"))
    assert _first(trace, "best_model")["order_qty"] == pytest.approx(50.0 * 2 - 60.0)
    assert _first(trace, "best_model_safety")["order_qty"] == pytest.approx(_expected_order(50.0, sigma_of(10.0)))


@pytest.mark.parametrize("name", ["lightgbm", "best_model", "naive", "moving_avg_4", "", None])
def test_unknown_model_raises_and_lists_the_available_names(name) -> None:
    with pytest.raises(ValueError) as error:
        run_policy_backtest(**_many_models(), best_model_name=name)
    assert repr(name) in str(error.value)
    assert f"Available models: {', '.join(sorted(MODELS_IN_TOY))}." in str(error.value)


def test_missing_default_raises_instead_of_picking_another_model() -> None:
    others = tuple(n for n in MODELS_IN_TOY if n != "ensemble")
    for names in (others, ("ridge",), ("best_model",)):
        with pytest.raises(ValueError, match="'ensemble'"):
            run_policy_backtest(**_many_models(names))


def test_model_without_validation_rows_is_not_replaced_by_ridge() -> None:
    data = _many_models()
    data["oof_val"] = data["oof_val"][data["oof_val"]["candidate"] != "ensemble"]
    with pytest.raises(ValueError, match="'ensemble'"):
        run_policy_backtest(**data)


def test_model_without_test_predictions_raises() -> None:
    data = _many_models()
    preds = data["predictions"]
    preds.loc[preds["model_name"] == "ensemble", "split"] = "val"
    with pytest.raises(ValueError, match="'ensemble'"):
        run_policy_backtest(**data)
    with pytest.raises(ValueError, match="'ensemble'"):
        resolve_best_model(preds, data["oof_val"])


def test_sigma_map_never_falls_back_to_ridge() -> None:
    with pytest.raises(ValueError, match="'ensemble'"):
        compute_sigma_map(make_oof({"ridge_raw": 10.0}), make_segments(), "ensemble")


def test_sigma_is_the_chosen_models_validation_error() -> None:
    data = _many_models()
    for i, name in enumerate(MODELS_IN_TOY):
        trace = _trace(data, best_model_name=name)
        want = _expected_order(50.0 + 3 * i, sigma_of(10.0 + 5 * i))
        assert _first(trace, "best_model_safety")["order_qty"] == pytest.approx(want), name


def test_changing_validation_errors_changes_only_the_safety_policy() -> None:
    data = _many_models()
    before = _trace(data)
    data["oof_val"] = make_oof({n: 40.0 for n in MODELS_IN_TOY})
    after = _trace(data)
    assert _first(after, "best_model_safety")["order_qty"] > _first(before, "best_model_safety")["order_qty"]
    keep = before["policy"] != "best_model_safety"
    pd.testing.assert_frame_equal(before[keep], after[keep])


def test_no_order_depends_on_test_errors_or_the_forecast_file_sigma() -> None:
    """The first order is placed before any demand is seen: test actuals must not move it."""
    data = _many_models()
    before = _trace(data)

    data["forecast_meta"] = data["forecast_meta"].assign(sigma_error=0.0)
    pd.testing.assert_frame_equal(before, _trace(data))

    preds = data["predictions"].copy()
    preds["actual"] = [(i % 4) * 500.0 for i in range(len(preds))]
    wild_val = preds.assign(split="val", actual=9999.0)
    data["predictions"] = pd.concat([preds, wild_val], ignore_index=True)
    after = _trace(data)
    for policy in POLICIES:
        assert _first(after, policy)["order_qty"] == _first(before, policy)["order_qty"], policy


def test_product_without_validation_sigma_raises() -> None:
    data = _many_models()
    extra = data["predictions"].assign(product_id="PROD_B")
    data["predictions"] = pd.concat([data["predictions"], extra], ignore_index=True)
    with pytest.raises(ValueError, match="PROD_B"):
        run_policy_backtest(**data)


def _run(args: list[str], cwd: Path, seed: int) -> subprocess.CompletedProcess:
    env = {**os.environ, "PYTHONHASHSEED": str(seed), "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run([sys.executable, *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=120)


def _cli(folder: Path, seed: int, extra: tuple[str, ...] = ()) -> tuple[bytes, ...]:
    """Run the command in ``folder`` on the toy files there; every input and output path is explicit."""
    data = _many_models()
    inputs = {"predictions": "predictions.csv", "forecast_meta": "forecast.csv", "oof_val": "oof.csv", "segments": "segments.csv"}
    for key, file in inputs.items():
        data[key].to_csv(folder / file, index=False)
    data["weekly"].assign(week_start=pd.to_datetime(data["weekly"]["week_start"])).to_parquet(folder / "weekly.parquet")
    pd.DataFrame({"product_id": ["PROD_A"], "abc_class": ["A"]}).to_csv(folder / "intel.csv", index=False)
    out = folder / f"out{seed}"
    outputs = [out / "summary.csv", out / "weekly.csv", out / "report.md"]
    done = _run(
        ["-m", "src.backtest", "--predictions", "predictions.csv", "--weekly", "weekly.parquet",
         "--forecast-meta", "forecast.csv", "--intelligence", "intel.csv", "--oof-predictions", "oof.csv",
         "--segments", "segments.csv", "--output", str(outputs[0]), "--output-weekly", str(outputs[1]),
         "--docs-output", str(outputs[2]), *extra],
        folder, seed,
    )
    assert done.returncode == 0, done.stderr
    return tuple(p.read_bytes() for p in outputs)


def test_command_is_identical_under_different_hash_seeds_and_defaults_to_the_blend(tmp_path: Path) -> None:
    runs = [_cli(tmp_path, seed) for seed in range(5)]
    assert all(r == runs[0] for r in runs)
    assert _cli(tmp_path, 5, ("--best-model-name", "ensemble")) == runs[0]
    assert _cli(tmp_path, 6, ("--best-model-name", "ridge_raw"))[:2] != runs[0][:2]
    assert b"`ensemble`" in runs[0][2]


def test_error_message_is_identical_under_different_hash_seeds(tmp_path: Path) -> None:
    code = (
        "import pandas as pd\n"
        "from src.backtest import resolve_best_model\n"
        f"names = {list(MODELS_IN_TOY)!r}\n"
        "p = pd.DataFrame({'model_name': names, 'split': 'test'})\n"
        "try:\n    resolve_best_model(p, pd.DataFrame({'candidate': names}), 'lightgbm')\n"
        "except ValueError as e:\n    print(e)\n"
    )
    messages = set()
    for seed in range(5):
        done = _run(["-c", code], tmp_path, seed)
        assert done.returncode == 0, done.stderr
        messages.add(done.stdout)
    assert len(messages) == 1 and ", ".join(sorted(MODELS_IN_TOY)) in messages.pop()


def test_command_without_predictions_stops_and_writes_nothing(tmp_path: Path) -> None:
    done = _run(["-m", "src.backtest", "--predictions", "absent.csv", "--output", "s.csv",
                 "--output-weekly", "w.csv", "--docs-output", "r.md"], tmp_path, 0)
    assert done.returncode != 0 and "python -m src.results" in done.stderr
    assert not list(tmp_path.iterdir())


# ---------------------------------------------------------------- the stored files


@pytest.fixture(scope="module")
def served() -> dict:
    """The backtest run in memory on the project files, with the default model."""
    folder = ROOT / "data" / "processed"
    read = lambda path: pd.read_csv(path, dtype={"product_id": str})
    inputs = {
        "predictions": read(folder / "predictions.csv"),
        "weekly": pd.read_parquet(folder / "weekly_demand.parquet"),
        "forecast_meta": read(folder / "next_week_forecast.csv"),
        "intelligence": read(folder / "product_intelligence.csv"),
        "oof_val": read(ROOT / "models" / "oof_val_predictions.csv"),
        "segments": read(folder / "product_segments.csv"),
    }
    summary, trace = run_policy_backtest(**inputs, return_weekly=True)
    return {"summary": summary, "trace": trace, **inputs}


def _file_text(path: str) -> str:
    return (ROOT / path).read_bytes().decode("utf-8").replace("\r\n", "\n")


@pytest.mark.parametrize(("key", "path"), [("summary", "data/processed/policy_backtest.csv"),
                                           ("trace", "data/processed/policy_backtest_weekly.csv")])
def test_stored_backtest_is_the_blend_run(served: dict, key: str, path: str) -> None:
    assert served[key].to_csv(index=False, lineterminator="\n") == _file_text(path)


def test_stored_report_is_what_the_code_writes(served: dict) -> None:
    weeks = served["oof_val"].query("candidate == 'ensemble'")["week_start"]
    report = generate_backtest_report(served["summary"], "ensemble", (weeks.min(), weeks.max()))
    assert report == _file_text("docs/BACKTEST.md")
    assert "`ensemble`" in report and "LightGBM" not in report
    assert "validation" in report and "models/oof_val_predictions.csv" in report


def test_blend_sigma_is_the_stored_one(served: dict) -> None:
    sigma = compute_sigma_map(served["oof_val"], served["segments"], "ensemble")
    stored = served["forecast_meta"].set_index("product_id")["sigma_error"].to_dict()
    assert sigma == stored
