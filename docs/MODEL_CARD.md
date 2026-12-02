# Model card: the Shelfwatch weekly demand model

This card says what the served model is, how good it is and where it is weak.
Its numbers are checked against the project files by `tests/test_model_card.py`.

Words used here:

- **WAPE**: total absolute error divided by total actual units. Lower is better.
- **Bias**: average of forecast minus actual, in units. Positive means the forecast is too high.
- **Validation**: scores on later weeks inside the training period. Used to make choices.
- **Test**: scores on the held-out weeks at the end. Used only to report.

## 1. Purpose and intended use

The model forecasts how many units of a product will sell in the next week.
The user is a retail inventory and replenishment manager.
The forecast feeds the risk indicator, the weekly plan and the dashboard.

Do **not** use it for:

- Forecasts further ahead than one week (SRS 1.2).
- Other shops, or products outside the chosen list. It has not been measured there.
- Placing orders with real suppliers automatically (SRS 1.2).
- Real stock decisions from simulated stock. Simulated stock is only illustrative (SRS 6.4).
- Any judgement about a customer. The model forecasts products.

## 2. Data

- Main source: UCI Online Retail (id 352), a UK-based online gift retailer.
- Transactions run from 1 December 2010 to 9 December 2011.
- Extra source: UCI Online Retail II (id 502). Its 2009-2010 sheet gives last-year sales.
- One row is one product in one week. Weeks start on Monday. Only full weeks are kept.
- The weekly table has 5,067 rows for 100 products.
- Rows run from week 2010-12-06 to week 2011-11-28, which is 51 weeks with rows.
- The shop was closed in week 2010-12-27. That week has no row. It is not counted as zero sales.
- The 100 products are the top sellers by units in the training period, with sales in at least 30 training weeks.
- Last-year rows exist for 94 of the 100 products.
- For late weeks the features also use the weeks 2010-12-06, 2010-12-13 and 2010-12-20 of the main data (CR-003).
- 94 products get these weeks. 1 product had no sales row in 1 of them and gets zero, as in the last-year file.
- Data version: `config.json` records 3.2. The model files do not define it further.
- Last training week (`train_end`): 2011-10-03.
- First test week (`test_start`): 2011-10-10.
- The model was fitted on 3,467 training rows and tested on 800 test rows.

The cleaning steps, with rows left after each (`data/processed/cleaning_log.csv`):

| Step | Rows left |
|---|---|
| raw rows | 541,909 |
| drop cancellations | 532,621 |
| drop Quantity <= 0 | 531,285 |
| drop UnitPrice <= 0 | 530,104 |
| drop non-product StockCodes | 527,734 |
| drop partial weeks | 500,386 |
| cap Quantity (train) | 500,386 |
| keep top-100 products | 76,648 |

Excluded: cancelled invoices, rows with no positive quantity or price, non-product codes
such as postage, part weeks and the closed week. Weather and national retail-index series
are not used (SRS 4.6). Rows with no customer id are kept (FR-D-3).

## 3. The target and the features

The target is `units`: the units sold for one product in one week.

The served model uses 16 features: 13 in the `base` group and 3 in the last-year group `g3`.
Each one uses only information from before the forecast week.
The product's last-year average in `yoy_seasonal_index` comes from the last-year file alone, as in training.
"Previous week" means the previous open week.

| Order | Feature | Group | Plain meaning |
|---|---|---|---|
| 1 | `lag_1` | base | Units one week back |
| 2 | `lag_2` | base | Units two weeks back |
| 3 | `lag_3` | base | Units three weeks back |
| 4 | `lag_4` | base | Units four weeks back |
| 5 | `roll_mean_4` | base | Average units over the last four weeks |
| 6 | `roll_std_4` | base | Spread of units over the last four weeks |
| 7 | `roll_mean_8` | base | Average units over the last eight weeks |
| 8 | `roll_std_8` | base | Spread of units over the last eight weeks |
| 9 | `prev_avg_price` | base | Average price in the previous week |
| 10 | `prev_orders` | base | Number of orders in the previous week |
| 11 | `prev_customers` | base | Number of known customers in the previous week |
| 12 | `prod_past_mean` | base | Average units of this product over all earlier weeks |
| 13 | `prod_past_std` | base | Spread of units of this product over all earlier weeks |
| 14 | `yoy_mean_5w` | g3 | Average units in a five-week window one year earlier |
| 15 | `yoy_seasonal_index` | g3 | That window average divided by the product's last-year average |
| 16 | `yoy_available` | g3 | Whether the window had enough weeks to be used |

How the groups were chosen (`models/chosen_groups.json`): lowest mean validation WAPE among
sets that improved at least 4 of 5 folds over `base`. The winner dropped week-of-year and month.
Its WAPE was 0.5301, against 0.5357 for the first base set. This comparison used a random forest.
That file names `ensemble` as the served model.

## 4. The model

- Served forecast = 0.8 x ridge regression + 0.2 x four-week moving average.
- Ridge is linear regression that keeps its weights small. Its strength `alpha` is 157.4189.
- Missing feature values are filled with the training median. Features are then scaled.
- The moving-average part is the feature `roll_mean_4`.
- Negative forecasts are set to zero.
- The served forecast is always this blend. The range step does not move it (section 6).

Why a blend:

- The blend had the lowest pooled validation WAPE: 0.5238. Ridge alone had 0.5251.
- The rule is to select on validation WAPE only (FR-M-7). A blend is a listed candidate (FR-M-12).
- The test weeks were not used to select it.

Be careful: the weight and `alpha` were chosen on the same validation folds that score them.
So the validation score is probably a little optimistic.
The weight search in `src/diagnostics.py` tries weights from 0.0 to 1.0 in 11 steps.
Its scores for each weight are not saved in `models/` or `data/processed/`.

## 5. Performance

### Test and validation, all candidates

From `data/processed/metrics.csv`. "Blend" is the served model (`ensemble` in the files).

| Candidate | Validation WAPE | Test WAPE | Test MAE | Test bias |
|---|---|---|---|---|
| Blend (`ensemble`) | 0.5238 | 0.4781 | 141.11 | 3.83 |
| Moving average (`moving_avg_4`) | 0.5446 | 0.4801 | 141.72 | -5.94 |
| Ridge (`ridge_raw`) | 0.5251 | 0.4872 | 143.80 | 6.27 |
| Random forest, scale-aware (`random_forest_scale_aware`) | 0.5305 | 0.4882 | 144.09 | 4.59 |
| LightGBM (`lightgbm_raw`) | 0.5285 | 0.4904 | 144.73 | 1.19 |
| Random forest (`random_forest_raw`) | 0.5253 | 0.4907 | 144.83 | -2.41 |
| LightGBM, scale-aware (`lightgbm_scale_aware`) | 0.5541 | 0.5009 | 147.84 | 3.91 |
| Naive, last week (`naive`) | 0.6504 | 0.5789 | 170.85 | 0.34 |
| Ridge, scale-aware (`ridge_scale_aware`) | 0.7825 | 0.8271 | 244.12 | 19.73 |

**Say this honestly:** on the test weeks the blend and the simple moving average are nearly tied.
The test WAPE is 0.4781 against 0.4801, a gap of 0.20 percentage points.
No significance test is recorded. We cannot claim the blend is truly better on test.
The gap is larger on validation: 0.5238 against 0.5446.
Completing the last-year window (CR-003) changed the test scores of the last two weeks only slightly.
That change is not an accuracy gain we can claim.

### Validation folds

There are 5 folds. Each fold trains on earlier weeks and scores the next 5 weeks.
Together they hold 2,500 predictions, from week 2011-04-18 to week 2011-10-03.

| Candidate | Fold 1 | Fold 2 | Fold 3 | Fold 4 | Fold 5 | Mean of folds | Pooled |
|---|---|---|---|---|---|---|---|
| Blend | 0.5641 | 0.5289 | 0.5257 | 0.5427 | 0.4677 | 0.5259 | 0.5238 |
| Ridge | 0.5669 | 0.5292 | 0.5275 | 0.5420 | 0.4700 | 0.5271 | 0.5251 |
| Random forest | 0.5723 | 0.5242 | 0.5287 | 0.5402 | 0.4708 | 0.5273 | 0.5253 |
| LightGBM | 0.5724 | 0.5202 | 0.5285 | 0.5520 | 0.4777 | 0.5302 | 0.5285 |
| Moving average | not recorded | not recorded | not recorded | not recorded | not recorded | 0.5466 | 0.5446 |

The blend is not the best in every fold.

Why "mean of folds" and "pooled" differ:

- The mean of folds gives each fold the same weight.
- The pooled value adds all errors and divides by all units. A fold with more units weighs more.
- Fold 5 has the most units (151,757) and the blend's lowest WAPE (0.4677). This pulls the pooled value down.
- In `models/tuned_params.json` the field `mean_val_wape` of `ensemble` holds 0.5238, which is the pooled value. The mean of folds, 0.5259, is rebuilt from `models/oof_val_predictions.csv`.

Tuning ran 180 trials in total (`models/tuning_trials.csv`).

### Stock policy backtest of the served blend

`data/processed/policy_backtest.csv`, lead time of one week, all products:

| Policy | Fill rate | Stockout weeks | Average units on hand |
|---|---|---|---|
| `naive` | 83.75% | 172 | 342.77 |
| `moving_avg_4` | 78.92% | 239 | 227.13 |
| `best_model` | 79.92% | 215 | 218.93 |
| `best_model_safety` | 94.65% | 46 | 458.99 |

- `best_model` and `best_model_safety` use the served blend (`ensemble`). The file has no model column; `docs/BACKTEST.md` names the model (CR-019).
- The safety stock is sized from each product's validation errors of the blend. No policy uses test errors.
- The blend was chosen on those validation folds, so the safety stock may be a little small.
- Without safety stock, `best_model` filled less demand than `naive` (79.92% against 83.75%) and held less stock (218.93 against 342.77 units).
- Ridge alone was replayed the same way, as a check. Without safety stock the blend had 215 and 198 stockout weeks against 211 and 191 for ridge, at lead times of one and two weeks. So the blend is slightly worse there.
- With safety stock the blend had 46 and 56 stockout weeks against 49 and 56 for ridge.
- No significance test is recorded for any of these gaps.

## 6. Uncertainty: the p10 to p90 range

- p10 and p90 are the low and high ends of the forecast range.
- They come from two LightGBM quantile models (FR-M-13).
- Aim: the actual value falls inside the range 80% of the time.
- The raw range was too narrow, so both ends are widened by the same 32.19 units for every product.

| Set | Raw coverage | Calibrated coverage |
|---|---|---|
| Validation | 65.44% | 80.00% |
| Test | 69.25% | 82.13% |

Read these with care:

- The widening amount was fitted on the validation data. So 80.00% on validation is met by construction.
- The test figure is the more independent check.
- `src/quantiles.py` measures coverage with a moving average as the middle value, not the served blend.
- The saved offset is rounded. The validation figures used the unrounded value and the test figures the saved one.
- For next-week and custom forecasts the forecast is always the blend (CR-018).
- p10 is the lower of the calibrated p10 and the blend. p90 is the higher of the calibrated p90 and the blend. Both stop at zero.
- For product 22197, p90 equals the forecast: 1,574.72 units. Its blend is above the calibrated range, so that p90 is not a modelled upper end.

## 7. What drives the forecast

### Method (after CR-017)

- It explains the saved model and the blend, with the weights from `config.json`.
- For each feature: 0.8 x ridge weight x scaled value.
- `roll_mean_4` also gets 0.2 x (its value minus its training average). This is called **centring**.
- Without centring, the normal level of demand would count as importance of `roll_mean_4`.
- The size of each push is averaged over the test rows. A feature's share is its part of the total.

### Shares (`models/feature_importance.csv`)

| Feature | Share | Average push in units |
|---|---|---|
| `roll_mean_4` | 20.53% | 32.57 |
| `yoy_mean_5w` | 14.65% | 23.24 |
| `roll_mean_8` | 13.86% | 21.99 |
| `prod_past_std` | 9.11% | 14.45 |
| `prev_customers` | 8.39% | 13.31 |
| `prod_past_mean` | 7.96% | 12.63 |
| `prev_orders` | 6.14% | 9.74 |
| `prev_avg_price` | 5.28% | 8.38 |
| `lag_2` | 3.82% | 6.06 |
| `lag_1` | 2.89% | 4.58 |
| `yoy_available` | 2.43% | 3.86 |
| `roll_std_8` | 2.34% | 3.71 |
| `yoy_seasonal_index` | 1.51% | 2.40 |
| `roll_std_4` | 0.71% | 1.12 |
| `lag_3` | 0.27% | 0.42 |
| `lag_4` | 0.14% | 0.22 |

By group: `base` 81.4%, `g3` 18.6%.

### Caution

- Many features measure similar things, such as the averages and the lags. Correlated features share credit.
- So a small share does not prove a feature is useless.
- A share shows what the model leans on. It does not show cause.

### Different from the per-forecast waterfall

- This table is about all test rows together, and uses sizes without signs.
- The waterfall (`GET /api/explain`) is about one product in one week, and each push can be up or down.
- The waterfall uses the raw moving-average term, without centring. So its parts differ from this table.

## 8. Limitations and known gaps

### Gaps in the model and its files

**The last-year signal of the live week is new and unproven.**
For week 2011-12-05, `yoy_available` is 1 for 94 of the 100 products. The others have no last-year history.
The data holds no complete actual sales for that week, so its forecast cannot be scored.
Products 22961 and 79321 have an index of 7.92 and 3.64, above the training maximum of 3.29. No cap is applied, as in training.
What we would do next: score the signal on a second holiday season, and decide on a cap using validation data.

**Blend weights are typed into the code.**
They appear in `src/train.py` (lines 423, 424 and 587) and `src/results.py` (lines 182 and 278).
`src/train.py` also types the blend's validation score into `config.json`, and `src/explain.py` types a fallback `alpha`.
What we would do next: read every one of these values from one file.

**Tuning trials have no fold scores (CR-016).**
Only the best trial of each tuned candidate has them, so FR-M-16 is not met.
What we would do next: make tuning save fold scores for every trial, or agree to change the requirement.

**The validation score is probably optimistic.**
The weight and `alpha` were chosen on the folds that score them.
What we would do next: choose them on inner folds and score on folds that played no part.

**The range is checked around a different middle value.**
Coverage uses a moving average in the middle, and one widening amount serves all products.
What we would do next: measure coverage around the served blend, overall and by sales volume.

**A stretched range is not a measured range.**
When the blend is outside the calibrated range, an end of the served range is the blend itself (CR-018).
What we would do next: fit the range around the served blend, then measure the coverage of exactly what is served.

**The database is behind the files.**
It has not been reloaded since CR-003, CR-018 and CR-019. The analysis screens read its tables and show older numbers.
Forecast, risk and plan screens read the new files once the API restarts.
The explain panel stretches the old stored range around the new forecast, so its range can differ from the Predict page until the reload.
What we would do next: reload the database.

**The backtest is a short replay.**
It covers eight test weeks of one holiday season, and tries one service level.
The result files do not name their model.
What we would do next: replay a second season, try other service levels and add a model column to the file.

**Some older text is out of date.**
`config.json` holds a ridge validation WAPE of 0.52797, while tuning records a mean of folds of 0.5271.
What we would do next: correct this value from the current files.

**Only one year of main data.**
One year cannot separate season from trend.
What we would do next: add more years and test on a second holiday season.

**Stock is simulated, and the one-week forecast is reused for every week of the lead time (SRS 6.4).**
What we would do next: use real stock records and forecast each week of the lead time.

### Change requests still marked Proposed

The "open point" follows `CHANGE_REQUESTS.md` (latest status notes). None of these has been agreed by the team yet.

| Request | Open point | What we would do next |
|---|---|---|
| CR-003 | Code and data are done. A database reload and team agreement are open | Reload and agree the change |
| CR-005 | The dashboard follows it. The SRS still holds the first design tokens, and the team has not agreed it | Update that SRS text and agree the change |
| CR-006 | The dashboard part is done (Task F16). Team agreement is open | Agree the change |
| CR-007 | `POST /api/predict` lacks `forecast_lead_time` | Add the field to the contract and the API |
| CR-008 | `/api/simulate` takes no `baseline` object | Add it and update the documents |
| CR-009 | The SRS page table misses an endpoint | Add it to the table |
| CR-010 | Design rules are in the dashboard and await team confirmation | Confirm them as a team |
| CR-011 | Documents still allow Python 3.10 | Change them to Python 3.11 only |
| CR-012 | The API and dashboard handle the error. Contracts and SRS do not list the 503 error | Add it to both |
| CR-013 | Done in the dashboard. The accessibility and motion changes are not ratified | Agree them as a team |
| CR-014 | The SRS text on the API key is corrected (only writes carry the key). Team agreement is open | Agree the wording |
| CR-015 | Team agreement and plan line editing are open | Agree the change and plan line editing |
| CR-016 | Fold scores per trial are missing | Save them, or amend the requirement |
| CR-017 | The dashboard part is done (Task F17). A database reload and team agreement are open | Reload the table and agree the change |
| CR-018 | Code and data are done. A database reload and team agreement are open | Reload and agree the change |
| CR-019 | Code and data are done. A database reload and team agreement are open | Reload and agree the change |
| CR-020 | Code is done: model-info says "not available" instead of made-up values. Team agreement is open | Agree the change |
| CR-021 | Code is done, including the start script and `.env` hazard. Team agreement is open | Agree the change |
| CR-022 | Code is done: `config.js` picks mock or live from how the page is opened. Team agreement is open | Agree the change |

## 9. Privacy

- The API must not expose `CustomerID` or any personal data (FR-A-7).
- The database must not store `CustomerID`, only a `has_customer` yes or no flag (FR-DB-9).
- Invoice lines shown by the API have invoice number, date, quantity, price, country and a cancelled flag. They have no customer field.
- The model uses a count of customers (`prev_customers`), never who they are.
- Product pages show shares, such as the share of units from the top customers, without identifiers.
- The raw data files do hold customer ids. They are not committed to Git.
- Tests that guard this: `test_a3_no_customer_id_anywhere`, `test_transactions_cap_and_no_customer_fields` and `test_transactions_table_has_no_customer_column`.

## 10. Reproducibility

Random seed: 42. Versions recorded in `models/config.json`:

| Library | Version |
|---|---|
| python | 3.11.9 |
| numpy | 2.1.3 |
| pandas | 2.2.3 |
| scikit-learn | 1.6.1 |
| lightgbm | 4.6.0 |
| joblib | 1.4.2 |
| scipy | 1.15.2 |

Install with `requirements.txt`. Run from the project root, in this order.
**These commands overwrite the committed data and model files.** Work on a copy or restore with Git.

```bash
python -m src.data_prep --raw "data/raw/Online Retail.xlsx"
python notebooks/01_eda.py
python -m src.enrichment --all
python -m src.intelligence
python -m src.ablation
python -m src.tune
python -m src.train
python -m src.quantiles
python -m src.results --write-oof
python -m src.explain
python -m src.error_analysis
python -m src.backtest
```

- The full chain was not run when this card was written, so an exact rebuild is not confirmed.
- The last command also rewrites `docs/BACKTEST.md`. Its default model is the served blend.
- `src.tune` saves `models/oof_val_predictions.csv` without the blend rows. `--write-oof` adds them.
- Without that flag, `src.results` writes nothing under `models/`.

Tests that guard the files:

| Test | What it guards |
|---|---|
| `served_files_guard` in `tests/conftest.py` | A test run must not change `models/` or `data/processed/` |
| `test_importance_is_reproducible_and_matches_the_stored_files` | Feature importance matches the saved files |
| `test_saved_model_fresh_process_exact_reproduction` | A saved model gives the same forecast in a new process |
| `test_saved_models_reload_and_reproduce_predictions` | Saving and reloading quantile models keeps their output (uses small made-up data, not the saved files) |
| `test_no_leakage_from_future` | Features do not use future weeks |
| `test_stored_backtest_is_the_blend_run` | The saved backtest files are what the code gives for the served blend |
| `tests/test_result_files.py` and `tests/test_contracts.py` | Result files keep their agreed shape |
| `tests/test_model_card.py` | The numbers in this card match the files |

## 11. Three honest points to say in the viva

- **The live week's last-year signal is unproven.** The test scores had it for most rows, and the live forecast week now has it too, built as in training. We cannot show that it makes that forecast better.
- **We are nearly tied with a simple average.** Test WAPE is 0.4781 for the blend and 0.4801 for the moving average.
- **Our range needed widening.** Raw validation coverage was 65.44% against a target of 80%. After widening, test coverage was 82.13%, measured around a moving average and not the blend.
