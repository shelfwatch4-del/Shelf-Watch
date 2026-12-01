"""scripts/dashboard_size.py - measure the shipped dashboard (SRS NFR-12, dashboard/DESIGN.md section 13).

Usage: venv\\Scripts\\python.exe scripts\\dashboard_size.py [folder]
       (macOS/Linux: venv/bin/python scripts/dashboard_size.py)
Counts the HTML, CSS and JavaScript (config.js included) under dashboard/, without design-kit.html, tests/,
prototype/, fonts/ and mock/. Sizes are bytes with LF line endings, and gzip is the sum of the files compressed
one by one at level 9. 1 KB = 1,000 bytes.
Exit code 0 within both limits, 1 when either is exceeded, 2 when there is nothing to measure.
"""
from __future__ import annotations

import argparse
import gzip
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

RAW_LIMIT = 600_000
GZIP_LIMIT = 175_000

SUFFIXES = {".html", ".css", ".js"}
EXCLUDED_DIRS = {"tests", "prototype", "fonts", "mock"}  # directly under the dashboard folder
EXCLUDED_FILES = {"design-kit.html"}


def measure(folder: Path) -> list[tuple[str, int, int]]:
    """Return (relative path, raw bytes, gzip bytes) for every counted file, sorted by path."""
    rows = []
    for path in folder.rglob("*"):
        rel = path.relative_to(folder)
        if not path.is_file() or path.suffix.lower() not in SUFFIXES:
            continue
        if rel.as_posix() in EXCLUDED_FILES or (len(rel.parts) > 1 and rel.parts[0] in EXCLUDED_DIRS):
            continue
        data = path.read_bytes().replace(b"\r\n", b"\n")
        rows.append((rel.as_posix(), len(data), len(gzip.compress(data, compresslevel=9, mtime=0))))
    return sorted(rows)


def totals(rows: list[tuple[str, int, int]]) -> tuple[int, int]:
    """Return the raw and gzip sums."""
    return sum(r[1] for r in rows), sum(r[2] for r in rows)


def warn_if_other_python() -> None:
    """Warn when this interpreter may compress differently from the project's Python 3.11."""
    version = ".".join(str(n) for n in sys.version_info[:3])
    if tuple(sys.version_info[:2]) != (3, 11) or "zlib-ng" in zlib.ZLIB_VERSION.lower():
        print(f"WARNING: Python {version} with zlib {zlib.ZLIB_VERSION}: the gzip size can differ from the "
              "project's figures. Use Python 3.11 from the project's venv.", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Measure the shipped dashboard against its size guideline.")
    parser.add_argument("folder", nargs="?", type=Path, default=ROOT / "dashboard")
    folder = parser.parse_args(argv).folder

    warn_if_other_python()
    rows = measure(folder)
    if not rows:
        print(f"No HTML, CSS or JavaScript files to measure in {folder}", file=sys.stderr)
        return 2

    width = max(len("Total"), *(len(r[0]) for r in rows))
    print(f"{'File':<{width}}  {'Raw':>9}  {'Gzip':>9}")
    for name, raw, packed in rows:
        print(f"{name:<{width}}  {raw:>9,}  {packed:>9,}")
    raw_total, gzip_total = totals(rows)
    print(f"{'Total':<{width}}  {raw_total:>9,}  {gzip_total:>9,}")
    print(f"\n{len(rows)} files, bytes with LF line endings (1 KB = 1,000 bytes)")

    over = False
    for label, total, limit in [("Raw", raw_total, RAW_LIMIT), ("Gzip", gzip_total, GZIP_LIMIT)]:
        exceeded = total > limit
        over = over or exceeded
        print(f"{label + ':':<6}{total:>9,} of {limit:,}, headroom {limit - total:,}{'  OVER' if exceeded else ''}")
    return 1 if over else 0


if __name__ == "__main__":
    sys.exit(main())
