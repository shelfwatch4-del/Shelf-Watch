# Shelfwatch: Retail Product Demand Estimation and Stockout Risk Analysis

[![CI](https://github.com/shelfwatch4-del/Shelf-Watch/actions/workflows/ci.yml/badge.svg)](https://github.com/shelfwatch4-del/Shelf-Watch/actions/workflows/ci.yml)

Weekly product-level demand forecasting and configurable simulated stockout-risk analysis built on the UCI Online Retail dataset.

## Sources of Truth

- [`docs/SRS.md`](docs/SRS.md) — software requirements specification
- [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) — frozen design decisions and project scope
- [`CONTRACTS.md`](CONTRACTS.md) — exact file schemas (C1–C5), risk engine interface (C6), and API contracts (C7)

## Environment Setup

Required: **Python 3.11** only. The pinned `shap==0.51.0` and `holidays==0.109` need 3.11 or newer, and no other version is tested (CR-011 in [`CHANGE_REQUESTS.md`](CHANGE_REQUESTS.md)).

The setup script finds Python 3.11, creates `venv/`, installs `requirements.txt`, prints the library versions and runs the tests. It reuses an existing `venv/` and never deletes it. To choose a particular interpreter, set `SHELFWATCH_PYTHON` to its path.

### Windows (PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

Or by hand:

```powershell
py -3.11 -m venv venv
venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m pytest -q
```

### macOS / Linux

```bash
bash scripts/setup.sh
```

Or by hand:

```bash
python3.11 -m venv venv
source venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest -q
```

Run every command in this README from the project root: the pipeline modules and tests use paths relative to it. The tests use in-memory SQLite and need neither `.env` nor MySQL; tests that need the raw data file skip with a reason when it is absent.

### Check the machine

```powershell
venv\Scripts\python.exe scripts\doctor.py
```

(`venv/bin/python scripts/doctor.py` on macOS and Linux.) It prints the OS, Python and library versions, checks `.env`, the raw file, the processed tables, MySQL, the model files and the running server, and ends with a PASS or FAIL summary. A fresh clone fails the checks for the things Git does not carry: `.env`, the raw file in `data/raw/`, the loaded database and a running server. The model files, including the quantile models `models/q10.joblib` and `models/q90.joblib`, are committed; if either quantile model is missing, `POST /api/predict/custom` returns HTTP 503, and `python -m src.quantiles` rebuilds both. `--versions-only` prints just the versions.

## Mock Data Generation

Generate deterministic (seed `42`) mock parquet, CSV, and dashboard JSON files in `data/mock/`:

```bash
python scripts/make_mocks.py
```

Example outputs produced in `data/mock/`:
- `weekly_demand.parquet` (C1): 10 products × 20 Monday weeks (`2011-07-18` to `2011-11-28`), columns `product_id, description, week_start, units, orders, customers, avg_price`
- `closed_weeks.csv` (C1b): shop-closed week `2010-12-27`
- `predictions.csv` (C2): `val` and `test` forecasts for `naive`, `moving_avg_4`, `ridge`, `random_forest`, `lightgbm`
- `metrics.csv` (C3): `MAE`, `RMSE`, `WAPE`, `bias` per `(model_name, split)`
- `next_week_forecast.csv` (C4): next-week forecast (`2011-12-05`) with `sigma_error` and `avg_weekly_units_train`
- Dashboard mock JSON files (C7 / SRS §7): `products.json`, `forecast_<product_id>.json`, `risk.json`, `sensitivity.json`, `metrics.json`, `error_analysis.json`, `disclaimer.json`

## Data Pipeline & Analysis

Build `data/processed/weekly_demand.parquet` (C1), `closed_weeks.csv` (C1b), and `cleaning_log.csv` from the raw UCI file:

```bash
python -m src.data_prep --raw "data/raw/Online Retail.xlsx"
```

Run exploratory data analysis to generate the 9 report figures in `reports/figures/` and `data/processed/product_segments.csv`:

```bash
python notebooks/01_eda.py
```

Build test-period forecast-error aggregates (`data/processed/error_analysis.csv`) once `predictions.csv` is available:

```python
import pandas as pd
from src.error_analysis import build_error_analysis

preds = pd.read_csv("data/processed/predictions.csv", dtype={"product_id": str})
segs = pd.read_csv("data/processed/product_segments.csv", dtype={"product_id": str})
build_error_analysis(preds, segs)
```

## API

Start the server (`uvicorn api.main:app`), then browse interactive docs at <http://127.0.0.1:8000/docs>
(endpoints are grouped by tag: Meta, Products, Predictions, Risk, Inventory, Orders, Intelligence;
every request body has an example). Write endpoints (`PUT/DELETE /api/inventory/*`,
`POST/PATCH/DELETE /api/orders*`) need the `X-API-Key` header matching the server's `API_KEY`.
Errors are always `{"detail": "..."}`.

```bash
export KEY=YOUR_API_KEY BASE=http://127.0.0.1:8000

# Meta / Products
curl $BASE/api/health
curl $BASE/api/products
curl $BASE/api/forecast/85123A

# Predictions
curl -X POST $BASE/api/predict -H "Content-Type: application/json"   -d '{"product_id": "85123A", "lead_time_weeks": 2, "service_level": 0.95}'
curl -X POST $BASE/api/predict/custom -H "Content-Type: application/json"   -d '{"recent_units": [10, 12, 9, 11, 13, 10, 12, 11]}'

# Risk
curl -X POST $BASE/api/risk -H "Content-Type: application/json"   -d '{"lead_time_weeks": 2, "service_level": 0.95, "initial_stock_weeks": 3}'
curl -X POST $BASE/api/simulate -H "Content-Type: application/json"   -d '{"lead_time_weeks": 2, "delay_weeks": 1}'

# Inventory
curl $BASE/api/inventory
curl -X PUT $BASE/api/inventory/85123A -H "X-API-Key: $KEY" -H "Content-Type: application/json"   -d '{"on_hand": 75, "lead_time_weeks": 2, "service_level": 0.95}'
curl -X DELETE $BASE/api/inventory/85123A -H "X-API-Key: $KEY"

# Orders
curl -X POST $BASE/api/orders -H "X-API-Key: $KEY" -H "Content-Type: application/json"   -d '{"product_id": "85123A", "quantity": 120}'
curl -X PATCH $BASE/api/orders/1 -H "X-API-Key: $KEY" -H "Content-Type: application/json"   -d '{"status": "Approved"}'
curl "$BASE/api/orders?status=Approved"
curl -X DELETE $BASE/api/orders/1 -H "X-API-Key: $KEY"   # only Pending or Cancelled
```

Python client and demo (health, predict, create order, approve, change stock, cancel, delete):

```bash
SHELFWATCH_URL=$BASE SHELFWATCH_API_KEY=$KEY python scripts/api_client.py demo
python scripts/bench_api.py        # latency: median and p95 over 50 calls per endpoint
```

See [docs/API_CLIENT_EXPLAINED.md](docs/API_CLIENT_EXPLAINED.md) for how the client works.

## Deploy

Local server plus ngrok, as the mentor prescribed. Full detail and troubleshooting: [docs/DEPLOY_LOCAL_NGROK.md](docs/DEPLOY_LOCAL_NGROK.md). Run every command from the project root `C:\ShelfWatch`.

1. Start the MySQL 8 service (Windows Services, `MySQL80`, Running).
2. Check `.env` has `DATABASE_URL` (MySQL) and your own `API_KEY`. The data must already be loaded with `venv\Scripts\python.exe scripts\load_mysql.py`.
3. Start the API in terminal 1: `scripts\start_server.bat`. It listens on `127.0.0.1:8000` only and does not print the key. Leave the window open.
4. Check everything from terminal 2: `venv\Scripts\python.exe scripts\doctor.py`. It must end with "All checks passed." (exit code 0).
5. Open `http://127.0.0.1:8000/` (the dashboard, live) and `http://127.0.0.1:8000/docs` (Swagger). The API serves the pages itself, so they use the same address: no CORS and no `ALLOWED_ORIGINS` are needed. The footer lamp says **Live** and Home shows all 100 products. Type your `API_KEY` in the key box on the Inventory page for write actions (it stays in that tab only).
6. Start the tunnel in terminal 3: `scripts\start_ngrok.bat` (first time only: `ngrok config add-authtoken <token>`). Copy the `https://....ngrok-free.app` address it prints.
7. Test in Postman: import `postman/Shelfwatch.postman_collection.json` and the local environment, set `apiKey`, run the collection. Then import the public environment, set `baseUrl` to the ngrok address (no trailing slash) and `apiKey`, and run it again. Every test must pass. The collection sends `ngrok-skip-browser-warning: true` on every request.
8. Take a backup: `scripts\backup_db.bat` writes `backups\shelfwatch_<date>_<time>.sql` (credentials are read from `.env`; the password is never printed). Copy the file to the second laptop.

Live or mock data (`dashboard/config.js` decides from how the page is opened, no file edit needed):

- A page served over http or https (`http://127.0.0.1:8000/`, or the ngrok address) is **live**.
- A page opened by double-click (`dashboard\index.html`) is set to **mock**, but browsers do not let a file read the sample JSON, so it shows "could not be loaded". For the offline sample data (30 products, lamp "Mock data") open `http://127.0.0.1:8000/?api=mock`, or serve the folder with `venv\Scripts\python.exe -m http.server 8765 --directory dashboard` and open `http://127.0.0.1:8765/index.html?api=mock`.
- `?api=mock` or `?api=live` on the address forces a mode for that tab; `?api=auto` goes back to the automatic choice.
- If the API is not running, a live page says "The shelf could not be loaded" and the footer lamp says "API not reachable". Start the API and reload.

Things to know:

- The public URL works **only while the laptop, MySQL, FastAPI and ngrok are all running** (power on, sleep off, network up).
- The free ngrok URL **changes on restart unless you claim a static domain** in the ngrok dashboard. After a restart, update `baseUrl` in the public Postman environment and give faculty the new address.
- Keep the latest `mysqldump` backup (`scripts\backup_db.bat`) and the project folder **on a second laptop**, so it can be restored there in minutes (`mysql -u shelf -p shelfwatch < backups\shelfwatch_<date>_<time>.sql`).

On macOS and Linux the `.bat` scripts do not apply. Start the server with the command below. The API reads `TEST_DATABASE_URL` only from the shell environment, never from `.env`; the empty value makes sure a variable exported earlier in that shell cannot move it to SQLite, so it uses the MySQL `DATABASE_URL` from `.env`.

```bash
TEST_DATABASE_URL= venv/bin/python -m uvicorn api.main:app --host 127.0.0.1 --port 8000
```

## Troubleshooting

### Windows

**`python` is the wrong version, opens the Microsoft Store, or is not found.** Ask the Python launcher for 3.11:

```powershell
py -0                      # lists the installed versions
py -3.11 --version
py -3.11 -m venv venv
```

If 3.11 is not listed, install the 64-bit installer from python.org (or `winget install Python.Python.3.11`) and open a new terminal.

**"running scripts is disabled on this system"** (PowerShell execution policy). Run the script with a one-off bypass:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

To allow `venv\Scripts\Activate.ps1` for your user account: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. Activation is optional; `venv\Scripts\python.exe` works without it.

**LightGBM or pyarrow fails to install** (pip tries to build from source, mentions CMake or a C++ compiler). This usually means there is no ready-made wheel for that interpreter.

1. Check that the venv uses 64-bit Python 3.11: `venv\Scripts\python.exe -c "import sys, platform; print(sys.version, platform.architecture()[0])"`.
2. Upgrade pip, then accept wheels only:

```powershell
venv\Scripts\python.exe -m pip install --upgrade pip
venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
```

**LightGBM or pyarrow installs but `import` fails with "DLL load failed".** Install the Microsoft Visual C++ Redistributable (x64), then open a new terminal.

**The setup script says `venv\` uses another version or is broken.** Rename or delete the `venv` folder yourself, then run the script again. A venv cannot be copied between computers or operating systems.

### macOS / Linux

If `import lightgbm` fails because of a missing OpenMP library, install it: `brew install libomp` (macOS) or `sudo apt install libgomp1` (Debian, Ubuntu). If creating the venv fails on Debian or Ubuntu, install `python3.11-venv`.

## Running Tests

Run the contract schema tests (checks `data/mock/` and `data/processed/` when present):

```bash
pytest tests/test_contracts.py -q
```

Run the full test suite:

```bash
pytest -q
```

## Repository Layout

```text
ShelfWatch/
├── PROJECT_CONTEXT.md
├── CONTRACTS.md
├── GEMINI.md
├── README.md
├── requirements.txt
├── api/                  # FastAPI service (main.py, schemas.py)
├── dashboard/            # Plain HTML/CSS/JS dashboard
│   ├── css/
│   ├── js/
│   └── prototype/
├── data/
│   ├── raw/              # Raw UCI Online Retail.xlsx (gitignored)
│   ├── processed/        # Pipeline outputs (C1–C4)
│   └── mock/             # Deterministic Day-1 mock files (C1–C4, C7)
├── docs/                 # SRS and workflow prompts
├── models/               # Serialized model, feature_list.json, config.json (C5)
├── notebooks/            # EDA, modeling, error analysis, sensitivity
├── scripts/
│   ├── setup.ps1         # First-time setup (Windows)
│   ├── setup.sh          # First-time setup (macOS / Linux)
│   ├── doctor.py         # Machine and server checks
│   └── make_mocks.py     # Deterministic mock data generator
├── src/                  # Core Python modules (data_prep, features, train, risk_engine)
└── tests/                # Pytest unit, leakage, API, and contract tests
    └── test_contracts.py
```

