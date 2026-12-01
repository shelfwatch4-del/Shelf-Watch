"""Unit tests for feature attribution, exact decomposition, and explain helper."""

from __future__ import annotations

import json
from pathlib import Path
import shutil

import joblib
import numpy as np
import pandas as pd
import pytest

from src.explain import (
    ensemble_contributions,
    compute_feature_importance,
    explain_prediction,
    explain_row,
    generate_feature_importance_csv,
)
from src.features import build_features
from src.train import make_model, split_chronological

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"
PROCESSED = ROOT / "data" / "processed"
CSV_COLUMNS = ["model_name", "feature", "feature_group", "group", "gain_importance", "mean_abs_contribution"]
SERVED: list[str] = json.loads((MODELS / "feature_list.json").read_text(encoding="utf-8"))
CONFIG: dict = json.loads((MODELS / "config.json").read_text(encoding="utf-8"))
WEIGHTS = (CONFIG["components"]["ridge_raw"], CONFIG["components"]["moving_avg_4"])
ROUNDING = 5e-5  # half a unit of the 4th decimal, per row


def _generate_synthetic_data(n_samples: int = 100, n_features: int = 6, seed: int = 42) -> tuple[pd.DataFrame, pd.Series]:
    """Generate reproducible synthetic regression dataset."""
    rng = np.random.RandomState(seed)
    feature_names = [f"feat_{i}" for i in range(n_features)]
    X_mat = rng.randn(n_samples, n_features) * 5.0 + 10.0
    true_weights = rng.uniform(0.5, 3.0, size=n_features)
    y_vec = np.dot(X_mat, true_weights) + 15.0 + rng.randn(n_samples)

    df_X = pd.DataFrame(X_mat, columns=feature_names)
    s_y = pd.Series(y_vec, name="target")
    return df_X, s_y


def test_explain_row_lightgbm_sum_identity_20_rows() -> None:
    """LightGBM: base_value + sum(contributions) must equal model_output within 1e-6 on 20 rows."""
    X, y = _generate_synthetic_data(n_samples=80, n_features=5, seed=42)
    model = make_model("lightgbm", params={"n_estimators": 40, "num_leaves": 15})
    model.fit(X, y)

    rng = np.random.RandomState(123)
    random_indices = rng.choice(len(X), size=20, replace=False)

    for idx in random_indices:
        row = X.iloc[idx]
        exp = explain_row(model, row, feature_names=list(X.columns))

        base_val = exp["base_value"]
        contrib_sum = sum(exp["contributions"].values())
        model_out = exp["model_output"]

        diff = abs((base_val + contrib_sum) - model_out)
        assert diff < 1e-6, f"Row {idx}: diff {diff} exceeded 1e-6 tolerance."
        assert exp["scaling_factor"] == pytest.approx(1.0)
        assert exp["unscaled_output"] == pytest.approx(max(0.0, model_out))


def test_explain_row_ridge_pipeline_sum_identity_20_rows() -> None:
    """Ridge Pipeline: base_value + sum(contributions) must equal model_output within 1e-6 on 20 rows."""
    X, y = _generate_synthetic_data(n_samples=80, n_features=5, seed=77)
    # Inject some NaNs to test that imputer and scaler handle missing values properly
    X_with_nan = X.copy()
    X_with_nan.iloc[2, 0] = np.nan
    X_with_nan.iloc[5, 3] = np.nan
    X_with_nan.iloc[10, 1] = np.nan

    model = make_model("ridge", params={"alpha": 10.0})
    model.fit(X_with_nan, y)

    rng = np.random.RandomState(999)
    random_indices = rng.choice(len(X_with_nan), size=20, replace=False)

    for idx in random_indices:
        row = X_with_nan.iloc[idx]
        exp = explain_row(model, row, feature_names=list(X_with_nan.columns))

        base_val = exp["base_value"]
        contrib_sum = sum(exp["contributions"].values())
        model_out = exp["model_output"]

        diff = abs((base_val + contrib_sum) - model_out)
        assert diff < 1e-6, f"Row {idx}: diff {diff} exceeded 1e-6 tolerance."


def test_explain_row_scale_aware_scaling_factor() -> None:
    """Scale-aware targets return contributions in scaled space and report scaling factor."""
    X, y = _generate_synthetic_data(n_samples=40, n_features=4, seed=42)
    model = make_model("lightgbm", params={"n_estimators": 25})
    scale_denom = 12.5
    y_scaled = y / scale_denom
    model.fit(X, y_scaled)

    row = X.iloc[0]
    exp = explain_row(model, row, scale_factor=scale_denom)

    base_val = exp["base_value"]
    contrib_sum = sum(exp["contributions"].values())
    model_out = exp["model_output"]

    assert abs((base_val + contrib_sum) - model_out) < 1e-6
    assert exp["scaling_factor"] == pytest.approx(scale_denom)
    assert exp["unscaled_output"] == pytest.approx(max(0.0, model_out * scale_denom))


def test_explain_row_random_forest_pipeline_sum_identity_20_rows() -> None:
    """Random Forest Pipeline: base_value + sum(contributions) must equal model_output within 1e-6 on 20 rows."""
    X, y = _generate_synthetic_data(n_samples=80, n_features=5, seed=101)
    # Inject NaNs to test median imputer inside RF pipeline
    X_with_nan = X.copy()
    X_with_nan.iloc[3, 1] = np.nan
    X_with_nan.iloc[7, 4] = np.nan

    model = make_model("random_forest", params={"n_estimators": 25, "max_depth": 4})
    model.fit(X_with_nan, y)

    rng = np.random.RandomState(456)
    random_indices = rng.choice(len(X_with_nan), size=20, replace=False)

    for idx in random_indices:
        row = X_with_nan.iloc[idx]
        exp = explain_row(model, row, feature_names=list(X_with_nan.columns))

        base_val = exp["base_value"]
        contrib_sum = sum(exp["contributions"].values())
        model_out = exp["model_output"]

        diff = abs((base_val + contrib_sum) - model_out)
        assert diff < 1e-6, f"Row {idx}: diff {diff} exceeded 1e-6 tolerance."


def test_compute_feature_importance_schema_and_values() -> None:
    """compute_feature_importance must produce non-negative metrics and expected columns."""
    X_train, y_train = _generate_synthetic_data(n_samples=60, n_features=4, seed=1)
    X_test, _ = _generate_synthetic_data(n_samples=20, n_features=4, seed=2)

    model = make_model("lightgbm", params={"n_estimators": 20})
    model.fit(X_train, y_train)

    feature_cols = list(X_train.columns)
    fi = compute_feature_importance(model, X_test, feature_cols, model_name="lightgbm")

    expected_cols = {"model_name", "feature", "feature_group", "gain_importance", "mean_abs_contribution"}
    assert expected_cols.issubset(fi.columns)
    assert len(fi) == len(feature_cols)
    assert (fi["gain_importance"] >= 0.0).all()
    assert (fi["mean_abs_contribution"] >= 0.0).all()


def test_contracts_c16_c17_files_exist_and_valid() -> None:
    """Validate that data/processed/tuning_trials.csv and feature_importance.csv match contracts."""
    p_trials = Path("data/processed/tuning_trials.csv")
    assert p_trials.exists(), "data/processed/tuning_trials.csv must exist."
    df_trials = pd.read_csv(p_trials)
    expected_trials_cols = ["candidate", "trial_no", "params", "mean_val_wape", "is_best"]
    assert list(df_trials.columns) == expected_trials_cols
    assert len(df_trials) == 180

    p_fi = Path("data/processed/feature_importance.csv")
    assert p_fi.exists(), "data/processed/feature_importance.csv must exist."
    df_fi = pd.read_csv(p_fi)
    expected_fi_cols = {"model_name", "feature", "feature_group", "gain_importance", "mean_abs_contribution"}
    assert expected_fi_cols.issubset(df_fi.columns)
    assert sorted(df_fi["feature"]) == sorted(SERVED)


def test_explain_row_ensemble_sum_identity_20_rows() -> None:
    """Ensemble: base_value + sum(contributions) must equal model_output within 1e-6 on 20 rows."""
    feature_names = ["lag_1", "roll_mean_4", "roll_mean_8", "prod_past_mean", "yoy_mean_5w"]
    X, y = _generate_synthetic_data(n_samples=80, n_features=5, seed=333)
    X.columns = feature_names

    model = make_model("ridge", params={"alpha": 50.0})
    model.fit(X, y)

    rng = np.random.RandomState(888)
    random_indices = rng.choice(len(X), size=20, replace=False)

    for idx in random_indices:
        row = X.iloc[idx]
        exp = explain_row(model, row, feature_names=feature_names, is_ensemble=True)

        base_val = exp["base_value"]
        contrib_sum = sum(exp["contributions"].values())
        model_out = exp["model_output"]

        diff = abs((base_val + contrib_sum) - model_out)
        assert diff < 1e-6, f"Row {idx}: diff {diff} exceeded 1e-6 tolerance."


# --- global importance of the served model (contract C17, FR-M-17) -----------------


@pytest.fixture(scope="module")
def served_rows() -> tuple[pd.DataFrame, pd.DataFrame]:
    """(train, test) rows of the served feature table, with data paths relative to the repo."""
    with pytest.MonkeyPatch.context() as patch:
        patch.chdir(ROOT)
        weekly = pd.read_parquet(PROCESSED / "weekly_demand.parquet")
        closed = pd.read_csv(PROCESSED / "closed_weeks.csv")
        table = build_features(weekly, closed_weeks=closed, groups=tuple(CONFIG["groups"]))
    return split_chronological(table, test_start=CONFIG["test_start"])


@pytest.fixture(autouse=True)
def _repo_root(monkeypatch: pytest.MonkeyPatch) -> None:
    """src.explain uses paths relative to the project root."""
    monkeypatch.chdir(ROOT)


def _default_file_state() -> list[tuple[bytes, int]]:
    files = [PROCESSED / "feature_importance.csv", MODELS / "feature_importance.csv"]
    return [(f.read_bytes(), f.stat().st_mtime_ns) for f in files]


def _copy_models(target: Path) -> Path:
    target.mkdir()
    for name in ("best_model.joblib", "feature_list.json", "config.json"):
        shutil.copy(MODELS / name, target / name)
    return target


def test_importance_lists_served_features_and_shares_sum_to_one(tmp_path: Path) -> None:
    before = _default_file_state()
    out = tmp_path / "out"
    returned = generate_feature_importance_csv(output_dir=out)
    saved = pd.read_csv(out / "feature_importance.csv")

    assert [p.name for p in out.iterdir()] == ["feature_importance.csv"]
    assert _default_file_state() == before, "output_dir must leave the default folders alone"
    assert list(saved.columns) == CSV_COLUMNS == list(returned.columns)
    assert len(saved) == len(SERVED) == 16
    assert sorted(saved["feature"]) == sorted(SERVED)
    assert set(saved["model_name"]) == {"ensemble"}
    assert (saved["group"] == saved["feature_group"]).all()
    assert set(saved.loc[saved["feature"].str.startswith("yoy_"), "group"]) == {"g3"}
    assert saved["gain_importance"].between(0.0, 1.0).all()
    assert saved["gain_importance"].sum() == pytest.approx(1.0, abs=ROUNDING * len(saved))
    assert saved["gain_importance"].is_monotonic_decreasing
    share = saved["mean_abs_contribution"] / saved["mean_abs_contribution"].sum()
    assert np.allclose(saved["gain_importance"], share, atol=2 * ROUNDING)


def test_served_contributions_sum_to_the_blended_forecast(served_rows) -> None:
    _, test_df = served_rows
    model = joblib.load(MODELS / "best_model.joblib")
    base, matrix = ensemble_contributions(model, test_df, SERVED, WEIGHTS)
    ma = test_df["roll_mean_4"].to_numpy(dtype=np.float64)
    output = WEIGHTS[0] * model.predict(test_df[SERVED]) + WEIGHTS[1] * ma

    assert matrix.shape == (len(test_df), len(SERVED))
    assert np.max(np.abs(base + matrix.sum(axis=1) - output)) < 1e-6

    # the blend explained is the one stored as the ensemble test predictions
    stored = pd.read_csv(PROCESSED / "predictions.csv", dtype={"product_id": str})
    stored = stored[(stored["model_name"] == "ensemble") & (stored["split"] == "test")]
    mine = pd.DataFrame({
        "product_id": test_df["product_id"].astype(str),
        "week_start": pd.to_datetime(test_df["week_start"]).dt.strftime("%Y-%m-%d"),
        "blend": np.clip(output, 0.0, None),
    })
    joined = stored.merge(mine, on=["product_id", "week_start"])
    assert len(joined) == len(test_df) == len(stored)
    assert np.max(np.abs(joined["predicted"] - joined["blend"])) < 0.01


def test_moving_average_term_is_measured_from_the_training_mean(served_rows) -> None:
    train_df, test_df = served_rows
    model = joblib.load(MODELS / "best_model.joblib")
    base, matrix = ensemble_contributions(model, test_df, SERVED, WEIGHTS)
    train_mean = float(train_df["roll_mean_4"].mean())
    ridge = model.named_steps["model"]
    scaled = model.named_steps["scaler"].transform(model.named_steps["imputer"].transform(test_df[SERVED]))
    idx = SERVED.index("roll_mean_4")
    ridge_part = WEIGHTS[0] * scaled[:, idx] * ridge.coef_[idx]
    ma_part = WEIGHTS[1] * (test_df["roll_mean_4"].to_numpy(dtype=np.float64) - train_mean)

    assert np.allclose(matrix[:, idx], ridge_part + ma_part, atol=1e-8)
    assert base == pytest.approx(WEIGHTS[0] * ridge.intercept_ + WEIGHTS[1] * train_mean)
    # averaged over the training rows every contribution is zero
    _, train_matrix = ensemble_contributions(model, train_df, SERVED, WEIGHTS)
    assert np.max(np.abs(train_matrix.mean(axis=0))) < 1e-6


def test_importance_weights_come_from_config(tmp_path: Path) -> None:
    models_dir = _copy_models(tmp_path / "models")
    first = generate_feature_importance_csv(models_dir=models_dir, output_dir=tmp_path / "a")

    config = dict(CONFIG, components={"ridge_raw": 0.5, "moving_avg_4": 0.5})
    (models_dir / "config.json").write_text(json.dumps(config), encoding="utf-8")
    second = generate_feature_importance_csv(models_dir=models_dir, output_dir=tmp_path / "b")

    a = first.set_index("feature")["gain_importance"]
    b = second.set_index("feature")["gain_importance"].loc[a.index]
    assert not np.allclose(a, b, atol=1e-3)
    assert b["roll_mean_4"] > a["roll_mean_4"] + 0.05
    assert b.sum() == pytest.approx(1.0, abs=ROUNDING * len(b))


def test_importance_rejects_unusable_weights(tmp_path: Path) -> None:
    models_dir = _copy_models(tmp_path / "models")
    config = {k: v for k, v in CONFIG.items() if k != "components"}
    (models_dir / "config.json").write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(RuntimeError, match="components"):
        generate_feature_importance_csv(models_dir=models_dir, output_dir=tmp_path / "out")
    assert not (tmp_path / "out").exists()


def test_importance_is_reproducible_and_matches_the_stored_files(tmp_path: Path) -> None:
    assert CONFIG["seed"] == 42
    generate_feature_importance_csv(output_dir=tmp_path / "a")
    generate_feature_importance_csv(output_dir=tmp_path / "b")
    first = (tmp_path / "a" / "feature_importance.csv").read_bytes()

    assert first == (tmp_path / "b" / "feature_importance.csv").read_bytes()
    fresh = pd.read_csv(tmp_path / "a" / "feature_importance.csv")
    for stored in (PROCESSED / "feature_importance.csv", MODELS / "feature_importance.csv"):
        pd.testing.assert_frame_equal(pd.read_csv(stored), fresh, check_exact=False, atol=2e-4, rtol=0)


def test_explain_prediction_with_the_saved_model(served_rows) -> None:
    """Covers the path that loads models/best_model.joblib."""
    _, test_df = served_rows
    row = test_df.iloc[0]
    week = pd.Timestamp(row["week_start"]).strftime("%Y-%m-%d")
    result = explain_prediction(str(row["product_id"]), week)

    assert result["model_name"] == "ensemble"
    assert [f["name"] for f in result["features"]] == SERVED
    total = result["base_value"] + sum(f["contribution"] for f in result["features"])
    assert abs(total - result["model_output"]) < 1e-6
    model = joblib.load(MODELS / "best_model.joblib")
    ridge = float(model.predict(test_df.iloc[[0]][SERVED])[0])
    assert result["model_output"] == pytest.approx(WEIGHTS[0] * ridge + WEIGHTS[1] * float(row["roll_mean_4"]))

