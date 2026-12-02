# Message to the team, before the merge

Hi all,

The `redesign` branch is ready to merge into `main`. Please read this first, pull it, run it, and tell me what you do not agree with. Nothing marked "needs your agreement" has been ratified yet.

## What changed since main (CR-005 to CR-021)

The full text is in `CHANGE_REQUESTS.md`. Two lines each:

- **CR-005** New "Stockroom v2" design system for all five pages, with a size guideline for the dashboard.
  The SRS Section 8.4 still lists the first design's tokens.
- **CR-006** `GET /api/model-info` now also returns `data_to` and `forecast_week`.
  The dashboard shows them.
- **CR-007** Proposed only: `POST /api/predict` should return `forecast_lead_time`.
  Nothing is built.
- **CR-008** What-if on Home compares with the default settings, not with "no delay".
  The dashboard does this; the API `baseline` object is only proposed.
- **CR-009** Product intelligence also reads `GET /api/forecast/{product_id}`.
  The dashboard does this; the SRS page table still needs the line.
- **CR-010** Design rules clarified in the final audit (they are in `dashboard/DESIGN.md`).
  Please confirm them.
- **CR-011** Python 3.11 only. The setup scripts, `scripts/doctor.py` and the README say so; some older documents still allow 3.10.
- **CR-012** `POST /api/predict/custom` answers HTTP 503 when a quantile model is missing.
  The API and dashboard handle it; the contracts and SRS do not list it yet.
- **CR-013** Accessibility and motion changes in the dashboard (stop button, shapes as well as colours, clear loading and error states).
  Done in the dashboard.
- **CR-014** SRS wording about the API key: only write requests carry `X-API-Key`; reads send none.
  The SRS text is corrected; no code changed.
- **CR-015** Approving a plan creates Approved purchase orders, and orders show their `plan_id`.
  API and dashboard are done; editing plan lines is an agreed gap.
- **CR-016** Fold scores of individual tuning trials are not saved (known gap).
  Nothing is changed; the requirement FR-M-16 is not met for fold scores.
- **CR-017** Feature importance now describes the served model.
  The `feature_importance` table needs the MySQL reload.
- **CR-018** The served forecast is the blend, and the p10 to p90 range stretches to include it.
  Code and data are done; the MySQL reload is needed.
- **CR-019** The backtest runs on the served blend instead of a randomly picked model.
  Code and data are done; the analysis screens need the MySQL reload.
- **CR-020** `/api/model-info` says "not available" instead of showing made-up values.
  Code is done.
- **CR-021** `/api/health` reports `database.driver` (`mysql` or `sqlite`) and is `degraded` on an empty SQLite.
  Code is done, and the start script hazard below is fixed.

Also CR-003 (before CR-005): early December 2010 now completes the last-year window for late weeks.
Code and data are done; the MySQL reload is needed.

## Size limits for the dashboard

- At most **600,000 bytes raw** and **175,000 bytes gzip**.
- Measure only with `venv\Scripts\python.exe scripts\dashboard_size.py`, run in the project venv (Python 3.11). Numbers from any other tool or Python do not count.

## Python 3.11 venv

Python 3.11 only (CR-011). From the project root:

```
py -3.11 -m venv venv
venv\Scripts\python.exe -m pip install -r requirements.txt
venv\Scripts\python.exe -m pytest -q
```

## MySQL setup

1. Start the MySQL 8 service (Windows Services, `MySQL80`). Copy `.env.example` to `.env` and set your own `DATABASE_URL` and `API_KEY`. Never commit `.env`.
2. If your database was created before the latest schema, add the index once: `mysql -u shelf -p shelfwatch < sql/add_index_pbw_product_week.sql`
3. Load the data: `venv\Scripts\python.exe scripts\load_mysql.py`
4. Reset the demo stock and orders: `venv\Scripts\python.exe scripts\reset_demo.py` (this empties orders, plans, stock, prediction log and API log, then reseeds 5 stock rows and 4 orders).
5. **Restart the API after `reset_demo.py`**, then check with `venv\Scripts\python.exe scripts\doctor.py` that it ends with "All checks passed."

Take a backup first if you care about the current data: `scripts\backup_db.bat`.

## The TEST_DATABASE_URL hazard

- If `TEST_DATABASE_URL` is in the environment of the shell that starts the API, the API uses that database (in-memory SQLite) instead of MySQL. It then holds no forecast data and saves nothing to MySQL. `/api/health` shows `"driver": "sqlite"` and status `degraded`.
- Since this branch, the API ignores a `TEST_DATABASE_URL` line in `.env`, and `scripts\start_server.bat` clears the variable. Tests set it themselves.
- So: leave it out of `.env`, do not export it in your shell, and always check that `/api/health` says `"driver": "mysql"`.

## API key rule

Only write requests carry `X-API-Key` (`PUT`, `DELETE` and `PATCH` on inventory and orders, `POST` on orders and plans). Reads send no key and are open. The key is typed into the key box on the Inventory page and kept only for that browser tab. `dashboard/config.js` holds the placeholder `YOUR_API_KEY`, never a real key. The key protects the write endpoints against casual misuse only.

## Needs your agreement

Please reply for each: agree, or what you want changed.

- **CR-014** (API key wording in the SRS)
- **CR-003** (completed last-year window)
- **CR-015** (approving a plan creates orders; plan line editing stays a gap)
- **CR-018** (the forecast is the blend; the range stretches to include it)
- **CR-019** (the backtest runs on the served blend)
- **CR-020** (model-info says "not available")
- **CR-021** (health reports the database driver; lamp wording for the SQLite case is open)

## Pull and run (Windows, from the project root)

```
git fetch origin
git checkout redesign
git pull
py -3.11 -m venv venv
venv\Scripts\python.exe -m pip install -r requirements.txt
venv\Scripts\python.exe -m pytest -q
venv\Scripts\python.exe scripts\load_mysql.py
venv\Scripts\python.exe scripts\reset_demo.py
scripts\start_server.bat
```

Then, in a second terminal:

```
venv\Scripts\python.exe scripts\doctor.py
venv\Scripts\python.exe scripts\dashboard_size.py
```

Open `http://127.0.0.1:8000/` and check the lamp in the footer says "Live" (the API serves the pages, so they use the same address and need no `ALLOWED_ORIGINS`). A page with `?api=mock` on the address shows "Mock data" and the 30 sample products (a file opened by double-click is also mock, but browsers block the sample files there); `?api=live` forces live and `?api=auto` goes back to the automatic choice.
