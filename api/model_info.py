"""api/model_info.py - Served-model metadata for GET /api/model-info (CR-006, Task B3a).

Pure functions over the saved model files. Blend weights, feature names and fold counts are
always read from those files; none of their values is written here.
"""

from __future__ import annotations

import logging
import math
import numbers
from typing import Any, Dict, List, Mapping, Optional, Tuple

import numpy as np
import pandas as pd

from src.train import evaluate

logger = logging.getLogger(__name__)

CONFIG_FILE = "models/config.json"
FEATURE_FILE = "models/feature_list.json"
TUNED_FILE = "models/tuned_params.json"
COVERAGE_FILE = "models/interval_coverage.json"
METRICS_FILE = "data/processed/metrics.csv"

HEADLINE_KEYS = ("MAE", "RMSE", "WAPE", "bias")

REQUIRED_CONFIG_KEYS = (
    "model_name",
    "target_mode",
    "groups",
    "train_end",
    "test_start",
    "data_version",
    "library_versions",
    "n_features",
)
# The blend that src.explain.explain_row can decompose: (ML part, moving-average part).
ENSEMBLE = "ensemble"
ENSEMBLE_COMPONENTS = ("ridge_raw", "moving_avg_4")

WEIGHT_SUM_TOL = 1e-9
FOLD_MATCH_TOL = 1e-9


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def ensemble_weights(config: Mapping[str, Any]) -> Tuple[float, float]:
    """(ridge_raw, moving_avg_4) weights from config['components']; RuntimeError if unusable."""
    components = config.get("components")
    if not isinstance(components, Mapping) or not components:
        raise RuntimeError(f"'{CONFIG_FILE}' lacks 'components' (the ensemble blend weights).")
    for name in ENSEMBLE_COMPONENTS:
        if name not in components:
            raise RuntimeError(f"'{CONFIG_FILE}' key 'components' lacks the weight '{name}'.")
    extra = sorted(set(components) - set(ENSEMBLE_COMPONENTS))
    if extra:
        raise RuntimeError(f"'{CONFIG_FILE}' key 'components' has unsupported entries: {', '.join(extra)}.")
    for name, weight in components.items():
        if not _is_number(weight) or weight < 0:
            raise RuntimeError(f"'{CONFIG_FILE}' key 'components': weight '{name}' must be a number of 0 or more.")
    total = sum(components.values())
    if abs(total - 1.0) > WEIGHT_SUM_TOL:
        raise RuntimeError(f"'{CONFIG_FILE}' key 'components': the weights must sum to 1, they sum to {total}.")
    ridge, moving_avg = (float(components[name]) for name in ENSEMBLE_COMPONENTS)
    return ridge, moving_avg


def validate_model_metadata(config: Any, feature_list: Any) -> None:
    """Raise RuntimeError naming the file and the key if the served model is not fully described."""
    if not isinstance(config, Mapping):
        raise RuntimeError(f"'{CONFIG_FILE}' must hold a JSON object.")
    missing = [k for k in REQUIRED_CONFIG_KEYS if config.get(k) in (None, "", [], {})]
    if missing:
        raise RuntimeError(f"'{CONFIG_FILE}' lacks: {', '.join(missing)}.")
    if config["model_name"] == ENSEMBLE:
        ensemble_weights(config)
    if (
        not isinstance(feature_list, list)
        or not feature_list
        or not all(isinstance(f, str) and f for f in feature_list)
    ):
        raise RuntimeError(f"'{FEATURE_FILE}' must hold a non-empty list of feature names.")
    if len(set(feature_list)) != len(feature_list):
        raise RuntimeError(f"'{FEATURE_FILE}' lists a feature more than once.")
    if len(feature_list) != config["n_features"]:
        raise RuntimeError(
            f"'{FEATURE_FILE}' lists {len(feature_list)} features but '{CONFIG_FILE}' "
            f"key 'n_features' says {config['n_features']}."
        )


def served_candidate(config: Mapping[str, Any]) -> str:
    """Name of the served model among the tuning candidates."""
    if config["model_name"] == ENSEMBLE:
        return ENSEMBLE
    return f"{config['model_name']}_{config['target_mode']}"


def _finite(value: Any) -> bool:
    """A finite real number, numpy scalars included; text and booleans do not count."""
    return isinstance(value, numbers.Real) and not isinstance(value, bool) and math.isfinite(value)


def headline_metrics(metrics: Optional[pd.DataFrame], model_name: str) -> Optional[Dict[str, float]]:
    """MAE, RMSE, WAPE and bias of the served model's test row; None if they are not all stored."""
    needed = {"model_name", "split", *HEADLINE_KEYS}
    if metrics is not None and needed <= set(metrics.columns):
        rows = metrics[(metrics["model_name"] == model_name) & (metrics["split"] == "test")]
        if len(rows):
            row = rows.iloc[0]
            if all(_finite(row[key]) for key in HEADLINE_KEYS):
                return {key: float(row[key]) for key in HEADLINE_KEYS}
    logger.warning(
        "model-info: headline_metrics not available: '%s' lacks a complete test row for '%s'.",
        METRICS_FILE, model_name,
    )
    return None


def interval_coverage(stored: Any) -> Dict[str, Optional[float]]:
    """{val, test} coverage from the saved file; None for a value that is not a number from 0 to 1."""
    coverage: Dict[str, Optional[float]] = {}
    for key in ("val", "test"):
        value = stored.get(key) if isinstance(stored, Mapping) else None
        if _finite(value) and 0 <= value <= 1:
            coverage[key] = float(value)
        else:
            coverage[key] = None
            logger.warning(
                "model-info: interval_coverage not available: '%s' lacks a usable '%s'.", COVERAGE_FILE, key
            )
    return coverage


def _stored_folds(tuned_params: Any) -> Dict[str, List[float]]:
    candidates = tuned_params.get("candidates") if isinstance(tuned_params, Mapping) else None
    if not isinstance(candidates, Mapping) or not candidates:
        raise RuntimeError(f"'{TUNED_FILE}' lacks 'candidates'.")
    stored: Dict[str, List[float]] = {}
    for name, entry in candidates.items():
        folds = entry.get("fold_scores") if isinstance(entry, Mapping) else None
        if folds is None and name == ENSEMBLE:
            continue  # never tuned by src.tune, so it has no stored folds; rebuilt below
        if not isinstance(folds, list) or not folds or not all(_is_number(v) for v in folds):
            raise RuntimeError(f"'{TUNED_FILE}' candidate '{name}' lacks usable 'fold_scores'.")
        stored[name] = [float(v) for v in folds]
    if not stored:
        raise RuntimeError(f"'{TUNED_FILE}' holds no 'fold_scores'.")
    if len({len(v) for v in stored.values()}) != 1:
        raise RuntimeError(f"'{TUNED_FILE}' candidates have different numbers of 'fold_scores'.")
    return stored


def _scores_from_predictions(rows: pd.DataFrame, blocks: List[np.ndarray]) -> Tuple[List[float], float]:
    """(WAPE per week block, WAPE over all rows), with the training definition of WAPE."""
    folds = []
    for block in blocks:
        part = rows[rows["week_start"].isin(block)]
        folds.append(evaluate(part["actual"], part["predicted"])["WAPE"])
    return folds, evaluate(rows["actual"], rows["predicted"])["WAPE"]


def _rebuild(
    stored: Dict[str, List[float]], oof: Optional[pd.DataFrame], need_ensemble: bool
) -> Tuple[Dict[str, float], Optional[Tuple[List[float], float]]]:
    """Pooled WAPE of every stored candidate and, if needed, the ensemble's scores.

    Raises ValueError unless the saved predictions reproduce every stored set of fold scores.
    """
    if oof is None:
        raise ValueError("the saved validation predictions are missing or unreadable")
    absent = {"week_start", "actual", "predicted", "candidate"} - set(oof.columns)
    if absent:
        raise ValueError(f"the saved validation predictions lack the columns {', '.join(sorted(absent))}")
    n_folds = len(next(iter(stored.values())))
    blocks = np.array_split(np.sort(oof["week_start"].unique()), n_folds)

    pooled: Dict[str, float] = {}
    for name, folds in stored.items():
        rebuilt, pooled[name] = _scores_from_predictions(oof[oof["candidate"] == name], blocks)
        if not all(math.isclose(a, b, rel_tol=0.0, abs_tol=FOLD_MATCH_TOL) for a, b in zip(rebuilt, folds)):
            raise ValueError(f"the saved validation predictions do not reproduce the stored fold scores of '{name}'")
    if not need_ensemble:
        return pooled, None
    ensemble = _scores_from_predictions(oof[oof["candidate"] == ENSEMBLE], blocks)
    if not all(math.isfinite(v) for v in ensemble[0]):
        raise ValueError("the ensemble has a fold without a defined score")
    return pooled, ensemble


def build_fold_scores(
    tuned_params: Any, oof: Optional[pd.DataFrame], served_name: str
) -> Dict[str, Any]:
    """Validation fold scores per candidate: the stored ones, plus the ensemble's if it can be rebuilt."""
    stored = _stored_folds(tuned_params)
    need_ensemble = ENSEMBLE in tuned_params["candidates"] and ENSEMBLE not in stored
    pooled: Dict[str, float] = {}
    ensemble: Optional[Tuple[List[float], float]] = None
    try:
        pooled, ensemble = _rebuild(stored, oof, need_ensemble)
        note = (
            "fold_mean_wape and pooled_wape differ because one averages the "
            f"{len(next(iter(stored.values())))} folds and the other pools all rows."
        )
    except ValueError as exc:
        note = f"Only the stored fold scores are given, without pooled_wape, because {exc}."
        logger.warning("model-info fold scores: %s", note)

    def entry(name: str, folds: List[float], source: str, pooled_wape: Optional[float]) -> Dict[str, Any]:
        return {
            "candidate": name,
            "served": name == served_name,
            "source": source,
            "folds": folds,
            "fold_mean_wape": float(np.mean(folds)),
            "pooled_wape": pooled_wape,
        }

    candidates = [entry(name, folds, "stored", pooled.get(name)) for name, folds in stored.items()]
    if ensemble is not None:
        candidates.append(entry(ENSEMBLE, ensemble[0], "rebuilt", ensemble[1]))
    return {"metric": "WAPE", "split": "validation", "note": note, "candidates": candidates}
