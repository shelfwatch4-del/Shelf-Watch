# Change Requests

## Status of the dashboard change requests (Task R11, 2026-11-27)

"Proposed" means the team has not ratified the document or API change. "In the dashboard" says what the code does today.

| CR | Subject | Status | In the dashboard | Still open |
|---|---|---|---|---|
| CR-003 | Early December 2010 completes the last-year window | Proposed (code and data done) | No page change. Forecast, risk and plan read the new files after an API restart; analysis needs the reload | Reload; team to agree |
| CR-005 | Stockroom v2 design system and size guideline (600,000 raw / 175,000 gzip) | Proposed | Done: all five pages and the kit | SRS Section 8.4 still holds the first design system's tokens |
| CR-006 | `data_to` and `forecast_week` in `GET /api/model-info` | Proposed (API and dashboard done) | Done (Task F16; mock values refreshed in Task M17) | Team to agree |
| CR-007 | `forecast_lead_time` in `POST /api/predict` | Proposed | The Predict gauge leaves out the "needed before delivery" mark | Contract and API |
| CR-008 | What-if compares with the default settings | Proposed (team decided the dashboard change) | Done | `baseline` object in `/api/simulate`; SRS and contract text |
| CR-009 | Product intelligence also reads `GET /api/forecast/{id}` | Proposed (team decided the dashboard change) | Done | SRS page table |
| CR-010 | Design rules clarified in the final audit | Proposed | Done | Team to confirm |
| CR-013 | Accessibility and motion (Task F8, rounds 1 and 2) | Proposed | Done | Nothing on size: see the CR-005 guideline |
| CR-014 | Only write requests carry the API key (SRS wording) | Proposed (SRS text done, Task M18) | No page change | Team to agree |
| CR-015 | Approving a plan creates Approved orders; `plan_id` on orders | Proposed (API and dashboard done) | Done: API and dashboard | Team to agree; line editing (agreed gap) |
| CR-016 | Fold scores of individual tuning trials are not saved | Proposed (known gap) | Not shown | FR-M-16 is not met for fold scores |
| CR-017 | Feature importance describes the served model | Proposed (data, contracts and dashboard done) | Done (Task F17; design kit shares refreshed in Task M17) | Reload of table `feature_importance`; team to agree |
| CR-018 | The forecast is the blend; the range stretches to include it | Proposed (code and data done) | No page change. Forecast, risk and plan read the new files after an API restart; analysis needs the reload | Reload; team to agree |
| CR-019 | The backtest runs on the served blend, not a random model | Proposed (code and data done) | One hint line on the Analysis board. The board reads the tables, so it needs the reload | Reload; team to agree |
| CR-021 | `/api/health` reports the database driver and is `degraded` on SQLite without forecast data | Proposed (code done) | No page change. The footer lamp already treats any status other than `ok` as a problem, but then reads "database not connected" | Team to agree; lamp wording for the SQLite case |
| CR-022 | `dashboard/config.js` picks mock or live from how the page is opened | Proposed (code done, Task M19) | `config.js` only; the pages' own mock and live code is unchanged | Team to agree; SRS FR-U-10 and the example in section 7 reworded |

### Update, Task M18 (2026-12-02)

Nothing below was ratified; every "Proposed" stays "Proposed" until the team agrees. State in code today:

- **Done in code (agreement open):** CR-003, CR-005, CR-006, CR-010, CR-011 (setup and README), CR-012 (API and dashboard), CR-013, CR-014 (SRS text), CR-015, CR-017, CR-018, CR-019, CR-020, CR-021 (including follow-up 2, the bat and `.env` hazard).
- **Needs the MySQL reload (`load_mysql.py`) and an API restart:** CR-003, CR-017, CR-018, CR-019.
- **Partly done (the dashboard part only):** CR-008, CR-009.
- **Not done, waiting for the team:** CR-007, CR-016, and the contract and SRS text of CR-008, CR-009, CR-012.
- **Team message:** `docs/TEAM_MESSAGE.md` lists what needs agreement.

## CR-001: SRS Section 5.1 Expected Test Row Count (`800` vs `786`) and Training Target Weeks (`44` vs `35`)

- **Date:** 2026-11-12
- **Status:** Accepted by team: extend zero-fill
- **Affected Spec:** `docs/SRS.md` Section 5.1 (line 277) and `.agents/rules/01-frozen-decisions.md` (line 12)
- **Contracts Affected:** `CONTRACTS.md` C1 (see CR-002)

### Discrepancy Observed
1. **Test rows (`800` expected vs `786` prior to CR-002):**
   Two Top-100 products selected on the training period stopped selling before `2011-11-28`:
   - `21829`: last sale `2011-10-17` (only 2 test weeks under the old fill rule).
   - `22740`: last sale `2011-09-26` (0 test weeks under the old fill rule).
2. **Training target weeks (`44` raw vs `35` target weeks):**
   The raw training period (`2010-12-06` to `2011-10-03`) spans 44 full weeks; after excluding closed week `2010-12-27` (1 week) and dropping the first 8 non-closed history weeks per product (`_LONGEST_WINDOW = 8`), `build_features` yields **35** distinct training target weeks (`2011-02-07` to `2011-10-03`, `3,467` training rows).

---

## CR-002: Extend Zero-Filling Through Last Full Week (`2011-11-28`) and Exclude Closure Week (`2010-12-27`)

- **Date:** 2026-11-12
- **Status:** Accepted by team: extend zero-fill
- **Affected Files:** `src/data_prep.py`, `CONTRACTS.md` (C1), `PROJECT_CONTEXT.md` (Section 5), `docs/HANDOFF_M1.md`, `docs/DATA_NOTES.md`, `tests/test_data_prep.py`, `tests/test_contracts.py`

### Decision
- Extend zero-filling in `_fill_product_weeks` / `build_weekly_demand` so every product is filled from its first active week **through the last full week (`2011-11-28`)**, not just to its last sale.
- Exclude shop-closed week `2010-12-27` from `weekly_demand.parquet` (missing, not zero demand).
- Do not fill rows before a product's first active week.
- Update `validate_c1` to require every product's range to end at the last full week (`2011-11-28`), with no gaps except closed weeks.
- Resulting counts: `weekly_demand.parquet` = **`5,067` rows** (`5,147 - 95` excluded closure rows `+ 15` tail zero-fill rows for `21829` and `22740`); `build_features` = **`3,467` train rows** (`35` target weeks) and **`800` test rows** (`100` products × `8` weeks).

---

## CR-003: G3 Prior-Year Window Truncation for Target Week `2011-12-05` and Boundary Test Weeks

- **Date:** 2026-11-21
- **Status:** Proposed (code and data done, Task M15; MySQL reload and team agreement open). Raised in the Task M8b audit.
- **Affected Files:** `src/features.py`, `CONTRACTS.md` (C10: `prior_year_weekly.parquet`), `data/processed/next_week_forecast.csv`
- **Contracts Affected:** `CONTRACTS.md` C10

### Discrepancy Observed
1. **Prior-Year Coverage Limit:**
   Under Contract C10, `prior_year_weekly.parquet` only contains weeks strictly before `2010-12-06` (derived from Online Retail II `Year 2009-2010`). Its latest record is Monday `2010-11-29`.
2. **Window Calculation for Forecast Week (`2011-12-05`):**
   Group G3 computes features across the 5-week window $t-54$ to $t-50$ weeks relative to target week $t$.
   For target week `2011-12-05`:
   - $t-54$: `2010-11-22` (present in C10)
   - $t-53$: `2010-11-29` (present in C10)
   - $t-52$: `2010-12-06` (**missing from C10**; in primary dataset C1)
   - $t-51$: `2010-12-13` (**missing from C10**; in primary dataset C1)
   - $t-50$: `2010-12-20` (**missing from C10**; in primary dataset C1)
3. **Impact of 3-Value Minimum Rule:**
   `src/features.py` requires at least 3 valid prior-year observations (`len(valid) >= 3`) to compute `yoy_mean_5w` and `yoy_seasonal_index`. Because only 2 weeks (`2010-11-22` and `2010-11-29`) are present in C10, `yoy_mean_5w` evaluates to `NaN` and `yoy_available` evaluates to `0.0` for **100% of products** on the exact forecast week `2011-12-05`.
4. **Boundary Test Weeks:**
   - Test week `2011-11-21` has 4 weeks in C10.
   - Test week `2011-11-28` has exactly 3 weeks in C10 (`2010-11-15`, `2010-11-22`, `2010-11-29`), so any missing prior-year sales will cause it to drop below the 3-value threshold.

### Proposed Resolution
Rather than silently modifying C10, we propose:
- In `build_features` / `build_future_features`, when evaluating weeks where $t-54 \dots t-50$ overlaps with `2010-12-06` or later, stitch the observations from the primary cleaned dataset `data/processed/weekly_demand.parquet` (C1) for weeks `2010-12-06` through `2010-12-20` into the prior-year lookup.
- Because these historical weeks are strictly in the training period (past data before target $t$), stitching them from C1 introduces zero data leakage while restoring full 5-week window coverage for forecast week `2011-12-05`.

### Decision (2026-12-01, Task M15)
- **Added weeks:** `2010-12-06`, `2010-12-13`, `2010-12-20` from C1, for every product with at least one row in C10; 0 where C1 has no row (the C10 zero-fill; one product-week, `75049L` on `2010-12-06`). The 6 products with no C10 rows get nothing.
- **Product mean:** `yoy_seasonal_index` keeps the product mean over the original C10 rows only, which is how the saved model was trained. Putting the added weeks inside the mean would have changed training rows.
- **No refit:** no training row changes; the saved model files are unchanged. C10 on disk is unchanged; the weeks are added when features are built (`src/features.py::prior_year_topup`).
- **Cap:** `22961` (index 7.92) and `79321` (index 3.64) are above the training maximum 3.29. No cap, as in training.

### Effects
- Forecast week: `yoy_available` 0 of 100 -> 94 of 100; total forecast units 28,421.51 -> 30,932.19 (this total includes the CR-018 change, +131.30).
- Test weeks `2011-11-21` and `2011-11-28` only: `yoy_available` 731 -> 735 of 800; blend test WAPE 0.4791 -> 0.4781, bias 4.77 -> 3.83. **No accuracy gain is claimed**: the movement is tiny and the forecast week cannot be scored.
- The 5 comparison candidates without a saved model were refitted in memory (unchanged training rows, nothing saved) to rescore those two weeks.
- Test range coverage 82.00% -> 82.13% (raw 69.63% -> 69.25%), computed with the saved offset 32.19. The old test values had used the unrounded offset; recomputed with 32.19 the old calibrated pinball losses differ by 0.0001.

### Follow-ups
1. Reload the database: `python scripts/load_mysql.py`.
2. Refresh the dashboard mock data other than `mock/analysis/features.json`.
3. Rerun the stock policy backtest; its files predate the new test predictions. Done in Task M16 (CR-019).

- Later note (Task M17, 2026-12-02): follow-up 2 is done: `mock/analysis/features.json` in Task M15, the backtest mocks in Task M16, and the forecast, metrics, model-info, error-analysis and evaluation mocks in Task M17. Follow-up 1 is still open.
- Later note (Task M18, 2026-12-02): in code and data (new last-year window, regenerated files). The MySQL tables need the reload (`load_mysql.py`) before the analysis screens show it, and the API needs a restart for forecast, risk and plan. Team agreement is still open; nothing here is ratified.

---

## CR-004: Confirmation of `total_units` and `pattern_class` in `GET /api/products`

- **Date:** 2026-11-21
- **Status:** Ratified in CONTRACTS.md (C7) and CONTRACTS_ADDENDUM.md
- **Affected Spec:** `CONTRACTS.md` Section C7 (`GET /api/products`), `CONTRACTS_ADDENDUM.md` Section C7
- **Implementation:** Task B10 (`api/main.py`, `api/schemas.py`)

### Summary
- `GET /api/products` response contract is confirmed as `[{product_id, description, total_units, pattern_class}]`.
- `total_units` is the integer sum of sales units across the training period (`week_start < 2011-10-10`). Products are ordered descending by `total_units`.
- `pattern_class` is sourced from `data/processed/product_intelligence.csv` (`smooth`, `erratic`, `intermittent`, `lumpy`) or null if not yet classified.
- Both fields are already documented in `CONTRACTS.md` (line 136) and `CONTRACTS_ADDENDUM.md` (line 52).


---

## CR-005: Stockroom v2 design system

- **Date:** 2026-11-25
- **Status:** Proposed (Task R0)
- **Affected Files:** `dashboard/` (pages, `css/`, `js/`), `.agents/rules/04-frontend-rules.md` (150 KB line), `docs/SRS.md` NFR-12 (150 KB) and Section 8.4 (v1 tokens). The two 150 KB lines now carry the cap below ("docs: size budget wording", 2026-11-25); SRS Section 8.4 is not edited.
- **Contracts Affected:** None. No file schema or API endpoint changes.

### Proposed Changes
1. **Size budget:** 150 KB becomes a **hard cap of 400 KB uncompressed and 120 KB gzip** for the dashboard. Only HTML, CSS, JavaScript and `config.js` count. `design-kit.html`, `tests/` and `prototype/` are excluded, and so are web fonts and `mock/`. 1 KB = 1,000 bytes; gzip is the sum of the files compressed one by one at level 9. Both sizes are reported every time. (Set 2026-11-25 before Task R3; the first version of this entry said 300 KB uncompressed.)
2. **Shadows:** "no shadows" becomes **"no blurred shadows; hard offset shadows on pressables"** (things you can press).
3. **Monospace:** codes and axes use the **system monospace font** (`ui-monospace, 'Cascadia Mono', Consolas, monospace`). Nothing is downloaded for it.
4. **New tokens:** the set listed in `dashboard/DESIGN.md` Section 2, which holds the values for both themes:
   - Surfaces, text and lines: `--bg`, `--pn`, `--pn2`, `--ink`, `--pl`, `--mu`, `--ln`, `--ln2`, `--bin`, `--dot`
   - Solid emphasis (selected tab, pressed segment or chip, ABC "A" tile): `--solid`, `--on-solid`, `--solid-edge`
   - Accent and depth: `--y`, `--on-y`, `--ysoft`, `--mark`, `--shadow`
   - Risk fills: `--hi`, `--me`, `--lo`; risk text: `--hi-t`, `--me-t`, `--lo-t` (the old orange failed AA as text)
   - Feature groups: `--c-base`, `--c-g1`, `--c-g2`, `--c-g3`, `--c-g4`
   - Charts and pictograms: `--bar`, `--hatch`, `--grid`, `--mx-c`, `--mx-on`, `--asphalt`
   - Other: `--r`, `--ease`, `--ease-pop`, `--t-fast`, `--t-mid`, `--t-slow`, `--page`, `--hdr-h`

### Sizes Measured (Task R0, bytes)

| Set | Uncompressed | Gzip |
|---|---|---|
| Product pages, CSS, JS and `config.js`, before R0 | 242,155 | 72,613 |
| The same, after R0 (`data-test` hooks added) | 244,758 | 73,229 |
| `design-kit.html` | 114,086 | 31,039 |
| Product after R0 plus `design-kit.html` | 358,844 | 104,268 |

### Sizes by Type (Task R1b, bytes)

Committed files (LF line endings), R0 = commit `411ce9b`, now = R1b. Gzip is the sum of the files compressed one by one at level 9.

| Type | R0 files | R0 bytes | R0 gzip | Now files | Now bytes | Now gzip |
|---|---|---|---|---|---|---|
| HTML (five pages) | 5 | 8,163 | 3,738 | 5 | 12,172 | 5,389 |
| CSS | 1 | 29,390 | 6,696 | 5 | 36,781 | 10,677 |
| JS, with `config.js` | 9 | 204,645 | 62,651 | 10 | 214,735 | 66,446 |
| **Product total** | 15 | **242,198** | 73,085 | 20 | **263,688** | 82,512 |
| `design-kit.html` (not in the budget; tracked since `294942e`) | 1 | 114,086 | 31,039 | 1 | 115,611 | 31,422 |

The R0 table above says 244,758 for the product after R0. The gap of 2,560 bytes is consistent with counting on disk, where some files had Windows line endings (CRLF); use this table for comparisons.

### Sizes before R3 (bytes)

Committed files at `9b9245d` (R2), measured as in the R1b table.

| Type | Files | Bytes | Gzip |
|---|---|---|---|
| HTML (five pages) | 5 | 12,357 | 5,416 |
| CSS | 5 | 38,273 | 11,185 |
| JS, with `config.js` | 11 | 222,278 | 69,275 |
| **Product total** | 21 | **272,908** | **85,876** |

How much of the 222,278 bytes of JS is mock data and how much is code:

| Part | Bytes | Share |
|---|---|---|
| Mock data (fixture rows) inside the JS | 0 | 0.0% |
| Mock-only code: the mock adapter, `js/api.js` lines 73 to 415, with a small table of fixed shares | 22,235 | 10.0% |
| Everything else: page code, labels, icon paths, comments | 200,043 | 90.0% |

The mock data itself is in `dashboard/mock/` (775,947 bytes on disk) and does not count.

### Decided
- **`design-kit.html` does not count** (Task R1b, 2026-11-25). No product page loads it; it is a reference document that the footer links to. `dashboard/DESIGN.md` Section 13 says the same.
- **`tests/` and `prototype/` do not count** (2026-11-25, before Task R3).
- **The cap is raised by a change request, not met by cutting features** (2026-11-25, before Task R3).
- **The one pre-authorised raise was USED in Task R5 (2026-11-26):** the cap is now **150 KB gzip and 500 KB uncompressed**. Figures: before R5 119,703 gzip / 382,975 raw bytes (same file set, level 9, per file); after deleting the v1 Home code and building R5, 123,824 gzip / 397,579 raw. Per file (gzip bytes, before to after): `js/home.js` 4,766 to 7,388; `css/pages.css` 2,946 to 3,615; `css/charts.css` 4,917 to 5,376 (the bin base styles moved in from the kit); `index.html` 1,774 to 2,138. The v1 Home code was deleted first and the cap is still exceeded. No further raise exists: any more growth needs a new decision. Original wording: One raise was pre-authorised for Tasks R5 to R10 (2026-11-25, before Task R4): to 150 KB gzip and 500 KB uncompressed, through this entry, SRS NFR-12 and `.agents/rules/04-frontend-rules.md`. Only if truly needed, and only after the v1 code each page replaces is deleted and the figures are reported. It does not apply to Task R4. Any further growth needs a new decision.
- **Task R6 (2026-11-26), no raise used:** before R6 397,579 raw / 123,824 gzip; after deleting the v1 Predict code and CSS 386,784 / 120,899; after building R6 403,911 / 125,494 (same file set, level 9, per file). Caps unchanged at 500,000 / 150,000.
- **Task R10 (2026-11-27), no raise used:** before R10 440,549 raw / 137,346 gzip; after deleting the last v1 code and CSS 402,657 / 127,322; after building R10 439,092 / 137,088 (committed LF files, same file set, level 9, per file). Caps unchanged.
- **Task R11 (2026-11-27), no raise used:** before R11 439,092 raw / 137,088 gzip; after, 447,272 raw / 138,915 gzip (same file set and method). Caps unchanged.
- **Task R11 follow-up (2026-11-27), no raise used:** what-if caption line, Day focus ring and part carton: before 447,272 raw / 138,915 gzip; after 449,955 raw / 139,664 gzip.
- **Task R11c (2026-11-27), no raise used:** carton proportion: before 449,955 raw / 139,664 gzip; after 449,982 raw / 139,671 gzip.
- **Task R12 (2026-11-27), no raise used:** presenter extras: before R12 449,982 raw / 139,671 gzip; after 465,700 raw / 143,849 gzip (same file set, LF endings, level 9, per file). Caps unchanged.
- **New size guideline (2026-11-30, team decision, before Task F9):** **175,000 bytes gzip and 600,000 bytes raw**, replacing the cap of 150,000 / 500,000. Measured at the time of the change: **480,031 raw / 148,203 gzip** (committed LF files, same counted file set, level 9, per file), which leaves 119,969 raw and 26,797 gzip. What counts and what is excluded does not change; both sizes are still reported every time. The figures in the entries above are the history. SRS NFR-12, `.agents/rules/04-frontend-rules.md` and `dashboard/DESIGN.md` Section 13 say the same.

### Open Points
- The product files were **already above 150 KB** before R0.
- Later note (Task M18, 2026-12-02): done in code: all five pages and the design kit follow the design system and the size limits (600,000 raw / 175,000 gzip, measured with `scripts\dashboard_size.py`). SRS Section 8.4 still holds the first design tokens. Team agreement is still open; nothing here is ratified.

---

## CR-006: Build stamp fields in `GET /api/model-info`

- **Date:** 2026-11-25
- **Status:** Proposed (Task R1). The API, its tests, the contracts and the SRS follow it (Task B3a, 2026-12-01); the dashboard does not yet.
- **Affected Spec:** `CONTRACTS.md` and `CONTRACTS_ADDENDUM.md` Section C7 (`GET /api/model-info`); `dashboard/DESIGN.md` Section 5 (footer build stamp)

### Problem
1. `DESIGN.md` Section 5 asks for the stamp "Model ensemble · data to 28 Nov 2011 · forecast week 5 Dec 2011" from `/api/model-info`. The contract has no field for the last data week or the forecast week.
2. `trained_on` is listed in the contract but not defined. `api/schemas.py` says "End date of training period"; `api/main.py` fills it with `train_end` from `models/config.json`, which `src/train.py` sets to the largest training `week_start`. In `src/intelligence.py` the name `train_end` is an exclusive cutoff instead.

### Proposed Changes
1. Add two optional fields: `data_to` (last full week in the data, Monday date) and `forecast_week` (the week being forecast, Monday date).
2. Define `trained_on` in the contract as the last training `week_start`, inclusive.

### Until Agreed
The footer shows only fields the contract has: "Model <model_name> · Training data: ends <trained_on> · Test data: from <test_start>".

### Done in the API (Task B3a)
1. `data_to` and `forecast_week` are read from the database; both are null if that fails, and the endpoint still answers.
2. `trained_on` is defined as proposed.
3. The same task added `features`, `components`, `data_version` and `fold_scores`, read from the files in `models/`.

### Dashboard follow-up (not done)
1. `dashboard/js/common.js` `buildStampText`: use `data_to` and `forecast_week`.
2. `dashboard/js/predict.js`: replace the `BLEND` constant with `components`.
3. `dashboard/js/analysis.js` `servedFeatures`: read `features` instead of asking for an explanation.
4. `dashboard/mock/model-info.json`, the dashboard tests and `docs/JS_GUIDE.md` (the `BLEND` question).

- Later note (Task M17, 2026-12-02): the dashboard follow-up above was done in Task F16, so the Status line and the heading above describe the state before it. Task M17 refreshed `headline_metrics` and `interval_coverage` in `mock/model-info.json`. Team agreement is still open.
- Later note (Task M18, 2026-12-02): done in code: the API, the contracts, the SRS and the dashboard (Task F16) all use `data_to` and `forecast_week`. Team agreement is still open; nothing here is ratified.

---

## CR-007: Lead-time demand in `POST /api/predict`

- **Date:** 2026-11-26
- **Status:** Proposed (Task R6). Nothing is changed by this entry.
- **Affected Spec:** `CONTRACTS.md` and `CONTRACTS_ADDENDUM.md` (`POST /api/predict` response); `api/schemas.py` `PredictResponse`; `dashboard/DESIGN.md` Section 8.3 (bin gauge)

### Problem
`DESIGN.md` Section 8.3 draws the bin gauge with three marks: stock on hand, the reorder point and the demand expected before the delivery (`forecast_lead_time`). `POST /api/risk` returns `forecast_lead_time` for each product, but `POST /api/predict` does not. The Predict page can therefore not draw the "needed before the delivery" mark from the API. The frontend must not work it out itself.

### Proposed Changes
Add one field to the `POST /api/predict` response: `forecast_lead_time` (float), the same value `POST /api/risk` returns for that product under the same lead time and service level. Optional for old clients.

### Until Agreed
The Predict page draws the gauge with on hand and the reorder point only, and leaves out the "needed" mark. `Shelf.pict.binGauge` omits any mark whose value is not passed. When the field exists, Predict passes it as `needed` and nothing else changes.
- Later note (Task M18, 2026-12-02): not done: `forecast_lead_time` is not in `POST /api/predict`, the contracts or the dashboard. Waiting for the team to agree the contract change before any code.

---

## CR-008: What-if compares against the default settings, not against "no delay"

- **Date:** 2026-11-26
- **Status:** Proposed (Task R6 follow-up). The team decided the dashboard change; the API change is only proposed.
- **Affected Spec:** `docs/SRS.md` FR-R-12; `CONTRACTS.md` and `CONTRACTS_ADDENDUM.md` `POST /api/simulate`; `docs/prompts/PROMPTS_BACKEND.md` Task B12; `api/main.py` `post_simulate`; `dashboard/DESIGN.md` Section 10 (Predict)

### What the documents say
- **SRS FR-R-12:** "`/api/simulate` MUST accept lead time, delay shock, service level and starting stock, and return the new summary with the change against the current settings." It does not say what the current settings are, and it never mentions a "no delay" baseline. SRS 6.2 says the lead time used is the lead time plus any delay shock.
- **CONTRACTS.md and CONTRACTS_ADDENDUM.md:** `POST /api/simulate` returns `{params, summary, baseline_summary, changed: [{product_id, from, to}]}`. `baseline_summary` is not defined further.
- **PROMPTS_BACKEND.md Task B12, `api/main.py` and `api/schemas.py`:** `baseline_summary` is "the same call with delay 0". This is where the "no delay" baseline comes from.

### Problem
With a "same settings, no delay" baseline, only Delay shock changes the Predict comparison. Moving lead time, service level or starting stock moves both rows together and shows no change.

### Decision for the dashboard
"Now" is the API's answer for the default settings (the Reset values: lead time 2 weeks, delay 0, service level 95%, starting stock 3 weeks), asked once with `POST /api/risk` and kept. "What-if" is the answer for the current sliders. Counts, deltas and the changed-products list come from the API answers only: the list compares the `risk_level` each product has in the two `/api/risk` answers. A caption states the defaults, and a slider that is not at its default shows a yellow dot.

### Limits and what is asked of the API
1. `/api/risk` takes a lead time of 1 to 4 weeks only, so with lead time plus delay above 4 weeks the dashboard cannot list the changed products. It then takes the counts from `/api/simulate` and says the list is not available.
2. Proposed: let `POST /api/simulate` take an optional `baseline` object (lead time, delay, service level, starting stock) and compare against it; with no `baseline` it keeps today's delay-0 behaviour. `changed` and `baseline_summary` would then cover the case in point 1 and need no second endpoint.

### Until Agreed
The behaviour above is in the dashboard. No API, contract or SRS text is changed.
- Later note (Task M18, 2026-12-02): the dashboard part is done. The `baseline` object in `/api/simulate` and the SRS and contract text are not done and wait for the team.

---

## CR-009: Product intelligence also reads `GET /api/forecast/{product_id}`

- **Date:** 2026-11-26
- **Status:** Proposed (Task R7). The team decided the dashboard change; the document change is only proposed.
- **Affected Spec:** `docs/SRS.md` page table (Product intelligence: `GET /api/intelligence`, `GET /api/intelligence/{id}`); `dashboard/DESIGN.md` Section 10 (Product intelligence)

### Problem
`DESIGN.md` Section 10 gives the profile drawer a sparkline of weekly sales. `GET /api/intelligence/{product_id}` returns no history. `GET /api/forecast/{product_id}` does, and the Predict page already draws it. The SRS page table does not list that endpoint for Product intelligence.

### Decision for the dashboard
When the drawer opens, the page calls `GET /api/forecast/{product_id}` and draws the last 12 weeks. A successful history is kept per product for the life of the page. An answer that arrives after the drawer was closed, or shows another product, draws nothing. If the call fails or returns no history, the sparkline is left out and the rest of the profile stays.

### Proposed Changes
Add `GET /api/forecast/{id}` to the Product intelligence row of the SRS page table. No contract or API change.

### Until Agreed
The behaviour above is in the dashboard. No API, contract or SRS text is changed.
- Later note (Task M18, 2026-12-02): the dashboard part is done. The SRS page table still lacks the endpoint; that text change waits for the team.

---

## CR-010: Design rules clarified in the final audit

- **Date:** 2026-11-27
- **Status:** Proposed (Task R11). The dashboard and `dashboard/DESIGN.md` already say this.
- **Affected Spec:** `dashboard/DESIGN.md` Sections 1, 3, 4, 6.1, 7, 8.1, 8.5 and 9. No contract, API or SRS change.

### Changes
1. A headline sentence and a source stamp are required on every card **that shows data**. Cards with fixed text, forms or controls have neither: a "Sample data" stamp on fixed text would be false.
2. A WAPE difference is written with its direction in words ("1.19 pts better") instead of a signed number.
3. "Show as table" is required on charts of section 7; the pictograms of section 8 carry an `aria-label`.
4. Interval coverage and Over/under-forecast stay side by side from 900 px, an exception to "every split stacks at 1100 px".
5. ABC x XYZ matrix tints between 52% and 70% are not used, so that cell text keeps 4.5:1.
6. The Day shift focus ring has an ink line inside the yellow outline; yellow alone is 1.5:1 on a panel. Night shift is unchanged.
7. A part carton is filled in proportion to the real fraction, clamped 10–90%, so that a filled and an empty part are always visible.
- Later note (Task M18, 2026-12-02): the dashboard and `dashboard/DESIGN.md` follow the rules. Waiting for the team to confirm them.

---

## CR-011: Python 3.11 only

- **Date:** 2026-11-30
- **Status:** Proposed (Task Q1). The setup scripts, `scripts/doctor.py` and `README.md` already say this.
- **Affected Spec:** `docs/SRS.md` (operating environment, technology table "Language" row, NFR-7) and `PROJECT_CONTEXT.md` ("Python" row). No contract or API change.

### Problem
The documents say Python 3.10 or 3.11. Two pinned packages in `requirements.txt`, `shap==0.51.0` and `holidays==0.109`, require Python 3.11 or newer, so `pip install -r requirements.txt` fails on 3.10. The project is also untested on 3.10.

### Decision
Support Python 3.11 only. `requirements.txt` is unchanged. The setup scripts and the doctor refuse any other version and say why.

### Proposed Changes
Change "3.10 or 3.11" to "3.11" in the places listed above.

### Until Agreed
The SRS and `PROJECT_CONTEXT.md` text is not changed.
- Later note (Task M18, 2026-12-02): setup scripts, `scripts/doctor.py` and `README.md` say Python 3.11 only. Some older documents still allow 3.10 and wait for the team to agree the change.

---

## CR-012: HTTP 503 from `POST /api/predict/custom` when a quantile model is missing

- **Date:** 2026-11-30
- **Status:** Proposed. The API already behaves this way and `/docs` declares the 503; frontend done (Task R12b).
- **Affected Spec:** `CONTRACTS.md` and `CONTRACTS_ADDENDUM.md` ("Error shape everywhere", including the copies in `docs/`) and `docs/SRS.md` Section 7.1 (`POST /api/predict/custom` row).

### Problem
`POST /api/predict/custom` needs `models/q10.joblib` and `models/q90.joblib` for the prediction interval. When either file was missing, it returned HTTP 200 with the point forecast as both p10 and p90, a range that claims a certainty the model does not have.

### Decision
The fallback is removed. If either file is missing, the endpoint returns HTTP 503 with the usual error body, naming each missing file:

```json
{"detail": "Quantile model file missing: models/q10.joblib. Run 'python -m src.quantiles' to create it."}
```

The documents do not list 503: the SRS lists only 422 for this endpoint, and the contracts list 401, 404, 409, 422 and 429.

### Proposed Changes
1. `CONTRACTS.md` and `CONTRACTS_ADDENDUM.md`: add to the error list "503 a required model file is missing (`POST /api/predict/custom`)".
2. `docs/SRS.md` Section 7.1: change the Errors cell of `POST /api/predict/custom` from "422" to "422, 503".

### Frontend part (done in Task R12b)
`messageFor` in `dashboard/js/api.js` replaced the server's `detail` with "The server is not reachable" for any status of 500 or more. For this 503 that was wrong: the server had answered, and the user did not see which file was missing or how to create it.

**Done:** for status 503 with a non-empty `detail` string, the dashboard shows that text, as text and never as markup. Without one, and for every other status of 500 or more, the message is unchanged. The Predict page still shows it in an error card titled "The data could not be loaded", with a Retry button.

### Until Agreed
`CONTRACTS.md`, `CONTRACTS_ADDENDUM.md` and the SRS are not changed.
- Later note (Task M18, 2026-12-02): the API (503) and the dashboard (Task R12b) are done. The contracts and the SRS do not list the 503 yet; that text waits for the team.

---

## CR-013: Accessibility and motion

- **Date:** 2026-11-30
- **Status:** Proposed (Task F8, rounds 1 and 2). The dashboard and `dashboard/DESIGN.md` already say this.
- **Affected Spec:** `dashboard/DESIGN.md` Sections 2, 4, 5, 6, 7, 8, 9, 12 and 13. No contract, API or SRS change.

### Changes
1. The conveyor has a Stop button beside Replay (added to the kit). The loading skeleton, the loading dot and the Live lamp stop by themselves within 5 s.
2. Each data lamp state has its own shape, and phones show the word "Mock" or "Live".
3. Day shift edges the marks that were yellow or orange only; risk fills on the shelf and the gauge have an edge in the `-t` colour. No token changed.
4. Nothing by colour alone: striped "hot" bars, a square best-baseline mark, the group name and swatch on the importance chart.
5. Narrow header: the lamp and theme button come before the nav in the page; the tighter header starts at 420 px, not 380 px.
6. Size (same method as CR-005): before 468,579 raw / 144,738 gzip, after 472,076 raw / 145,821 gzip. Inside the caps.

### Open Points
- Closed in round 2: changes 2 to 4 are in `design-kit.html`.

### Round 2 changes
1. Loading, error (with Retry) and empty states for the parts of Home, Predict, Inventory manager and Analysis that had none.
2. Predict: `aria-live` moved from the whole result and what-if output to status lines; disabled buttons give the focus back, as does "Print all sections".
3. The theme button is named by its visible words and has no `aria-pressed` (DESIGN.md section 5).
4. Inventory manager: the headline counts are live; the editor preview names the risk with its shape.
5. The tuning table lists every trial; the funnel's label names every step.
6. Dimmed items are at full opacity on hover and focus; the selected matrix cell in Day shift has one ink outline.
7. Size (same method as CR-005): before 472,076 raw / 145,821 gzip, after 480,031 raw / 148,203 gzip. Inside the caps.
- Later note (Task M18, 2026-12-02): done in code: the dashboard and `dashboard/DESIGN.md`. Waiting for the team to ratify.

---

## CR-014: Only write requests carry the API key

- **Date:** 2026-12-02
- **Status:** Proposed (Task M18). The SRS text is corrected; team agreement is open.
- **Affected Spec:** `docs/SRS.md` (notes under FR-MW-6, Section 8 "No login", FR-U-10, risk 7).

### Problem
Four places in the SRS could be read as saying that every request carries the key, or that the key is "server-side". The API checks `X-API-Key` on write requests only (PUT, POST on orders and plans, PATCH, DELETE). Reads send no key and are open (FR-MW-4). The key is in `dashboard/config.js`, so anyone who inspects the page can read it.

### Decision
- The four places now say: only write requests carry `X-API-Key`; reads send none; the key is visible in the page configuration, so it protects against casual misuse only.
- No code, contract or API change.

### Effects
None on behaviour. Postman (FR-PM-2) already sends the key on writes only.

### Follow-ups
1. Team to agree the wording.

---

## CR-015: Approving a plan creates Approved orders; orders show their plan

- **Date:** 2026-12-01
- **Status:** Proposed (Task B1). The API, its tests, the contracts and the SRS say this; the dashboard follow-up is done (Task F15).
- **Affected Spec:** `CONTRACTS.md` and `docs/CONTRACTS.md` (Orders, Weekly Plans); `docs/SRS.md` Section 7.3, Section 7.6 (FR-W-1, FR-W-2, FR-W-3) and test cases T-W-1 and T-W-2. No table change.

### Problem
Approving a plan created its purchase orders as Pending, and only an Approved order can be Received, so each order needed a second approval although a person had already approved the plan. A client could not see which plan an order belonged to. The SRS also described a different design (Pending orders created at Generate).

### Decision
1. `PATCH /api/plans/{id}` with Approved creates one **Approved** order per plan line, in the same transaction as the plan's own status change (all or nothing).
2. Order responses include `plan_id` (null for an order created by hand), and `GET /api/orders` accepts `plan_id`. It reads the existing `purchase_orders.plan_id` column; `plan_lines` holds no order id, so it cannot supply this link.
3. `POST /api/orders` is unchanged: it creates a Pending order and ignores a `plan_id` in the body.

### Effects
- Plans approved before this change keep their Pending orders; no data is rewritten.
- Order status transitions and the risk figure `on_order` (Pending and Approved) are unchanged.

### Agreed Gap
Line editing (edit quantities or remove lines of a Draft plan) is **not implemented in this release**. Quantity can be changed only while an order is Pending, so a plan's orders cannot be edited either; to change one, cancel it and create an order by hand.

### Dashboard follow-up (done: API and dashboard, Task F15)
1. `dashboard/js/api.js`: the "Weekly plans" comment; `mockPatchPlan` creates Approved orders with `plan_id`; orders created by hand in the mock get `plan_id: null`; the mock `GET /api/orders` filters by `plan_id`.
2. `dashboard/mock/orders.json` (hand-written; no script generates it, and `make_mocks.py` does not produce it): add `plan_id: null`.
3. `dashboard/js/inventory.js`: `approvedMessage` (drop "created as Pending. Approve each one on the board, then receive it."); the card hint "Approving it creates one Pending order for each line."; remove `PLAN_WAIT` and the docket note that uses it; `onApproved` focuses `receive`, not `approve`; optionally read `plan_id` from the order instead of building `planOf`.
4. `dashboard/DESIGN.md` ("After a plan is approved"): plan orders start Approved; remove the "Approve it first" sentence.
5. `dashboard/tests/inventory_smoke.html` (plan approval checks): message, status, column, actions `receive,cancel`, no note, focus, no approve step.
6. `dashboard/tests/api_smoke.js` (plan approval checks): expect Approved; the "receiving a Pending order is 409" step needs an order created by hand.
7. `docs/JS_GUIDE.md` (approve trace table): "one Pending order per line".
- Later note (Task M18, 2026-12-02): done in code: API, tests, contracts, SRS and dashboard (Task F15). Plan line editing is an agreed gap, not built. Team agreement is still open; nothing here is ratified.

---

## CR-016: Fold scores of individual tuning trials are not saved

- **Date:** 2026-12-01
- **Status:** Proposed (known gap, recorded in Task B3a). Nothing is changed by this entry.
- **Affected Spec:** `docs/SRS.md` FR-M-16; contract C16 (`tuning_trials.csv`)

### Problem
FR-M-16 requires every tuning trial to be saved with its fold scores. `src/tune.py` has never written them: each trial record holds `candidate, trial_no, params, mean_val_wape, is_best`, in both copies of `tuning_trials.csv` (180 trials). The `fold_scores` column of table `tuning_trials` therefore stays empty. Only the best trial of each candidate has fold scores, in `models/tuned_params.json`; the ensemble's can be rebuilt from `models/oof_val_predictions.csv`. The scores of the other trials cannot be rebuilt from any saved file.

### Options
1. Make `src/tune.py` write `fold_scores` per trial, add the column to C16, and re-run tuning into a temporary folder. Compare the mean scores with the stored file before replacing anything.
2. Amend FR-M-16 to require fold scores for the best trial of each candidate only.

### Until Agreed
`GET /api/model-info` gives fold scores per candidate (best trial). No file under `models/` and not `src/tune.py` is changed.
- Later note (Task M18, 2026-12-02): not done: fold scores per tuning trial are still not saved. Waiting for the team to choose between saving them and changing the requirement FR-M-16.

---

## CR-017: Feature importance describes the served model

- **Date:** 2026-12-01
- **Status:** Proposed (Task B3c). `src/explain.py`, its tests, both `feature_importance.csv` files and the contracts say this.
- **Affected Spec:** `docs/SRS.md` FR-M-17; contract C17; `CONTRACTS.md` and `docs/CONTRACTS.md` (`GET /api/analysis/features`). No table or response shape change.

### Problem
FR-M-17 requires global feature importance from the saved model. The stored file came from a Ridge model refitted only for it:

1. It used 15 features, including `month` and `week_of_year`, which the served model does not use (23.4% of the old shares), and left out the three served last-year features.
2. It added the raw level `0.2 x roll_mean_4` to Ridge contributions that are measured from the training mean, so the level of demand inflated the share of `roll_mean_4`.
3. The blend weights were typed into the code.

### Decision
The importance explains the saved 16-feature model and the blend, with the weights from `config.json`, and measures the moving-average term from the training mean (formula in C17). Of the options compared in Task B3b, this was chosen over the raw moving-average term, over the Ridge part alone and over relabelling the old refit.

### Effects
- Largest shares: old `roll_mean_4` 26.2%, `month` 12.9%, `roll_mean_8` 11.0%; new `roll_mean_4` 20.4%, `yoy_mean_5w` 15.0%, `roll_mean_8` 13.8%.
- 16 rows instead of 15; groups `base` and `g3`.
- No model is retrained and no forecast changes. `GET /api/explain` is unchanged and keeps the uncentred moving-average term.
- `explain_prediction` without a model now works: it failed on a missing `joblib` import and passed the wrong features.
- Later note (Task M15, CR-003): the test rows changed, so the shares were regenerated: `roll_mean_4` 20.53%, `yoy_mean_5w` 14.65%, `roll_mean_8` 13.86%.

### Follow-ups
1. Reload the database: `python scripts/load_mysql.py`. It reloads every reference table.
2. Dashboard: the importance card, its reading guide, the design kit sample, `DESIGN.md`, the analysis smoke test and `mock/analysis/features.json` still describe the old refit.

- Later note (Task M17, 2026-12-02): follow-up 2 was done in Task F17. Task M17 updated the design kit shares to the values regenerated in Task M15. Follow-up 1 (database reload) and team agreement are still open.
- Later note (Task M18, 2026-12-02): done in code: `src/explain.py`, both `feature_importance.csv` files, contracts and dashboard (Task F17). The table `feature_importance` needs the MySQL reload. Team agreement is still open; nothing here is ratified.

---

## CR-018: The served forecast is the blend; the range stretches to include it

- **Date:** 2026-12-01
- **Status:** Proposed (code and data done, Task M15; MySQL reload and team agreement open)
- **Affected Spec:** contracts C4 and `POST /api/predict/custom`, `GET /api/explain` (`CONTRACTS.md`, `CONTRACTS_ADDENDUM.md` and their `docs/` copies). No field is added or removed.

### Problem
Serving code sorted calibrated p10, blend and calibrated p90 and took the middle value as the forecast. When the blend lay outside the range, the forecast became a range end and that end became the blend. In the stored file this hit `22197`: forecast 1,198.98 instead of the blend 1,476.94, while the explain panel showed 1,476.94.

### Decision
The forecast is always the blend. `p10 = min(calibrated p10, blend)`, `p90 = max(calibrated p90, blend)`, clipped at 0 (`src/quantiles.py::stretch_range_to_forecast`). Used by the next-week file, custom forecasts and the explain service. `sort_and_clip_intervals` is unchanged and still serves range calibration and coverage.

### Effects
- Stored forecast file: only `22197` is affected by this rule. With CR-003 its blend is 1,574.72, so **its `forecast_p90` now equals its forecast, 1,574.72**; that value is the blend, not a modelled upper end.
- `predictions.csv` and `metrics.csv` already held the unclipped blend and are not affected by this rule.
- Until the database is reloaded, the explain service stretches the old stored range around the new forecast.

### Follow-ups
1. Reload the database: `python scripts/load_mysql.py`.
2. Fit and measure the range around the served blend (coverage is still measured around the moving average).
- Later note (Task M18, 2026-12-02): done in code and data (Task M15). The MySQL reload is needed for the analysis screens, and the API needs a restart. Team agreement is still open; nothing here is ratified.

---

## CR-019: The backtest picked its model at random; it now runs on the served blend

- **Date:** 2026-12-01
- **Status:** Proposed (code and data done, Task M16; MySQL reload and team agreement open)
- **Affected Spec:** contract C14 (`CONTRACTS.md`, `CONTRACTS_ADDENDUM.md` and their `docs/` copies). No column is added or removed.

### Problem
`src/backtest.py` used `lightgbm` as the default model, a name that is not in `predictions.csv`. It then took the first item of a Python set, whose order changes between processes: 20 hash seeds gave 6 different models. The stored files matched `ridge_raw`, not the served blend, and `docs/BACKTEST.md` said LightGBM. Task M15 also changed the test predictions of `2011-11-21` and `2011-11-28` after the files were written.

### Decision
- The default model is the served blend, `ensemble`. A name without test predictions and validation errors raises an error that lists the available names. No other model is substituted.
- The safety-stock sigma is the chosen model's per-product validation error spread from `models/oof_val_predictions.csv` (rule FR-M-10, 2 decimals; for the blend this equals `sigma_error` in C4). No policy uses test errors. A product without sigma raises an error.
- The command no longer fits models when `predictions.csv` is missing; it stops and names `python -m src.results`.
- The model is named in `docs/BACKTEST.md`, in C14 and on the Analysis board. The CSV files have no model column.

### Effects
Files and report regenerated; identical under six hash seeds. `naive` and `moving_avg_4` rows are unchanged. Lead time `L`, all products, old stored rows -> new rows:

| Policy | L | Fill rate | Stockout weeks | Average units on hand |
|---|---|---|---|---|
| `best_model` | 1 | 79.98% -> 79.92% | 209 -> 215 | 221.19 -> 218.93 |
| `best_model` | 2 | 80.67% -> 80.52% | 191 -> 198 | 247.07 -> 242.69 |
| `best_model_safety` | 1 | 94.51% -> 94.65% | 47 -> 46 | 465.44 -> 458.99 |
| `best_model_safety` | 2 | 93.48% -> 93.52% | 54 -> 56 | 521.57 -> 514.63 |

Without safety stock the blend is slightly worse than the old rows: 6 and 7 more stockout weeks.

### Follow-ups
1. Reload the database: `python scripts/load_mysql.py`.
2. The SRS interface list for `run_policy_backtest` does not list the new `oof_val` and `segments` arguments.

- Later note (Task M17, 2026-12-02): follow-up 2 is done: the SRS interface list now has both arguments. Follow-up 1 is still open.
- Later note (Task M18, 2026-12-02): done in code and data (Task M16). The analysis board reads the MySQL tables, so it needs the reload. Team agreement is still open; nothing here is ratified.

---

## CR-020: model-info says "not available" instead of showing made-up values

- **Date:** 2026-12-02
- **Status:** Proposed (code done, Task B4; team agreement open)
- **Affected Spec:** `GET /api/model-info` in `CONTRACTS.md`, `CONTRACTS_ADDENDUM.md` and their `docs/` copies. No field is added or removed.

### Problem
Without a test row for the served model in `metrics.csv`, `headline_metrics` showed another model's test row. A missing value in `models/interval_coverage.json` was answered as 0.80, which looks like a met target.

### Decision
- `headline_metrics` is `null` unless the served model's test row holds all of MAE, RMSE, WAPE and bias as finite numbers.
- `interval_coverage.val` and `.test` are each `null` unless the file holds a finite number from 0 to 1.
- The endpoint still answers 200 and logs a warning naming the file.

### Effects
With the committed files the response is unchanged. No dashboard script reads either field.

### Follow-ups
1. A client that reads these fields must accept `null`.
- Later note (Task M18, 2026-12-02): done in code (Task B4); `/api/model-info` says "not available" instead of showing made-up values. Team agreement is still open; nothing here is ratified.

---

## CR-021: `/api/health` reports the database driver and does not say "ok" on an empty SQLite

- **Date:** 2026-12-02
- **Status:** Proposed (code done, Task F11; team agreement open)
- **Affected Spec:** `GET /api/health` in `CONTRACTS.md`, `CONTRACTS_ADDENDUM.md` and their `docs/` copies.

### Problem
`api/db.py` prefers `TEST_DATABASE_URL` over `DATABASE_URL`. With `TEST_DATABASE_URL` set in `.env`, the server silently uses an in-memory SQLite database. `scripts\start_server.bat` does not prevent this: its `set TEST_DATABASE_URL=` deletes the variable and `load_dotenv()` then reads it from `.env`. In the live check (Task F11) `/api/health` answered `"status": "ok"` there, with 100 products, 5 stock rows and every data table empty, and nothing in the answer said which database it was.

### Decision
- `database.driver` is added: `"mysql"` or `"sqlite"`.
- `status` is `"degraded"` when the database cannot be reached, and also when the driver is `sqlite` and `next_week_forecast` has no rows. A MySQL database is not judged by this rule, and SQLite with forecast rows stays `"ok"`.
- `scripts/doctor.py` prints the `TEST_DATABASE_URL` warning with its consequence, repeats it in the summary, and its health line names the driver.

### Effects
On MySQL the answer gains one field and keeps `"ok"`. A client that compares the whole object must accept `driver`. The footer lamp in `dashboard/js/common.js` shows "API up, database not connected" for any status other than `ok`, which is not exact for the SQLite case.

### Follow-ups
1. Team to agree. Optional: lamp wording for "running on SQLite".
2. `scripts\start_server.bat` should set the variable to an empty value that survives (as `TEST_DATABASE_URL=` in the environment does), or `.env` should not carry the line. Not changed in Task F11.
- Later note (Task M18, 2026-12-02): done in code (Task F11). Follow-up 2 is now done too (Task M18): `api/db.py` reads `TEST_DATABASE_URL` only from the real environment (`load_env_file`), never from `.env`, so `scripts\start_server.bat`, a direct `uvicorn` start and the tests behave as documented. The live check started the API through the bat with the line present in a scratch `.env` and `/api/health` answered driver `mysql`. The SRS and the Postman collection carry the `database.driver` text. Lamp wording for the SQLite case is still open. Team agreement is still open; nothing here is ratified.

---

## CR-022: `dashboard/config.js` picks mock or live from how the page is opened

- **Date:** 2026-12-02
- **Status:** Proposed (code done, Task M19; team agreement open)
- **Affected Spec:** SRS FR-U-10, the `config.js` example in the SRS (section 7) and the environment paragraph (section 11), `docs/JS_GUIDE.md`, `docs/TEAM_MESSAGE.md`, `docs/DEPLOY_LOCAL_NGROK.md`, README.

### Problem
The committed `config.js` said `apiBase: "mock"`. The API serves the dashboard at `/`, yet a person who opened `http://127.0.0.1:8000/` saw the 30 sample products, not the live 100. The live check (Task F11) needed a hand-edited copy of the dashboard. The smoke pages run from `file://` and rely on mock, so simply committing `""` would have broken them.

### Decision
- `config.js` chooses by protocol: a page served over `http:` or `https:` is live (`apiBase ""`, the same address as the page, so no CORS and no `ALLOWED_ORIGINS`); any other page (`file:`, and the `about:` frames of the smoke pages) is mock.
- `?api=mock` or `?api=live` forces a mode for the tab (kept in `sessionStorage`, `shelfwatch.api`); `?api=auto` clears it. Live is not offered from `file:`.
- `config.js` still holds only the placeholder `YOUR_API_KEY`. The key is typed on the Inventory page and kept per tab.
- A file opened by double-click is mock too, but browsers block the sample JSON there (as before this change); the smoke runner starts the browser with file access. Offline sample data needs a served address with `?api=mock`.
- A page served by another static server (for example `python -m http.server`) is live and cross-origin: use `?api=mock`, or set an `apiBase` address and `ALLOWED_ORIGINS`.

### Effects
No API or data change. The mock and live code in the pages is unchanged. FR-U-10 now reads: the API address comes from `dashboard/config.js`, which uses the page's own address when served over http(s) and the sample files otherwise.

### Follow-ups
1. Team to agree. Nothing here is ratified.
2. SRS sections 6 and 9 still say the key "sits in `config.js`" (CR-014 wording); the key is typed per tab and `config.js` holds a placeholder. Left for the team's next SRS pass.

