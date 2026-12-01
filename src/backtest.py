"""Replenishment-policy backtest engine (FR-R-9, Contract C14 & C15).

Simulates weekly-review order-up-to policies across the test period (2011-10-10
to 2011-11-28) to measure fill rate, stockout weeks, and inventory holding
for the Retail Inventory and Replenishment Manager.

The ``best_model`` policies use one named model, by default the served blend
(``ensemble``). The safety stock of ``best_model_safety`` uses that model's own
VALIDATION errors from models/oof_val_predictions.csv (rule FR-M-10). No policy
uses test errors: the test weeks are only replayed and scored.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import norm

from src.results import compute_product_sigma_error
from src.train import DEFAULT_TEST_START

POLICIES: tuple[str, ...] = (
    "naive",
    "moving_avg_4",
    "best_model",
    "best_model_safety",
)
C14_COLUMNS: list[str] = [
    "policy",
    "lead_time_weeks",
    "abc_class",
    "fill_rate",
    "stockout_weeks",
    "avg_on_hand",
    "unmet_units",
]
C15_COLUMNS: list[str] = [
    "policy",
    "lead_time_weeks",
    "product_id",
    "week_start",
    "on_hand_start",
    "order_qty",
    "arrived_qty",
    "demand",
    "sold",
    "unmet",
    "on_hand_end",
]

DEFAULT_PROCESSED_DIR = Path("data/processed")
DEFAULT_MOCK_DIR = Path("data/mock")
DEFAULT_MODELS_DIR = Path("models")
# The served blend, under the name it has in predictions.csv and oof_val_predictions.csv
DEFAULT_BEST_MODEL = "ensemble"


def compute_starting_stock(
    weekly: pd.DataFrame,
    forecast_meta: pd.DataFrame | None = None,
    test_start: str = DEFAULT_TEST_START,
    multiplier: float = 3.0,
) -> dict[str, float]:
    """Compute deterministic starting stock for each product.

    Starting stock = multiplier (default 3.0) x average training weekly units
    with no random noise.
    """
    starting_stock: dict[str, float] = {}

    if forecast_meta is not None and "avg_weekly_units_train" in forecast_meta.columns:
        for _, row in forecast_meta.iterrows():
            pid = str(row["product_id"])
            val = float(row["avg_weekly_units_train"])
            starting_stock[pid] = max(0.0, multiplier * val)

    # Fill any missing from weekly training history
    if "week_start" in weekly.columns and "units" in weekly.columns:
        w_df = weekly.copy()
        w_df["week_start"] = pd.to_datetime(w_df["week_start"])
        train_mask = w_df["week_start"] < pd.Timestamp(test_start)
        train_df = w_df[train_mask]
        train_means = train_df.groupby("product_id")["units"].mean().to_dict()
        for pid, mean_val in train_means.items():
            pid_str = str(pid)
            if pid_str not in starting_stock:
                starting_stock[pid_str] = max(0.0, multiplier * float(mean_val))

    return starting_stock


def resolve_best_model(
    predictions: pd.DataFrame,
    oof_val: pd.DataFrame,
    best_model_name: str = DEFAULT_BEST_MODEL,
) -> str:
    """Return ``best_model_name`` if it can be backtested, else raise. Nothing is substituted.

    A model can be backtested when it has test predictions (C2) and validation
    errors (oof_val_predictions.csv).
    """
    if "split" in predictions.columns:
        predictions = predictions[predictions["split"] == "test"]
    available = sorted(set(predictions["model_name"].astype(str)) & set(oof_val["candidate"].astype(str)))
    if best_model_name not in available:
        raise ValueError(
            f"Unknown best model {best_model_name!r}: it needs test predictions and validation errors. "
            f"Available models: {', '.join(available) or 'none'}."
        )
    return best_model_name


def compute_sigma_map(
    oof_val: pd.DataFrame,
    segments: pd.DataFrame,
    model_name: str = DEFAULT_BEST_MODEL,
) -> dict[str, float]:
    """Map product_id to the model's validation error spread (sigma_error, rule FR-M-10).

    Uses only validation (out-of-fold) errors, never test errors. Rounded to 2
    decimals, so for the blend it equals sigma_error in next_week_forecast.csv.
    """
    if model_name not in set(oof_val["candidate"]):
        # compute_product_sigma_error would otherwise fall back to ridge_raw
        raise ValueError(f"No validation errors for model {model_name!r}.")
    sigma = compute_product_sigma_error(oof_val, segments, best_candidate=model_name)
    return {pid: round(value, 2) for pid, value in sigma.items()}


def compute_abc_mapping(
    weekly: pd.DataFrame,
    test_start: str = DEFAULT_TEST_START,
) -> dict[str, str]:
    """Compute ABC revenue classification from training weekly demand (C11 rule)."""
    w_df = weekly.copy()
    w_df["week_start"] = pd.to_datetime(w_df["week_start"])
    train_mask = w_df["week_start"] < pd.Timestamp(test_start)
    train_df = w_df[train_mask].copy()

    price_col = "avg_price" if "avg_price" in train_df.columns else "price"
    if price_col not in train_df.columns:
        train_df["revenue"] = train_df["units"].astype(float)
    else:
        train_df["revenue"] = train_df["units"].astype(float) * train_df[price_col].astype(float)

    rev_by_prod = train_df.groupby("product_id")["revenue"].sum().sort_values(ascending=False)
    total_rev = float(rev_by_prod.sum())
    if total_rev <= 0:
        return {str(pid): "A" for pid in rev_by_prod.index}

    cum_share = rev_by_prod.cumsum() / total_rev
    abc_map: dict[str, str] = {}
    for pid, share in cum_share.items():
        pid_str = str(pid)
        if share <= 0.80:
            abc_map[pid_str] = "A"
        elif share <= 0.95:
            abc_map[pid_str] = "B"
        else:
            abc_map[pid_str] = "C"

    return abc_map


def simulate_product_policy(
    test_rows: pd.DataFrame,
    initial_stock: float,
    lead_time: int,
    policy: str,
    sigma: float,
    service_level: float = 0.95,
) -> list[dict[str, Any]]:
    """Simulate weekly order-up-to policy for one product across test weeks.

    Parameters
    ----------
    test_rows:
        DataFrame for one product sorted chronologically by week_start,
        containing 'week_start', 'demand' (or 'actual'), and 'forecast'.
    initial_stock:
        Starting on-hand inventory position before arrivals and demand.
    lead_time:
        Supplier lead time in weeks (L >= 1).
    policy:
        One of 'naive', 'moving_avg_4', 'best_model', 'best_model_safety'.
    sigma:
        Forecast error standard deviation (for safety stock).
    service_level:
        Target cycle service level (default 0.95).

    Returns
    -------
    list[dict[str, Any]]
        Weekly trace dictionaries conforming to Contract C15 fields.
    """
    z = float(norm.ppf(service_level))
    safety_stock = (z * sigma * np.sqrt(lead_time + 1)) if policy == "best_model_safety" else 0.0

    on_hand = float(initial_stock)
    pipeline = [0.0] * lead_time

    records: list[dict[str, Any]] = []

    for _, row in test_rows.iterrows():
        w_start = row["week_start"]
        if hasattr(w_start, "strftime"):
            w_str = w_start.strftime("%Y-%m-%d")
        else:
            w_str = str(w_start)[:10]

        on_hand_start = on_hand
        arrived = pipeline.pop(0) if pipeline else 0.0
        available = on_hand_start + arrived

        # Weekly inventory review: IP = available on hand + remaining in-transit orders
        ip = available + sum(pipeline)
        forecast = max(0.0, float(row["forecast"]))
        order_up_to = (forecast * (lead_time + 1)) + safety_stock
        order_qty = max(0.0, order_up_to - ip)
        pipeline.append(order_qty)

        # Demand realization (lost sales)
        demand = max(0.0, float(row["demand"]))
        sold = min(available, demand)
        unmet = max(0.0, demand - available)
        on_hand_end = available - sold

        records.append(
            {
                "policy": policy,
                "lead_time_weeks": int(lead_time),
                "product_id": str(row["product_id"]),
                "week_start": w_str,
                "on_hand_start": float(on_hand_start),
                "order_qty": float(order_qty),
                "arrived_qty": float(arrived),
                "demand": float(demand),
                "sold": float(sold),
                "unmet": float(unmet),
                "on_hand_end": float(on_hand_end),
            }
        )

        on_hand = on_hand_end

    return records


def run_policy_backtest(
    predictions: pd.DataFrame,
    weekly: pd.DataFrame,
    forecast_meta: pd.DataFrame,
    intelligence: pd.DataFrame | None = None,
    lead_times: tuple[int, ...] = (1, 2),
    best_model_name: str = DEFAULT_BEST_MODEL,
    return_weekly: bool = False,
    *,
    oof_val: pd.DataFrame,
    segments: pd.DataFrame,
) -> pd.DataFrame | tuple[pd.DataFrame, pd.DataFrame]:
    """Run replenishment-policy backtest for test weeks (FR-R-9, Contract C14/C15).

    Parameters
    ----------
    predictions:
        Contract C2 DataFrame (product_id, week_start, actual, predicted, model_name, split).
    weekly:
        Contract C1 DataFrame (product_id, week_start, units, ...).
    forecast_meta:
        Contract C4 DataFrame (product_id, avg_weekly_units_train, ...); used for starting stock.
    intelligence:
        Optional Contract C11 DataFrame with product_id and abc_class.
    lead_times:
        Tuple of lead times in weeks to simulate (default (1, 2)).
    best_model_name:
        Model behind both 'best_model' policies, as named in predictions (default 'ensemble').
        An unknown name raises ValueError listing the available names.
    return_weekly:
        If True, returns tuple (summary_df, weekly_df). If False, returns summary_df.
    oof_val:
        models/oof_val_predictions.csv (product_id, week_start, actual, predicted, candidate).
        The safety-stock sigma comes from these validation errors.
    segments:
        product_segments.csv (product_id, segment) for the pooled-sigma fallback.

    Returns
    -------
    pd.DataFrame or tuple[pd.DataFrame, pd.DataFrame]
        Summary metrics matching Contract C14, and optionally weekly tracking matching C15.
    """
    preds_df = predictions.copy()
    if "split" in preds_df.columns:
        preds_df = preds_df[preds_df["split"] == "test"]

    preds_df["product_id"] = preds_df["product_id"].astype(str)
    preds_df["week_start"] = pd.to_datetime(preds_df["week_start"])
    preds_df = preds_df.sort_values(["product_id", "week_start"])

    resolved_best_model = resolve_best_model(preds_df, oof_val, best_model_name)

    # Pre-compute starting stock & sigma maps
    starting_stocks = compute_starting_stock(weekly, forecast_meta)
    sigma_map = compute_sigma_map(oof_val, segments, resolved_best_model)
    best_products = preds_df.loc[preds_df["model_name"] == resolved_best_model, "product_id"]
    without_sigma = sorted(set(best_products) - set(sigma_map))
    if without_sigma:
        raise ValueError(f"No validation sigma for products: {', '.join(without_sigma)}.")

    # Determine ABC class per product
    abc_map: dict[str, str] = {}
    if intelligence is not None and "abc_class" in intelligence.columns:
        for _, row in intelligence.iterrows():
            abc_map[str(row["product_id"])] = str(row["abc_class"])
    else:
        abc_map = compute_abc_mapping(weekly)

    # Organize predictions per policy
    all_weekly_records: list[dict[str, Any]] = []

    for policy in POLICIES:
        if policy in ("naive", "moving_avg_4"):
            p_model = policy
        else:
            p_model = resolved_best_model

        pol_preds = preds_df[preds_df["model_name"] == p_model]
        if pol_preds.empty:
            continue

        for pid, group in pol_preds.groupby("product_id", sort=True):
            pid_str = str(pid)
            init_stock = starting_stocks.get(pid_str, 0.0)
            sigma = sigma_map[pid_str] if policy == "best_model_safety" else 0.0

            prod_data = pd.DataFrame(
                {
                    "product_id": pid_str,
                    "week_start": group["week_start"],
                    "demand": group["actual"],
                    "forecast": group["predicted"],
                }
            ).sort_values("week_start")

            for L in lead_times:
                records = simulate_product_policy(
                    test_rows=prod_data,
                    initial_stock=init_stock,
                    lead_time=L,
                    policy=policy,
                    sigma=sigma,
                )
                all_weekly_records.extend(records)

    weekly_df = pd.DataFrame(all_weekly_records, columns=C15_COLUMNS)

    # Compute summary metrics (C14)
    summary_rows: list[dict[str, Any]] = []

    if weekly_df.empty:
        summary_df = pd.DataFrame(columns=C14_COLUMNS)
        return (summary_df, weekly_df) if return_weekly else summary_df

    # Attach ABC class to weekly records
    weekly_df["abc_class"] = weekly_df["product_id"].map(lambda p: abc_map.get(str(p), "C"))

    for L in lead_times:
        for policy in POLICIES:
            pol_mask = (weekly_df["policy"] == policy) & (weekly_df["lead_time_weeks"] == L)
            sub_df = weekly_df[pol_mask]
            if sub_df.empty:
                continue

            # 1. Overall slice ('ALL')
            tot_demand = float(sub_df["demand"].sum())
            tot_sold = float(sub_df["sold"].sum())
            tot_unmet = float(sub_df["unmet"].sum())
            stockout_w = int((sub_df["unmet"] > 0).sum())
            avg_oh = float(sub_df["on_hand_end"].mean())
            fill_rate = float(tot_sold / tot_demand) if tot_demand > 0 else 1.0

            summary_rows.append(
                {
                    "policy": policy,
                    "lead_time_weeks": int(L),
                    "abc_class": "ALL",
                    "fill_rate": round(fill_rate, 4),
                    "stockout_weeks": stockout_w,
                    "avg_on_hand": round(avg_oh, 2),
                    "unmet_units": round(tot_unmet, 1),
                }
            )

            # 2. Per ABC class slice (if intelligence was provided)
            if intelligence is not None:
                for abc in ("A", "B", "C"):
                    abc_sub = sub_df[sub_df["abc_class"] == abc]
                    if abc_sub.empty:
                        continue
                    abc_dem = float(abc_sub["demand"].sum())
                    abc_sold = float(abc_sub["sold"].sum())
                    abc_unmet = float(abc_sub["unmet"].sum())
                    abc_stockout = int((abc_sub["unmet"] > 0).sum())
                    abc_avg_oh = float(abc_sub["on_hand_end"].mean())
                    abc_fill = float(abc_sold / abc_dem) if abc_dem > 0 else 1.0

                    summary_rows.append(
                        {
                            "policy": policy,
                            "lead_time_weeks": int(L),
                            "abc_class": abc,
                            "fill_rate": round(abc_fill, 4),
                            "stockout_weeks": abc_stockout,
                            "avg_on_hand": round(abc_avg_oh, 2),
                            "unmet_units": round(abc_unmet, 1),
                        }
                    )

    summary_df = pd.DataFrame(summary_rows, columns=C14_COLUMNS)
    # Ensure strict column dtypes
    summary_df["policy"] = summary_df["policy"].astype(str)
    summary_df["lead_time_weeks"] = summary_df["lead_time_weeks"].astype(int)
    summary_df["abc_class"] = summary_df["abc_class"].astype(str)
    summary_df["fill_rate"] = summary_df["fill_rate"].astype(float)
    summary_df["stockout_weeks"] = summary_df["stockout_weeks"].astype(int)
    summary_df["avg_on_hand"] = summary_df["avg_on_hand"].astype(float)
    summary_df["unmet_units"] = summary_df["unmet_units"].astype(float)

    clean_weekly_df = weekly_df[C15_COLUMNS].copy()

    if return_weekly:
        return summary_df, clean_weekly_df
    return summary_df


def _versus(own: pd.Series, other: pd.Series) -> str:
    """Plain comparison of two summary rows on the three measures."""

    def word(diff: float, more: str, less: str) -> str:
        return more if diff > 0 else less

    fill = (own["fill_rate"] - other["fill_rate"]) * 100
    weeks = int(own["stockout_weeks"] - other["stockout_weeks"])
    stock = own["avg_on_hand"] - other["avg_on_hand"]
    parts = [
        f"fill rate {own['fill_rate']:.2%} against {other['fill_rate']:.2%}"
        + (f" ({abs(fill):.2f} points {word(fill, 'higher', 'lower')})" if fill else " (the same)"),
        f"{own['stockout_weeks']} stockout weeks against {other['stockout_weeks']}"
        + (f" ({abs(weeks)} {word(weeks, 'more', 'fewer')})" if weeks else " (the same)"),
        f"{own['avg_on_hand']:.1f} units on hand against {other['avg_on_hand']:.1f}"
        + (f" ({abs(stock):.1f} {word(stock, 'more', 'less')})" if stock else " (the same)"),
    ]
    return "; ".join(parts)


def generate_backtest_report(
    summary_df: pd.DataFrame,
    model_name: str,
    val_weeks: tuple[str, str],
) -> str:
    """Format markdown content for docs/BACKTEST.md from the summary rows.

    ``model_name`` is the model behind both 'best_model' policies; ``val_weeks``
    are the first and last validation week behind its safety-stock sigma.
    """
    model = f"`{model_name}`" + (" (the served blend)" if model_name == DEFAULT_BEST_MODEL else "")
    lines: list[str] = [
        "# Replenishment-Policy Backtest (FR-R-9)",
        "",
        "> **Target Stakeholder:** Retail Inventory and Replenishment Manager  ",
        "> **SRS Reference:** FR-R-9, Section 1.6, Section 6.2  ",
        "> **Contracts:** C14 (`policy_backtest.csv`), C15 (`policy_backtest_weekly.csv`)  ",
        "> **Period:** 8 full test weeks (`2011-10-10` to `2011-11-28`, 100 products, 800 product-weeks)  ",
        f"> **Model behind `best_model` and `best_model_safety`:** {model}  ",
        "",
        "## 1. Executive Summary",
        "",
        "This backtest simulates a weekly-review order-up-to $(R, S)$ replenishment policy across the 8 test weeks under realistic retail inventory dynamics:",
        "- **Identical Initial Position:** Every policy begins with exactly 3 weeks of the product's average training demand (deterministic, no noise).",
        "- **Identical Demand:** Unmet customer demand is **lost** (not backordered).",
        "- **Deterministic Ordering:** Review occurs weekly on Monday. Orders arrive after $L$ weeks.",
        "- **Policies Evaluated:**",
        "  1. `naive`: Orders up to $(L + 1) \\times \\text{lag}_1$.",
        "  2. `moving_avg_4`: Orders up to $(L + 1) \\times \\text{roll\\_mean}_4$.",
        f"  3. `best_model`: Orders up to $(L + 1) \\times \\text{{forecast}}$, the point forecast of {model} with no buffer.",
        "  4. `best_model_safety`: Orders up to $(L + 1) \\times \\text{forecast} + z \\times \\sigma_{\\text{error}} \\times \\sqrt{L + 1}$ ($z = 1.6449$ for a 95% cycle service level), with the same forecast.",
        f"- **Where $\\sigma_{{\\text{{error}}}}$ comes from:** per product, the standard deviation of the errors (predicted minus actual) of `{model_name}` on the **validation** weeks `{val_weeks[0]}` to `{val_weeks[1]}`, from `models/oof_val_predictions.csv` (FR-M-10: a product with fewer than 6 validation rows uses the pooled value of its volume segment). No policy uses test errors. Model choices were made on these validation folds, so sigma may be a little small.",
        "",
        "> [!IMPORTANT]",
        "> **Simplification Note (SRS 6.4 & FR-R-9):**",
        "> As in the risk rule, the one-step forecast is reused as the demand proxy across all $(L + 1)$ weeks of the lead-time cycle. Multi-step dynamic forecasting is not used during the lead-time window.",
        "",
        "---",
        "",
        "## 2. Policy Comparison Results (Overall `ALL`)",
        "",
        "| Policy | Lead Time ($L$) | Fill Rate | Stockout Weeks | Avg On-Hand Units | Unmet Units |",
        "|---|---|---|---|---|---|",
    ]

    all_rows = summary_df[summary_df["abc_class"] == "ALL"]
    for _, r in all_rows.iterrows():
        lines.append(
            f"| `{r['policy']}` | {r['lead_time_weeks']} | **{r['fill_rate']:.2%}** | {r['stockout_weeks']} | {r['avg_on_hand']:.1f} | {r['unmet_units']:,.1f} |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## 3. Results by ABC Revenue Class",
            "",
            "| Policy | Lead Time ($L$) | ABC Class | Fill Rate | Stockout Weeks | Avg On-Hand Units | Unmet Units |",
            "|---|---|---|---|---|---|---|",
        ]
    )

    abc_rows = summary_df[summary_df["abc_class"] != "ALL"]
    if not abc_rows.empty:
        for _, r in abc_rows.iterrows():
            lines.append(
                f"| `{r['policy']}` | {r['lead_time_weeks']} | `{r['abc_class']}` | {r['fill_rate']:.2%} | {r['stockout_weeks']} | {r['avg_on_hand']:.1f} | {r['unmet_units']:,.1f} |"
            )
    else:
        lines.append("| *No ABC class breakdown provided* | - | - | - | - | - | - |")

    # Analysis narrative: every comparison and number is read from summary_df
    rows = {(r["policy"], int(r["lead_time_weeks"]), r["abc_class"]): r for _, r in summary_df.iterrows()}
    leads = sorted({int(v) for v in all_rows["lead_time_weeks"]})

    lines.extend(["", "---", "", "## 4. Manager's Trade-Off Analysis", "", "### 1. Which Policy Has the Highest Fill Rate?"])
    for lead in leads:
        at_lead = all_rows[all_rows["lead_time_weeks"] == lead]
        top = at_lead.loc[at_lead["fill_rate"].idxmax()]
        lines.append(f"- $L={lead}$: `{top['policy']}`, with {top['fill_rate']:.2%}.")
    lines.append("")
    lines.append("The safety stock is sized for a 95% cycle service level. That is a different measure from the fill rate.")

    lines.extend(["", "### 2. What the Safety Stock Buys and Costs (`best_model_safety` against `best_model`)"])
    for lead in leads:
        safe, plain = rows.get(("best_model_safety", lead, "ALL")), rows.get(("best_model", lead, "ALL"))
        if safe is not None and plain is not None:
            lines.append(f"- $L={lead}$: {_versus(safe, plain)}.")

    lines.extend(["", "### 3. The Forecast Without Safety Stock (`best_model` against the baselines)"])
    for lead in leads:
        own = rows.get(("best_model", lead, "ALL"))
        for baseline in ("naive", "moving_avg_4"):
            other = rows.get((baseline, lead, "ALL"))
            if own is not None and other is not None:
                lines.append(f"- $L={lead}$, against `{baseline}`: {_versus(own, other)}.")

    lines.extend(["", "---", "", "## 5. Stakeholder Recommendation", ""])
    advice: list[str] = []
    safe_a = [(lead, rows.get(("best_model_safety", lead, "A")), rows.get(("best_model", lead, "A"))) for lead in leads]
    for lead, safe, plain in safe_a:
        if safe is not None and plain is not None:
            advice.append(f"**Class A, $L={lead}$:** consider `best_model_safety` first. Against `best_model`: {_versus(safe, plain)}.")
    advice.append("**Class C:** a lower service level for slow-moving items would hold less stock. This backtest did not test other service levels.")
    if len(leads) > 1:
        first, last = rows.get(("best_model_safety", leads[0], "ALL")), rows.get(("best_model_safety", leads[-1], "ALL"))
        if first is not None and last is not None:
            advice.append(f"**Lead time:** for `best_model_safety`, $L={leads[-1]}$ against $L={leads[0]}$ gives {_versus(last, first)}.")
    lines.extend(f"{i}. {text}" for i, text in enumerate(advice, 1))
    lines.append("")

    return "\n".join(lines) + "\n"


def main() -> None:
    """CLI execution for python -m src.backtest."""
    parser = argparse.ArgumentParser(description="Run replenishment policy backtest (FR-R-9).")
    parser.add_argument("--predictions", type=Path, default=DEFAULT_PROCESSED_DIR / "predictions.csv")
    parser.add_argument("--weekly", type=Path, default=DEFAULT_PROCESSED_DIR / "weekly_demand.parquet")
    parser.add_argument("--forecast-meta", type=Path, default=DEFAULT_PROCESSED_DIR / "next_week_forecast.csv")
    parser.add_argument("--intelligence", type=Path, default=DEFAULT_PROCESSED_DIR / "product_intelligence.csv")
    parser.add_argument("--output", type=Path, default=DEFAULT_PROCESSED_DIR / "policy_backtest.csv")
    parser.add_argument("--output-weekly", type=Path, default=DEFAULT_PROCESSED_DIR / "policy_backtest_weekly.csv")
    parser.add_argument("--oof-predictions", type=Path, default=DEFAULT_MODELS_DIR / "oof_val_predictions.csv")
    parser.add_argument("--segments", type=Path, default=DEFAULT_PROCESSED_DIR / "product_segments.csv")
    parser.add_argument("--docs-output", type=Path, default=Path("docs/BACKTEST.md"))
    parser.add_argument("--best-model-name", type=str, default=DEFAULT_BEST_MODEL)

    args = parser.parse_args()

    # Fallback to mock directory if processed files are missing
    weekly_path = args.weekly if args.weekly.exists() else DEFAULT_MOCK_DIR / "weekly_demand.parquet"
    forecast_meta_path = args.forecast_meta if args.forecast_meta.exists() else DEFAULT_MOCK_DIR / "next_week_forecast.csv"
    intelligence_path = args.intelligence if args.intelligence.exists() else DEFAULT_MOCK_DIR / "product_intelligence.csv"

    if not args.predictions.exists():
        raise FileNotFoundError(f"{args.predictions} not found. Run python -m src.results first.")
    print(f"Loading predictions from {args.predictions}...")
    preds_df = pd.read_csv(args.predictions)
    print(f"Loading validation errors from {args.oof_predictions}...")
    oof_df = pd.read_csv(args.oof_predictions, dtype={"product_id": str})
    segments_df = pd.read_csv(args.segments, dtype={"product_id": str})

    print(f"Loading weekly demand from {weekly_path}...")
    weekly_df = pd.read_parquet(weekly_path)

    print(f"Loading forecast metadata from {forecast_meta_path}...")
    meta_df = pd.read_csv(forecast_meta_path)

    intel_df: pd.DataFrame | None = None
    if intelligence_path.exists():
        print(f"Loading product intelligence from {intelligence_path}...")
        intel_df = pd.read_csv(intelligence_path)
    else:
        print("Product intelligence file not found; ABC classes will be derived from weekly demand.")

    print(f"Running replenishment policy backtest with model {args.best_model_name!r} across lead times (1, 2)...")
    summary_df, weekly_trace_df = run_policy_backtest(
        predictions=preds_df,
        weekly=weekly_df,
        forecast_meta=meta_df,
        intelligence=intel_df,
        lead_times=(1, 2),
        best_model_name=args.best_model_name,
        return_weekly=True,
        oof_val=oof_df,
        segments=segments_df,
    )

    args.output.parent.mkdir(parents=True, exist_ok=True)
    summary_df.to_csv(args.output, index=False)
    print(f"Wrote summary backtest results to {args.output} ({len(summary_df)} rows).")

    args.output_weekly.parent.mkdir(parents=True, exist_ok=True)
    weekly_trace_df.to_csv(args.output_weekly, index=False)
    print(f"Wrote weekly replay traces to {args.output_weekly} ({len(weekly_trace_df)} rows).")

    val_weeks = oof_df.loc[oof_df["candidate"] == args.best_model_name, "week_start"]
    report_content = generate_backtest_report(summary_df, args.best_model_name, (val_weeks.min(), val_weeks.max()))
    args.docs_output.parent.mkdir(parents=True, exist_ok=True)
    args.docs_output.write_text(report_content, encoding="utf-8")
    print(f"Wrote backtest report to {args.docs_output}.")

    print("\nSummary Backtest Table (Overall ALL):")
    print(summary_df[summary_df["abc_class"] == "ALL"].to_string(index=False))


if __name__ == "__main__":
    main()
