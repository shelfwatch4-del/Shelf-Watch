"""Feature attribution, explainability helper, and global feature importance."""

from __future__ import annotations

from collections.abc import Sequence
import json
from pathlib import Path
from typing import Any

import joblib
from lightgbm import LGBMRegressor
import numpy as np
import pandas as pd
import shap
from sklearn.base import BaseEstimator
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline

from src.features import (
    FEATURE_COLUMNS,
    FEATURE_GROUPS,
    build_features,
)
from src.train import (
    DEFAULT_TEST_START,
    make_model,
    split_chronological,
)

DATA_PROCESSED_DIR: Path = Path("data/processed")
MODELS_DIR: Path = Path("models")

MA_FEATURE: str = "roll_mean_4"  # the moving-average part of the served blend
IDENTITY_TOL: float = 1e-6
IMPORTANCE_FILE: str = "feature_importance.csv"


def _read_json(path: Path) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _config_weights(config: dict[str, Any] | None = None) -> tuple[float, float]:
    """(ridge, moving average) blend weights from config.json ``components``."""
    from api.model_info import ensemble_weights  # the one validator of the blend

    return ensemble_weights(_read_json(MODELS_DIR / "config.json") if config is None else config)


def _load_served_bundle(models_dir: Path) -> tuple[Any, list[str], dict[str, Any]]:
    """The saved model, its ordered feature list and config.json."""
    model = joblib.load(models_dir / "best_model.joblib")
    features = [str(f) for f in _read_json(models_dir / "feature_list.json")]
    return model, features, _read_json(models_dir / "config.json")


def _load_features(groups: Sequence[str] | None = None) -> pd.DataFrame:
    """Feature table built from the processed weekly demand."""
    weekly = pd.read_parquet(DATA_PROCESSED_DIR / "weekly_demand.parquet")
    closed_weeks = pd.read_csv(DATA_PROCESSED_DIR / "closed_weeks.csv")
    if groups is None:
        return build_features(weekly, closed_weeks=closed_weeks)
    return build_features(weekly, closed_weeks=closed_weeks, groups=tuple(groups))



def explain_row(
    model: Any,
    feature_row: pd.Series | pd.DataFrame | np.ndarray,
    feature_names: Sequence[str] | None = None,
    scale_factor: float = 1.0,
    is_ensemble: bool = False,
    ensemble_weights: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """Explain a single observation with exact feature contributions and base value.

    Parameters
    ----------
    model:
        Trained estimator (LightGBM, Ridge Pipeline, or linear model).
    feature_row:
        Single row of feature values (Series, 1-row DataFrame, or 1D array).
    feature_names:
        Names of the features in order. Inferred if feature_row is Series or DataFrame.
    scale_factor:
        Scaling factor for scale-aware targets (defaults to 1.0 for raw targets).
    is_ensemble:
        Whether to explain the blend w_ridge * Ridge + w_ma4 * roll_mean_4. Here the whole
        moving-average term, w_ma4 * raw value, is added to the roll_mean_4 contribution.
    ensemble_weights:
        Tuple (w_ridge, w_ma4) for ensemble blending; read from models/config.json if None.

    Returns
    -------
    dict[str, Any]
        Dictionary containing:
        - 'feature_values': dict[str, float]
        - 'contributions': dict[str, float]
        - 'base_value': float
        - 'model_output': float
        - 'scaling_factor': float
        - 'unscaled_output': float
    """
    if is_ensemble:
        # Compute underlying Ridge explanation first
        base_exp = explain_row(
            model=model,
            feature_row=feature_row,
            feature_names=feature_names,
            scale_factor=scale_factor,
            is_ensemble=False,
        )
        w_ridge, w_ma4 = _config_weights() if ensemble_weights is None else ensemble_weights
        base_val = w_ridge * base_exp["base_value"]
        feat_vals = base_exp["feature_values"]
        ma4_val = float(feat_vals.get("roll_mean_4", 0.0))

        ens_contribs: dict[str, float] = {}
        for feat_k, c_val in base_exp["contributions"].items():
            if feat_k == "roll_mean_4":
                ens_contribs[feat_k] = w_ridge * c_val + w_ma4 * ma4_val
            else:
                ens_contribs[feat_k] = w_ridge * c_val

        ens_raw_output = w_ridge * base_exp["model_output"] + w_ma4 * ma4_val
        ens_contrib_sum = base_val + sum(ens_contribs.values())
        diff = abs(ens_contrib_sum - ens_raw_output)
        if diff > 1e-6:
            raise AssertionError(
                f"Ensemble decomposition identity failed: base_val + sum(contrib) = {ens_contrib_sum}, "
                f"ens_raw_output = {ens_raw_output}, diff = {diff} > 1e-6"
            )

        scale = float(scale_factor) if scale_factor is not None else 1.0
        ens_unscaled = float(np.clip(ens_raw_output * scale, 0.0, None))
        return {
            "feature_values": feat_vals,
            "contributions": ens_contribs,
            "base_value": base_val,
            "model_output": ens_raw_output,
            "scaling_factor": scale,
            "unscaled_output": ens_unscaled,
        }
    # 1. Normalize feature_row and extract names
    if isinstance(feature_row, pd.DataFrame):
        if len(feature_row) != 1:
            raise ValueError(f"feature_row DataFrame must have exactly 1 row, got {len(feature_row)}.")
        cols = list(feature_row.columns) if feature_names is None else list(feature_names)
        vals_1d = feature_row[cols].iloc[0].to_numpy(dtype=np.float64)
        df_1row = feature_row[cols].copy()
    elif isinstance(feature_row, pd.Series):
        cols = list(feature_row.index) if feature_names is None else list(feature_names)
        vals_1d = feature_row[cols].to_numpy(dtype=np.float64)
        df_1row = pd.DataFrame([feature_row[cols]], columns=cols)
    else:
        vals_1d = np.asarray(feature_row, dtype=np.float64).ravel()
        if feature_names is None:
            cols = [f"f{i}" for i in range(len(vals_1d))]
        else:
            cols = list(feature_names)
            if len(cols) != len(vals_1d):
                raise ValueError(f"Length mismatch: {len(cols)} feature names vs {len(vals_1d)} values.")
        df_1row = pd.DataFrame([vals_1d], columns=cols)

    feature_values: dict[str, float] = {col: float(vals_1d[j]) for j, col in enumerate(cols)}

    # 2. Extract contributions and base value by model family
    if isinstance(model, LGBMRegressor) or hasattr(model, "booster_"):
        # LightGBM TreeSHAP via pred_contrib=True
        # Returns [contrib_0, contrib_1, ..., contrib_{P-1}, base_value]
        pred_contrib = model.predict(df_1row, pred_contrib=True)
        pred_contrib_1d = np.asarray(pred_contrib, dtype=np.float64).ravel()
        base_value = float(pred_contrib_1d[-1])
        contributions = {col: float(pred_contrib_1d[j]) for j, col in enumerate(cols)}
        raw_output = float(model.predict(df_1row)[0])

    elif isinstance(model, Pipeline):
        imputer = model.named_steps.get("imputer")
        scaler = model.named_steps.get("scaler")
        estimator = model.named_steps.get("model")

        x_proc = vals_1d.copy().reshape(1, -1)
        if imputer is not None:
            # an imputer fitted on named columns gets them back (same float64 values)
            if hasattr(imputer, "feature_names_in_"):
                x_proc = imputer.transform(pd.DataFrame(x_proc, columns=cols))
            else:
                x_proc = imputer.transform(x_proc)
        if scaler is not None:
            x_proc = scaler.transform(x_proc)

        x_proc_1d = x_proc.ravel()

        if isinstance(estimator, RandomForestRegressor) or hasattr(estimator, "estimators_"):
            explainer = shap.TreeExplainer(estimator)
            shap_vals = explainer.shap_values(x_proc)
            exp_val = explainer.expected_value
            base_value = float(exp_val[0] if isinstance(exp_val, (list, np.ndarray)) else exp_val)
            contributions = {col: float(shap_vals[0, j]) for j, col in enumerate(cols)}
            raw_output = float(model.predict(df_1row)[0])

        elif hasattr(estimator, "coef_") and hasattr(estimator, "intercept_"):
            coef = np.asarray(estimator.coef_, dtype=np.float64).ravel()
            intercept = float(estimator.intercept_)
            base_value = intercept
            contributions = {col: float(coef[j] * x_proc_1d[j]) for j, col in enumerate(cols)}
            raw_output = float(model.predict(df_1row)[0])
        else:
            raise TypeError(f"Pipeline estimator {type(estimator)} does not expose linear coefficients or tree estimators.")

    elif isinstance(model, RandomForestRegressor) or hasattr(model, "estimators_"):
        explainer = shap.TreeExplainer(model)
        shap_vals = explainer.shap_values(vals_1d.reshape(1, -1))
        exp_val = explainer.expected_value
        base_value = float(exp_val[0] if isinstance(exp_val, (list, np.ndarray)) else exp_val)
        contributions = {col: float(shap_vals[0, j]) for j, col in enumerate(cols)}
        raw_output = float(model.predict(df_1row)[0])

    elif hasattr(model, "coef_") and hasattr(model, "intercept_"):
        coef = np.asarray(model.coef_, dtype=np.float64).ravel()
        base_value = float(model.intercept_)
        contributions = {col: float(coef[j] * vals_1d[j]) for j, col in enumerate(cols)}
        raw_output = float(model.predict(df_1row)[0])

    else:
        raise TypeError(f"Unsupported model type '{type(model)}' for exact explain_row.")

    # 3. Verify exact sum identity within 1e-6
    contrib_sum = base_value + sum(contributions.values())
    diff = abs(contrib_sum - raw_output)
    if diff > 1e-6:
        raise AssertionError(
            f"Decomposition identity failed: base_value + sum(contributions) = {contrib_sum}, "
            f"model_output = {raw_output}, diff = {diff} > 1e-6"
        )

    # 4. Handle scale-aware targets
    scale = float(scale_factor) if scale_factor is not None else 1.0
    unscaled_output = float(np.clip(raw_output * scale, 0.0, None))

    return {
        "feature_values": feature_values,
        "contributions": contributions,
        "base_value": base_value,
        "model_output": raw_output,
        "scaling_factor": scale,
        "unscaled_output": unscaled_output,
    }


def _get_feature_group(feature_name: str, groups: dict[str, list[str]] | None = None) -> str:
    """Map a feature name to its registered feature group."""
    group_map = FEATURE_GROUPS if groups is None else groups
    for g_name, f_list in group_map.items():
        if feature_name in f_list:
            return g_name
    return "base"


def ensemble_contributions(
    model: Pipeline,
    rows: pd.DataFrame,
    features: Sequence[str],
    weights: tuple[float, float],
) -> tuple[float, np.ndarray]:
    """Contributions of the blend, each measured from the training mean.

    Output = w_ridge * model.predict(X) + w_ma * roll_mean_4. Ridge contributions are
    w_ridge * coefficient * standardised value, so they are zero at the training mean.
    The moving-average term is centred on the same mean (taken from the fitted scaler):
    roll_mean_4 also gets w_ma * (value - mean), and w_ma * mean goes into the base value.

    Returns
    -------
    tuple[float, np.ndarray]
        ``(base_value, matrix)`` with one row per row of ``rows`` and one column per
        feature; ``base_value + matrix.sum(axis=1)`` equals the blended output.
    """
    feature_cols = list(features)
    steps = getattr(model, "named_steps", {})
    imputer, scaler, estimator = steps.get("imputer"), steps.get("scaler"), steps.get("model")
    if scaler is None or not hasattr(estimator, "coef_"):
        raise TypeError("The blend needs a Pipeline with a fitted scaler and a linear model.")
    if MA_FEATURE not in feature_cols:
        raise ValueError(f"The blend needs the '{MA_FEATURE}' feature.")

    X = rows[feature_cols]
    ma_values = X[MA_FEATURE].to_numpy(dtype=np.float64)
    if np.isnan(ma_values).any():
        raise ValueError(f"'{MA_FEATURE}' has missing values, so the blend is undefined.")

    X_proc = X if imputer is None else imputer.transform(X)
    coef = np.asarray(estimator.coef_, dtype=np.float64).ravel()
    w_ridge, w_ma = weights
    ma_idx = feature_cols.index(MA_FEATURE)
    ma_mean = float(scaler.mean_[ma_idx])

    matrix = w_ridge * scaler.transform(X_proc) * coef.reshape(1, -1)
    matrix[:, ma_idx] += w_ma * (ma_values - ma_mean)
    base_value = w_ridge * float(estimator.intercept_) + w_ma * ma_mean

    output = w_ridge * np.asarray(model.predict(X), dtype=np.float64) + w_ma * ma_values
    diff = float(np.max(np.abs(base_value + matrix.sum(axis=1) - output)))
    if diff > IDENTITY_TOL:
        raise AssertionError(f"Ensemble decomposition identity failed: max diff = {diff} > {IDENTITY_TOL}")
    return base_value, matrix


def compute_feature_importance(
    model: Any,
    test_df: pd.DataFrame,
    features: Sequence[str],
    feature_groups: dict[str, list[str]] | None = None,
    model_name: str = "lightgbm",
    ensemble_weights: tuple[float, float] | None = None,
) -> pd.DataFrame:
    """Compute gain importance and mean absolute contribution on test rows.

    Parameters
    ----------
    model:
        Trained model (LightGBM or Ridge Pipeline).
    test_df:
        Held-out test set DataFrame.
    features:
        List of feature column names.
    feature_groups:
        Optional feature group dictionary mapping group name -> list of features.
    model_name:
        Model identifier label (e.g. 'lightgbm', 'ridge' or 'ensemble'). For 'ensemble'
        with a linear Pipeline the blend is explained (see ``ensemble_contributions``) and
        ``gain_importance`` is each feature's share (0 to 1) of the summed mean absolute
        contributions.
    ensemble_weights:
        (w_ridge, w_ma4) for 'ensemble'; read from models/config.json if None.

    Returns
    -------
    pd.DataFrame
        DataFrame with columns:
        ['model_name', 'feature', 'feature_group', 'group', 'gain_importance', 'mean_abs_contribution']
    """
    feature_cols = list(features)
    X_test = test_df[feature_cols]

    # 1. Gain importance or absolute coefficient
    if isinstance(model, LGBMRegressor) or hasattr(model, "booster_"):
        # For LightGBM: gain importance
        booster = getattr(model, "booster_", model)
        gain_imp = booster.feature_importance(importance_type="gain")
        gain_values = [float(v) for v in gain_imp]

        # Mean absolute contribution on test rows using batch pred_contrib
        contrib_matrix = booster.predict(X_test, pred_contrib=True)[:, :-1]
        mean_abs_contrib = np.mean(np.abs(contrib_matrix), axis=0)

    elif isinstance(model, Pipeline):
        imputer = model.named_steps.get("imputer")
        scaler = model.named_steps.get("scaler")
        estimator = model.named_steps.get("model")
        X_proc = X_test.to_numpy(dtype=np.float64)
        if imputer is not None:
            # an imputer fitted on named columns gets them back (same float64 values)
            if hasattr(imputer, "feature_names_in_"):
                X_proc = imputer.transform(pd.DataFrame(X_proc, columns=feature_cols))
            else:
                X_proc = imputer.transform(X_proc)

        if isinstance(estimator, RandomForestRegressor) or hasattr(estimator, "estimators_"):
            gain_values = [float(v) for v in estimator.feature_importances_]
            explainer = shap.TreeExplainer(estimator)
            shap_matrix = explainer.shap_values(X_proc)
            mean_abs_contrib = np.mean(np.abs(shap_matrix), axis=0)
        elif hasattr(estimator, "coef_"):
            if scaler is not None:
                X_proc = scaler.transform(X_proc)
            coef = np.asarray(estimator.coef_, dtype=np.float64).ravel()
            contrib_matrix = X_proc * coef.reshape(1, -1)
            if model_name == "ensemble":
                weights = _config_weights() if ensemble_weights is None else ensemble_weights
                _, contrib_matrix = ensemble_contributions(model, test_df, feature_cols, weights)
                mean_abs_contrib = np.mean(np.abs(contrib_matrix), axis=0)
                sum_mac = float(np.sum(mean_abs_contrib))
                gain_values = [float(v / sum_mac) if sum_mac > 0 else 0.0 for v in mean_abs_contrib]
            else:
                gain_values = [float(v) for v in np.abs(coef)]
                mean_abs_contrib = np.mean(np.abs(contrib_matrix), axis=0)
        else:
            raise TypeError(f"Pipeline estimator {type(estimator)} not supported for feature importance.")

    elif isinstance(model, RandomForestRegressor) or hasattr(model, "estimators_"):
        gain_values = [float(v) for v in model.feature_importances_]
        explainer = shap.TreeExplainer(model)
        shap_matrix = explainer.shap_values(X_test.to_numpy(dtype=np.float64))
        mean_abs_contrib = np.mean(np.abs(shap_matrix), axis=0)

    elif hasattr(model, "coef_"):
        X_proc = X_test.to_numpy(dtype=np.float64)
        coef = np.asarray(model.coef_, dtype=np.float64).ravel()
        gain_values = [float(v) for v in np.abs(coef)]
        contrib_matrix = X_proc * coef.reshape(1, -1)
        mean_abs_contrib = np.mean(np.abs(contrib_matrix), axis=0)

    else:
        raise TypeError(f"Unsupported model type '{type(model)}' for feature importance.")

    rows: list[dict[str, Any]] = []
    for j, feat in enumerate(feature_cols):
        grp = _get_feature_group(feat, feature_groups)
        rows.append(
            {
                "model_name": model_name,
                "feature": feat,
                "feature_group": grp,
                "group": grp,
                "gain_importance": round(float(gain_values[j]), 4),
                "mean_abs_contribution": round(float(mean_abs_contrib[j]), 4),
            }
        )

    # Sort descending by gain_importance
    df_fi = pd.DataFrame(rows).sort_values(by="gain_importance", ascending=False).reset_index(drop=True)
    return df_fi


def generate_feature_importance_csv(
    features_df: pd.DataFrame | None = None,
    output_dir: Path | str | None = None,
    models_dir: Path | str | None = None,
) -> pd.DataFrame:
    """Importance of the served model on the test rows, saved as feature_importance.csv (FR-M-17).

    Nothing is fitted: the model, the feature list, the blend weights, the feature groups and
    the test start come from ``models_dir``.

    Parameters
    ----------
    features_df:
        Feature table; built from the processed data with the configured groups if None.
    output_dir:
        Folder for the CSV. If None it is written to both data/processed/ and models/.
    models_dir:
        Folder holding the saved model artefacts (default models/).

    Returns
    -------
    pd.DataFrame
        The saved rows, one per served feature, largest share first.
    """
    source_dir = MODELS_DIR if models_dir is None else Path(models_dir)
    model, features, config = _load_served_bundle(source_dir)
    model_name = str(config.get("model_name"))
    if model_name != "ensemble":
        raise ValueError(f"Only the served 'ensemble' blend is supported, config.json has '{model_name}'.")

    if features_df is None:
        features_df = _load_features(config["groups"])
    _, test_df = split_chronological(features_df, test_start=config["test_start"])

    df_fi = compute_feature_importance(
        model=model,
        test_df=test_df,
        features=features,
        model_name=model_name,
        ensemble_weights=_config_weights(config),
    )

    out_dirs = [DATA_PROCESSED_DIR, MODELS_DIR] if output_dir is None else [Path(output_dir)]
    for out_dir in out_dirs:
        out_dir.mkdir(parents=True, exist_ok=True)
        # LF on every OS, so a rerun gives the same bytes as the checked-out file
        df_fi.to_csv(out_dir / IMPORTANCE_FILE, index=False, lineterminator="\n")

    return df_fi


def explain_prediction(
    product_id: str,
    target_week: str,
    model: Any | None = None,
    features_df: pd.DataFrame | None = None,
    feature_cols: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Provide detailed explanation payload for a specific product and target week.

    Without a ``model`` the saved one is explained, with its own feature list, feature
    groups and blend weights from models/.
    """
    groups: Sequence[str] | None = None
    weights: tuple[float, float] | None = None
    served_cols: list[str] | None = None
    use_saved = model is None and (MODELS_DIR / "best_model.joblib").exists()
    if use_saved:
        model, served_cols, config = _load_served_bundle(MODELS_DIR)
        groups = config["groups"]
        weights = _config_weights(config)

    cols = list(feature_cols or served_cols or FEATURE_COLUMNS)

    if features_df is None:
        features_df = _load_features(groups)

    t_week = pd.Timestamp(target_week).normalize()
    sub = features_df.loc[
        (features_df["product_id"] == str(product_id)) & (pd.to_datetime(features_df["week_start"]).dt.normalize() == t_week)
    ]
    if sub.empty:
        raise ValueError(f"No observation found for product '{product_id}' at week '{target_week}'.")

    model_name_used = "ensemble"
    is_ens = True
    if model is None:
        # No saved model: fit a default Ridge
        train_df, _ = split_chronological(features_df, test_start=DEFAULT_TEST_START)
        model = make_model("ridge", params={"alpha": 157.4189})
        model.fit(train_df[cols], train_df["target"].to_numpy(dtype=np.float64))
    elif isinstance(model, LGBMRegressor) or hasattr(model, "booster_"):
        model_name_used = "lightgbm"
        is_ens = False
    elif isinstance(model, Pipeline) or hasattr(model, "coef_"):
        estimator = model.named_steps.get("model") if isinstance(model, Pipeline) else model
        if isinstance(estimator, RandomForestRegressor):
            model_name_used = "random_forest"
            is_ens = False
        else:
            model_name_used = "ensemble"
            is_ens = True

    row_data = sub.iloc[0]
    exp = explain_row(model, row_data[cols], feature_names=cols, is_ensemble=is_ens, ensemble_weights=weights)

    features_list = [
        {
            "name": feat,
            "group": _get_feature_group(feat),
            "value": exp["feature_values"][feat],
            "contribution": exp["contributions"][feat],
        }
        for feat in cols
    ]

    return {
        "product_id": str(product_id),
        "target_week": t_week.strftime("%Y-%m-%d"),
        "model_name": model_name_used,
        "base_value": exp["base_value"],
        "model_output": exp["model_output"],
        "features": features_list,
    }


def main() -> None:
    """Generate and display feature_importance.csv on disk."""
    print("=" * 80)
    print("TASK M15: GENERATING FEATURE IMPORTANCE (Served Model on Test Rows)")
    print("=" * 80)

    df_fi = generate_feature_importance_csv()
    csv_path = DATA_PROCESSED_DIR / IMPORTANCE_FILE

    print(f"\nSaved feature importance to {csv_path} ({len(df_fi)} features).")
    print(f"Final Model: {df_fi['model_name'].iloc[0]}")
    print("\nTop 10 features by importance and mean absolute contribution on test rows:")
    print(df_fi.head(10).to_string(index=False))


if __name__ == "__main__":
    main()
