"""scripts/doctor.py - pre-flight check for the Shelfwatch deployment (SRS 11.4, 11.7).

Usage: venv\\Scripts\\python.exe scripts\\doctor.py [--base-url http://127.0.0.1:8000]
       (macOS/Linux: venv/bin/python scripts/doctor.py)
       Add --versions-only to print the OS, Python and library versions and stop.
Exit code 0 when every check passes, 1 otherwise. The API key and DB password are never printed.
"""
from __future__ import annotations

import argparse
import json
import platform
import re
import sys
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAILS: list[str] = []
WARNS: list[str] = []  # printed where found and again in the summary; a warning never fails the run

# Tables the system fills at run time; they may legitimately be empty.
RUNTIME_TABLES = {
    "inventory_levels", "replenishment_plans", "plan_lines", "purchase_orders", "prediction_log", "api_logs",
}
# Every models/ file the API needs at start-up or to give a prediction range.
MODEL_FILES = [
    "best_model.joblib", "q10.joblib", "q90.joblib", "config.json", "feature_list.json",
    "tuned_params.json", "ablation.json", "interval_coverage.json",
]
INVENTORY_HINT = (
    r"Inventory is empty. To load the demo inventory run: venv\Scripts\python.exe scripts\reset_demo.py "
    "(macOS/Linux: venv/bin/python scripts/reset_demo.py). It also clears all stock, plans, orders and logs."
)


def ok(msg: str) -> None:
    print(f"[ OK ] {msg}")


def fail(msg: str) -> None:
    FAILS.append(msg)
    print(f"[FAIL] {msg}")


def warn(msg: str) -> None:
    WARNS.append(msg)
    print(f"[WARN] {msg}")


TEST_DATABASE_URL_WARNING = (
    "TEST_DATABASE_URL is set in .env. The API ignores that line (api/db.py reads TEST_DATABASE_URL only from "
    "the environment of the shell that starts it), but a test run or a shell that exports it would use that database "
    "(SQLite) instead of MySQL: no forecast data is loaded and nothing is saved to MySQL, and /health reports "
    "driver 'sqlite' with status 'degraded'. Remove the line from .env to avoid the mix-up."
)


# Files the API loads at start-up (api/main.py) plus the inputs of the feature pipeline.
PROCESSED_FILES = [
    "weekly_demand.parquet", "next_week_forecast.csv", "metrics.csv", "predictions.csv",
    "error_analysis.csv", "product_intelligence.csv", "basket_pairs.csv", "closed_weeks.csv",
    "calendar_weekly.csv", "prior_year_weekly.parquet", "enrichment_weekly.parquet",
    "product_segments.csv",
]
# Either form of the primary UCI file is enough.
RAW_FILES = ["Online Retail.xlsx", "Online Retail.parquet"]


def print_os() -> None:
    """Print the operating system and machine type."""
    print(f"OS: {platform.platform()} ({platform.machine()})")


def read_pins() -> list[tuple[str, str, str | None]]:
    """Return (name, required version, installed version or None) per pin in requirements.txt."""
    pins = []
    for line in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines():
        m = re.match(r"^([A-Za-z0-9_.\-]+)==(\S+)$", line.strip())
        if not m:
            continue
        name, want = m.groups()
        try:
            have = metadata.version(name)
        except metadata.PackageNotFoundError:
            have = None
        pins.append((name, want, have))
    return pins


def print_versions() -> None:
    """Print installed against required versions for every pinned library."""
    print(f"{'Library':<16}{'Installed':<14}Required")
    for name, want, have in read_pins():
        print(f"{name:<16}{have or 'missing':<14}{want}")


def check_python() -> None:
    """Pass only on Python 3.11."""
    v = sys.version_info
    if (v.major, v.minor) == (3, 11):
        ok(f"Python {v.major}.{v.minor}.{v.micro}")
    else:
        fail(f"Python {v.major}.{v.minor}.{v.micro} found; install Python 3.11 and run with the "
             "venv python (scripts/setup.ps1 or scripts/setup.sh). Only 3.11 is supported: the "
             "pinned shap and holidays need 3.11 or newer, and no other version is tested.")


def check_packages() -> None:
    """Fail when any pinned package is missing or has another version."""
    bad = []
    pins = read_pins()
    n = len(pins)
    for name, want, have in pins:
        if have is None:
            bad.append(f"{name} missing (need {want})")
        elif have != want:
            bad.append(f"{name} {have} installed, need {want}")
    if bad:
        fail("Pinned packages differ: " + "; ".join(bad))
    else:
        ok(f"{n} pinned packages match requirements.txt")


def load_env() -> dict:
    try:
        from dotenv import dotenv_values
    except ImportError:
        fail(".env not checked: python-dotenv is not installed (pip install -r requirements.txt)")
        return {}
    path = ROOT / ".env"
    if not path.is_file():
        fail(".env not found (copy .env.example to .env)")
        return {}
    env = dotenv_values(path)
    ok(".env present")
    key = (env.get("API_KEY") or "").strip()
    if not key or key == "YOUR_API_KEY":
        fail("API_KEY is not set in .env (or still the placeholder)")
    else:
        ok(f"API_KEY set ({len(key)} characters)")
    if not env.get("DATABASE_URL"):
        fail("DATABASE_URL is not set in .env")
    elif not env["DATABASE_URL"].startswith("mysql"):
        fail("DATABASE_URL is not a MySQL URL")
    if env.get("TEST_DATABASE_URL"):
        warn(TEST_DATABASE_URL_WARNING)
    return env


def check_mysql(env: dict) -> None:
    url = env.get("DATABASE_URL")
    if not url or not url.startswith("mysql"):
        return
    try:
        from sqlalchemy import create_engine, text
    except ImportError:
        fail("MySQL not checked: SQLAlchemy is not installed (pip install -r requirements.txt)")
        return
    try:
        eng = create_engine(url, pool_pre_ping=True)
        conn = eng.connect()
    except Exception as exc:  # the message can contain the URL; print only the type
        fail(f"MySQL not reachable ({type(exc).__name__}). Is the MySQL80 service running "
             "and the .env login correct?")
        return
    ok("MySQL reachable")

    schema = (ROOT / "sql" / "schema.sql").read_text(encoding="utf-8")
    tables = re.findall(r"CREATE TABLE IF NOT EXISTS\s+(\w+)", schema)
    missing, empty = [], []
    with conn:
        existing = {r[0] for r in conn.execute(text("SHOW TABLES"))}
        for t in tables:
            if t not in existing:
                missing.append(t)
                continue
            n = conn.execute(text(f"SELECT COUNT(*) FROM `{t}`")).scalar()
            if n == 0 and t not in RUNTIME_TABLES:
                empty.append(t)
            if n == 0 and t == "inventory_levels":
                print(f"[HINT] {INVENTORY_HINT}")
        if missing:
            fail("Tables missing: " + ", ".join(missing) + " (run scripts\\load_mysql.py)")
        if empty:
            fail("Tables empty but should have rows: " + ", ".join(empty)
                 + " (run scripts\\load_mysql.py)")
        if not missing and not empty:
            ok(f"All {len(tables)} tables of sql/schema.sql exist; "
               f"{len(tables) - len(RUNTIME_TABLES)} data tables have rows")
        if "next_week_forecast" in existing:
            n = conn.execute(text("SELECT COUNT(DISTINCT product_id) FROM next_week_forecast")).scalar()
            if n == 100:
                ok("100 products have a next_week_forecast row")
            else:
                fail(f"{n} products have a next_week_forecast row; expected 100")


def _has_content(path: Path) -> bool:
    return path.is_file() and path.stat().st_size > 0


def check_raw_file() -> None:
    """Check that the primary raw UCI file is present."""
    found = [f for f in RAW_FILES if _has_content(ROOT / "data" / "raw" / f)]
    if found:
        ok("Raw file present in data/raw/: " + ", ".join(found))
    else:
        fail("Raw file missing: put 'Online Retail.xlsx' (UCI Online Retail, id 352) in data/raw/. "
             "It is not committed to Git.")


def check_processed() -> None:
    """Check that the processed tables exist and are not empty."""
    pdir = ROOT / "data" / "processed"
    bad = [f for f in PROCESSED_FILES if not _has_content(pdir / f)]
    if bad:
        fail("data/processed/ tables missing or empty: " + ", ".join(bad)
             + " (restore them from Git or rerun the pipeline)")
    else:
        ok(f"{len(PROCESSED_FILES)} processed tables present in data/processed/")


def check_models() -> None:
    mdir = ROOT / "models"
    miss = [f for f in MODEL_FILES if not _has_content(mdir / f)]
    if miss:
        fail("models/ files missing or empty: " + ", ".join(miss))
    else:
        ok("models/ files present: " + ", ".join(MODEL_FILES))
    try:
        cfg = json.loads((mdir / "config.json").read_text(encoding="utf-8"))
        ok(f"Served model (models/config.json): {cfg['model_name']}")
    except Exception as exc:
        fail(f"models/config.json unreadable ({type(exc).__name__})")


def check_health(base: str) -> None:
    try:
        import httpx
    except ImportError:
        fail("Server not checked: httpx is not installed (pip install -r requirements.txt)")
        return
    try:
        r = httpx.get(base.rstrip("/") + "/health", timeout=5,
                      headers={"ngrok-skip-browser-warning": "true"})
    except Exception as exc:
        fail(f"GET {base}/health unreachable ({type(exc).__name__}); start scripts\\start_server.bat")
        return
    try:
        body = r.json()
    except Exception:
        body = {}
    database = body.get("database") if isinstance(body.get("database"), dict) else {}
    driver = database.get("driver")
    if r.status_code == 200 and body.get("status") == "ok":
        ok(f"GET {base}/health -> ok (database: {driver or 'unknown'})")
    else:
        why = (" The API is running on SQLite, not MySQL: clear TEST_DATABASE_URL in the shell that started it (or set DATABASE_URL in .env) and restart the API."
               if driver == "sqlite" else "")
        fail(f"GET {base}/health -> HTTP {r.status_code}, status={body.get('status')!r}, database={driver!r}.{why}")


def passes(check, *args) -> bool:
    """Run one check and report whether it added no failure."""
    before = len(FAILS)
    check(*args)
    return len(FAILS) == before


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--base-url", default="http://127.0.0.1:8000")
    ap.add_argument("--versions-only", action="store_true",
                    help="print OS, Python and library versions, then stop")
    args = ap.parse_args(argv)
    print_os()
    check_python()
    print_versions()
    check_packages()
    if args.versions_only:
        return 1 if FAILS else 0
    env = load_env()
    raw_ok = passes(check_raw_file)
    processed_ok = passes(check_processed)
    # check_mysql returns silently without a MySQL URL, so that case is a FAIL here.
    has_url = (env.get("DATABASE_URL") or "").startswith("mysql")
    database_ok = passes(check_mysql, env) and has_url
    models_ok = passes(check_models)
    check_health(args.base_url)
    print()
    print("Summary")
    for label, good in (("Raw file", raw_ok), ("Processed tables", processed_ok),
                        ("Model files", models_ok), ("Database", database_ok)):
        print(f"  {'PASS' if good else 'FAIL'}  {label}")
    print()
    if WARNS:
        print("Warnings")
        for message in WARNS:
            print(f"  [WARN] {message}")
        print()
    if FAILS:
        print(f"{len(FAILS)} check(s) FAILED.")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
