"""Unit and integration tests for Task M12 result files (Contracts C2, C3, C4)."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
from typing import Any

import numpy as np
import pandas as pd
import pytest

from src.results import (
    compute_product_sigma_error,
    generate_all_m12_results,
    generate_predictions_and_metrics,
)


@pytest.fixture(scope="module")
def result_files(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """Generate all M12 result files into temporary folders.

    Returns their DataFrames, plus the folder holding the CSVs under ``data_dir``.
    """
    missing = [p for p in (Path("models/q10.joblib"), Path("models/q90.joblib")) if not p.exists()]
    if missing:
        pytest.skip(
            "needs " + " and ".join(p.as_posix() for p in missing)
            + " (restore from Git, or build with: python -m src.quantiles)"
        )
    root = tmp_path_factory.mktemp("m12")
    inputs = {
        "data/processed": ("weekly_demand.parquet", "closed_weeks.csv", "product_segments.csv"),
        # interval_coverage.json is optional to the generator, so a missing copy must fail here
        "models": (
            "oof_val_predictions.csv", "chosen_groups.json", "tuned_params.json", "feature_list.json",
            "best_model.joblib", "q10.joblib", "q90.joblib", "interval_coverage.json",
        ),
    }
    for folder, names in inputs.items():
        (root / folder).mkdir(parents=True)
        for name in names:
            shutil.copy(Path(folder) / name, root / folder / name)
    data_dir = root / "data" / "processed"
    results = generate_all_m12_results(data_dir=data_dir, models_dir=root / "models")
    return {**results, "data_dir": data_dir}


def test_predictions_csv_schema_and_integrity(result_files: dict[str, Any]) -> None:
    """Validate data/processed/predictions.csv schema, candidate row counts, and non-negativity (C2)."""
    p_path = result_files["data_dir"] / "predictions.csv"
    assert p_path.exists(), "data/processed/predictions.csv must exist."

    df = pd.read_csv(p_path, dtype={"product_id": str, "model_name": str, "split": str})
    expected_cols = ["product_id", "week_start", "actual", "predicted", "model_name", "split"]
    assert list(df.columns) == expected_cols, f"Columns mismatch. Expected {expected_cols}, got {list(df.columns)}"

    # Check splits
    assert set(df["split"].unique()) == {"val", "test"}

    # Check candidates
    expected_candidates = {
        "naive",
        "moving_avg_4",
        "ridge_raw",
        "random_forest_raw",
        "lightgbm_raw",
        "ridge_scale_aware",
        "random_forest_scale_aware",
        "lightgbm_scale_aware",
        "ensemble",
    }
    assert expected_candidates.issubset(df["model_name"].unique()), "Missing candidates in predictions.csv"

    # Exactly 800 test rows per candidate (100 products * 8 test weeks)
    test_df = df[df["split"] == "test"]
    test_counts = test_df.groupby("model_name").size()
    for cand in expected_candidates:
        assert test_counts.get(cand, 0) == 800, f"Expected 800 test rows for '{cand}', got {test_counts.get(cand, 0)}"

    # 100 products represented
    assert test_df["product_id"].nunique() == 100, f"Expected 100 products, got {test_df['product_id'].nunique()}"

    # No missing or negative predictions
    assert not df["predicted"].isna().any(), "Found NaN in predicted column."
    assert (df["predicted"] >= 0.0).all(), "Found negative predicted values."
    assert not df["actual"].isna().any(), "Found NaN in actual column."
    assert (df["actual"] >= 0.0).all(), "Found negative actual values."


def test_metrics_csv_schema_and_integrity(result_files: dict[str, Any]) -> None:
    """Validate data/processed/metrics.csv schema, absence of MAPE, and finite values (C3)."""
    m_path = result_files["data_dir"] / "metrics.csv"
    assert m_path.exists(), "data/processed/metrics.csv must exist."

    df = pd.read_csv(m_path, dtype={"model_name": str, "split": str})
    expected_cols = ["model_name", "split", "MAE", "RMSE", "WAPE", "bias"]
    assert list(df.columns) == expected_cols, f"Columns mismatch. Expected {expected_cols}, got {list(df.columns)}"

    # Both splits present for all candidates
    assert set(df["split"].unique()) == {"val", "test"}
    assert "MAPE" not in df.columns, "MAPE is strictly forbidden."

    for col in ("MAE", "RMSE", "WAPE", "bias"):
        assert pd.api.types.is_numeric_dtype(df[col]), f"Column {col} must be numeric."
        assert not df[col].isna().any(), f"Column {col} contains NaN values."
        assert np.isfinite(df[col]).all(), f"Column {col} contains infinite values."

    # MAE, RMSE, WAPE must be strictly non-negative
    for col in ("MAE", "RMSE", "WAPE"):
        assert (df[col] >= 0.0).all(), f"Column {col} must be non-negative."


def test_next_week_forecast_csv_schema_and_constraints(result_files: dict[str, Any]) -> None:
    """Validate data/processed/next_week_forecast.csv against Contract C4 & Addendum C4."""
    f_path = result_files["data_dir"] / "next_week_forecast.csv"
    assert f_path.exists(), "data/processed/next_week_forecast.csv must exist."

    df = pd.read_csv(f_path, dtype={"product_id": str})
    expected_cols = [
        "product_id",
        "week_start",
        "forecast_weekly",
        "forecast_p10",
        "forecast_p90",
        "sigma_error",
        "avg_weekly_units_train",
        "last_avg_price",
    ]
    assert list(df.columns) == expected_cols, f"Columns mismatch. Expected {expected_cols}, got {list(df.columns)}"

    # Exactly 100 products for week 2011-12-05
    assert len(df) == 100, f"Expected exactly 100 rows, got {len(df)}"
    assert df["product_id"].nunique() == 100, "All product_ids must be unique."
    assert (df["week_start"] == "2011-12-05").all(), "All week_start must be '2011-12-05'."

    # Forecast constraints: 0 <= p10 <= forecast_weekly <= p90
    assert not df.isna().any().any(), "next_week_forecast.csv contains NaN values."
    assert (df["forecast_weekly"] >= 0.0).all(), "forecast_weekly has negative values."
    assert (df["forecast_p10"] >= 0.0).all(), "forecast_p10 has negative values."
    assert (df["forecast_p90"] >= 0.0).all(), "forecast_p90 has negative values."
    assert (df["forecast_p10"] <= df["forecast_weekly"]).all(), "Constraint violation: forecast_p10 > forecast_weekly"
    assert (df["forecast_weekly"] <= df["forecast_p90"]).all(), "Constraint violation: forecast_weekly > forecast_p90"

    # sigma_error >= 0.0
    assert (df["sigma_error"] >= 0.0).all(), "sigma_error must be >= 0."

    # avg_weekly_units_train > 0.0 and last_avg_price > 0.0
    assert (df["avg_weekly_units_train"] > 0.0).all(), "avg_weekly_units_train must be > 0."
    assert (df["last_avg_price"] > 0.0).all(), "last_avg_price must be > 0."


def test_sigma_error_fallback_logic() -> None:
    """compute_product_sigma_error must fall back to pooled segment sigma when obs < 6."""
    mock_oof = pd.DataFrame(
        {
            "product_id": ["P1", "P1", "P1", "P2", "P2", "P2", "P2", "P2", "P2", "P2"],
            "actual": [10.0, 10.0, 10.0, 20.0, 22.0, 19.0, 21.0, 20.0, 23.0, 18.0],
            "predicted": [12.0, 8.0, 15.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0],
            "candidate": ["ridge_raw"] * 10,
        }
    )
    mock_seg = pd.DataFrame(
        {
            "product_id": ["P1", "P2"],
            "segment": ["high", "high"],
        }
    )

    sigma_map = compute_product_sigma_error(mock_oof, mock_seg, best_candidate="ridge_raw", min_observations=6)

    # P1 has only 3 obs (< 6), so it must take the pooled segment sigma
    # P2 has 7 obs (>= 6), so it must take its own std
    assert "P1" in sigma_map
    assert "P2" in sigma_map
    assert sigma_map["P1"] > 0.0
    assert sigma_map["P2"] > 0.0
    # P2 error std: predicted - actual = [0, -2, 1, -1, 0, -3, 2], std(ddof=1) is approx 1.73
    p2_err = np.array([0.0, -2.0, 1.0, -1.0, 0.0, -3.0, 2.0])
    assert sigma_map["P2"] == pytest.approx(float(np.std(p2_err, ddof=1)))


# ---------------------------------------------------------------- nothing under models/ is written by default

ROOT = Path(__file__).resolve().parent.parent
OOF_NAME = "oof_val_predictions.csv"
NOTE = "--write-oof"


def _project(root: Path, blend_rows: str) -> Path:
    """A private project: every models/ file and the processed inputs. blend_rows: stored, absent or changed."""
    shutil.copytree(ROOT / "models", root / "models")
    (root / "data" / "processed").mkdir(parents=True)
    for name in ("weekly_demand.parquet", "closed_weeks.csv", "product_segments.csv"):
        shutil.copy(ROOT / "data" / "processed" / name, root / "data" / "processed" / name)
    if blend_rows != "stored":
        path = root / "models" / OOF_NAME
        oof = pd.read_csv(path, dtype={"product_id": str})
        blend = oof["candidate"] == "ensemble"
        if blend_rows == "absent":
            oof = oof[~blend]
        else:
            oof.loc[blend, "predicted"] += 1.0
        oof.to_csv(path, index=False)
    return root


def _models_state(root: Path) -> dict[str, tuple[str, int]]:
    return {
        p.relative_to(root).as_posix(): (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns)
        for p in (root / "models").rglob("*")
        if p.is_file()
    }


def _run_results(root: Path, *args: str) -> str:
    done = subprocess.run(
        [sys.executable, "-B", "-m", "src.results", *args],
        cwd=root, env={**os.environ, "PYTHONPATH": str(ROOT)}, capture_output=True, text=True,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout


@pytest.fixture(scope="module")
def runs(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """The command line run without the flag on three kinds of stored file, and once with it."""
    done: dict[str, Any] = {}
    for name, blend_rows, args in (
        ("stored", "stored", ()), ("absent", "absent", ()), ("changed", "changed", ()),
        ("written", "absent", (NOTE,)),
    ):
        root = _project(tmp_path_factory.mktemp(name), blend_rows)
        before = _models_state(root)
        output = _run_results(root, *args)
        done[name] = {"root": root, "before": before, "after": _models_state(root), "output": output}
    return done


@pytest.mark.parametrize("name", ["stored", "absent", "changed"])
def test_normal_run_leaves_every_model_file_byte_identical(runs, name) -> None:
    run = runs[name]
    assert len(run["before"]) >= 12
    assert run["after"] == run["before"]
    for csv_name in ("predictions.csv", "metrics.csv", "next_week_forecast.csv"):
        assert (run["root"] / "data" / "processed" / csv_name).is_file()


@pytest.mark.parametrize("name", ["absent", "changed"])
def test_normal_run_says_when_the_stored_blend_rows_are_not_current(runs, name) -> None:
    assert NOTE in runs[name]["output"]
    assert NOTE not in runs["stored"]["output"]


def test_flag_writes_only_the_validation_predictions(runs) -> None:
    run = runs["written"]
    changed = {k for k in run["before"].keys() | run["after"].keys() if run["before"].get(k) != run["after"].get(k)}
    assert changed == {f"models/{OOF_NAME}"}
    written = pd.read_csv(run["root"] / "models" / OOF_NAME, dtype={"product_id": str})
    committed = pd.read_csv(ROOT / "models" / OOF_NAME, dtype={"product_id": str})
    pd.testing.assert_frame_equal(written, committed, check_exact=False, rtol=0, atol=1e-6)
    assert NOTE not in run["output"]


@pytest.mark.parametrize("name", ["stored", "absent", "changed"])
@pytest.mark.parametrize("csv_name", ["predictions.csv", "metrics.csv", "next_week_forecast.csv"])
def test_results_do_not_depend_on_the_flag(runs, name, csv_name) -> None:
    """The forecast's sigma_error uses the blend rows built in this run, not the stored ones."""
    read = lambda run: pd.read_csv(runs[run]["root"] / "data" / "processed" / csv_name)
    pd.testing.assert_frame_equal(read(name), read("written"))


@pytest.mark.parametrize("generate", [generate_all_m12_results, generate_predictions_and_metrics])
def test_the_functions_write_nothing_under_models_by_default(tmp_path, generate) -> None:
    root = _project(tmp_path, "absent")
    before = _models_state(root)
    generate(data_dir=root / "data" / "processed", models_dir=root / "models")
    assert _models_state(root) == before
