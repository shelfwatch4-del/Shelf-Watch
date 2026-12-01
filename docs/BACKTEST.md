# Replenishment-Policy Backtest (FR-R-9)

> **Target Stakeholder:** Retail Inventory and Replenishment Manager  
> **SRS Reference:** FR-R-9, Section 1.6, Section 6.2  
> **Contracts:** C14 (`policy_backtest.csv`), C15 (`policy_backtest_weekly.csv`)  
> **Period:** 8 full test weeks (`2011-10-10` to `2011-11-28`, 100 products, 800 product-weeks)  
> **Model behind `best_model` and `best_model_safety`:** `ensemble` (the served blend)  

## 1. Executive Summary

This backtest simulates a weekly-review order-up-to $(R, S)$ replenishment policy across the 8 test weeks under realistic retail inventory dynamics:
- **Identical Initial Position:** Every policy begins with exactly 3 weeks of the product's average training demand (deterministic, no noise).
- **Identical Demand:** Unmet customer demand is **lost** (not backordered).
- **Deterministic Ordering:** Review occurs weekly on Monday. Orders arrive after $L$ weeks.
- **Policies Evaluated:**
  1. `naive`: Orders up to $(L + 1) \times \text{lag}_1$.
  2. `moving_avg_4`: Orders up to $(L + 1) \times \text{roll\_mean}_4$.
  3. `best_model`: Orders up to $(L + 1) \times \text{forecast}$, the point forecast of `ensemble` (the served blend) with no buffer.
  4. `best_model_safety`: Orders up to $(L + 1) \times \text{forecast} + z \times \sigma_{\text{error}} \times \sqrt{L + 1}$ ($z = 1.6449$ for a 95% cycle service level), with the same forecast.
- **Where $\sigma_{\text{error}}$ comes from:** per product, the standard deviation of the errors (predicted minus actual) of `ensemble` on the **validation** weeks `2011-04-18` to `2011-10-03`, from `models/oof_val_predictions.csv` (FR-M-10: a product with fewer than 6 validation rows uses the pooled value of its volume segment). No policy uses test errors. Model choices were made on these validation folds, so sigma may be a little small.

> [!IMPORTANT]
> **Simplification Note (SRS 6.4 & FR-R-9):**
> As in the risk rule, the one-step forecast is reused as the demand proxy across all $(L + 1)$ weeks of the lead-time cycle. Multi-step dynamic forecasting is not used during the lead-time window.

---

## 2. Policy Comparison Results (Overall `ALL`)

| Policy | Lead Time ($L$) | Fill Rate | Stockout Weeks | Avg On-Hand Units | Unmet Units |
|---|---|---|---|---|---|
| `naive` | 1 | **83.75%** | 172 | 342.8 | 38,372.9 |
| `moving_avg_4` | 1 | **78.92%** | 239 | 227.1 | 49,776.2 |
| `best_model` | 1 | **79.92%** | 215 | 218.9 | 47,405.8 |
| `best_model_safety` | 1 | **94.65%** | 46 | 459.0 | 12,639.8 |
| `naive` | 2 | **82.30%** | 175 | 432.2 | 41,786.9 |
| `moving_avg_4` | 2 | **78.99%** | 214 | 258.6 | 49,602.9 |
| `best_model` | 2 | **80.52%** | 198 | 242.7 | 45,999.3 |
| `best_model_safety` | 2 | **93.52%** | 56 | 514.6 | 15,299.9 |

---

## 3. Results by ABC Revenue Class

| Policy | Lead Time ($L$) | ABC Class | Fill Rate | Stockout Weeks | Avg On-Hand Units | Unmet Units |
|---|---|---|---|---|---|---|
| `naive` | 1 | `A` | 83.96% | 87 | 353.0 | 21,319.8 |
| `naive` | 1 | `B` | 83.85% | 52 | 306.0 | 9,918.8 |
| `naive` | 1 | `C` | 82.92% | 33 | 363.2 | 7,134.3 |
| `moving_avg_4` | 1 | `A` | 79.32% | 116 | 234.9 | 27,497.2 |
| `moving_avg_4` | 1 | `B` | 78.88% | 75 | 216.8 | 12,971.2 |
| `moving_avg_4` | 1 | `C` | 77.72% | 48 | 222.7 | 9,307.9 |
| `best_model` | 1 | `A` | 80.03% | 106 | 224.3 | 26,542.8 |
| `best_model` | 1 | `B` | 80.46% | 67 | 212.5 | 11,995.9 |
| `best_model` | 1 | `C` | 78.77% | 42 | 215.2 | 8,867.1 |
| `best_model_safety` | 1 | `A` | 94.10% | 23 | 474.2 | 7,840.8 |
| `best_model_safety` | 1 | `B` | 95.77% | 16 | 422.7 | 2,594.5 |
| `best_model_safety` | 1 | `C` | 94.72% | 7 | 468.8 | 2,204.5 |
| `naive` | 2 | `A` | 82.68% | 86 | 467.2 | 23,030.3 |
| `naive` | 2 | `B` | 82.18% | 51 | 370.3 | 10,942.5 |
| `naive` | 2 | `C` | 81.29% | 38 | 430.4 | 7,814.1 |
| `moving_avg_4` | 2 | `A` | 79.00% | 101 | 282.1 | 27,915.0 |
| `moving_avg_4` | 2 | `B` | 79.00% | 68 | 231.7 | 12,896.5 |
| `moving_avg_4` | 2 | `C` | 78.95% | 45 | 241.1 | 8,791.5 |
| `best_model` | 2 | `A` | 80.53% | 91 | 254.5 | 25,882.6 |
| `best_model` | 2 | `B` | 80.73% | 62 | 235.1 | 11,832.0 |
| `best_model` | 2 | `C` | 80.17% | 45 | 227.1 | 8,284.7 |
| `best_model_safety` | 2 | `A` | 92.50% | 33 | 535.2 | 9,975.1 |
| `best_model_safety` | 2 | `B` | 95.33% | 15 | 470.8 | 2,867.9 |
| `best_model_safety` | 2 | `C` | 94.12% | 8 | 521.8 | 2,456.9 |

---

## 4. Manager's Trade-Off Analysis

### 1. Which Policy Has the Highest Fill Rate?
- $L=1$: `best_model_safety`, with 94.65%.
- $L=2$: `best_model_safety`, with 93.52%.

The safety stock is sized for a 95% cycle service level. That is a different measure from the fill rate.

### 2. What the Safety Stock Buys and Costs (`best_model_safety` against `best_model`)
- $L=1$: fill rate 94.65% against 79.92% (14.73 points higher); 46 stockout weeks against 215 (169 fewer); 459.0 units on hand against 218.9 (240.1 more).
- $L=2$: fill rate 93.52% against 80.52% (13.00 points higher); 56 stockout weeks against 198 (142 fewer); 514.6 units on hand against 242.7 (271.9 more).

### 3. The Forecast Without Safety Stock (`best_model` against the baselines)
- $L=1$, against `naive`: fill rate 79.92% against 83.75% (3.83 points lower); 215 stockout weeks against 172 (43 more); 218.9 units on hand against 342.8 (123.8 less).
- $L=1$, against `moving_avg_4`: fill rate 79.92% against 78.92% (1.00 points higher); 215 stockout weeks against 239 (24 fewer); 218.9 units on hand against 227.1 (8.2 less).
- $L=2$, against `naive`: fill rate 80.52% against 82.30% (1.78 points lower); 198 stockout weeks against 175 (23 more); 242.7 units on hand against 432.2 (189.5 less).
- $L=2$, against `moving_avg_4`: fill rate 80.52% against 78.99% (1.53 points higher); 198 stockout weeks against 214 (16 fewer); 242.7 units on hand against 258.6 (16.0 less).

---

## 5. Stakeholder Recommendation

1. **Class A, $L=1$:** consider `best_model_safety` first. Against `best_model`: fill rate 94.10% against 80.03% (14.07 points higher); 23 stockout weeks against 106 (83 fewer); 474.2 units on hand against 224.3 (249.9 more).
2. **Class A, $L=2$:** consider `best_model_safety` first. Against `best_model`: fill rate 92.50% against 80.53% (11.97 points higher); 33 stockout weeks against 91 (58 fewer); 535.2 units on hand against 254.5 (280.7 more).
3. **Class C:** a lower service level for slow-moving items would hold less stock. This backtest did not test other service levels.
4. **Lead time:** for `best_model_safety`, $L=2$ against $L=1$ gives fill rate 93.52% against 94.65% (1.13 points lower); 56 stockout weeks against 46 (10 more); 514.6 units on hand against 459.0 (55.6 more).

