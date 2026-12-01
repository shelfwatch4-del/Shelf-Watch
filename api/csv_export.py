"""api/csv_export.py - CSV writing for every API export (Task B2, FR-W-4).

A spreadsheet reads a cell starting with =, +, -, @, tab or carriage return as a formula.
Such a text cell gets a leading apostrophe, the same rule as csvCell in the dashboard.
Numbers are never altered. Every CSV export must be written with rows_to_csv.
"""

from __future__ import annotations

import csv
import io
from typing import Any, Mapping, Sequence

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def defuse(value: Any) -> Any:
    """Prefix an apostrophe to text a spreadsheet would read as a formula."""
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return "'" + value
    return value


def rows_to_csv(columns: Sequence[str], rows: Sequence[Mapping[str, Any]]) -> str:
    """Header plus one line per row. Keys not in `columns` are dropped; None is an empty field."""
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=columns, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({key: defuse(value) for key, value in row.items()})
    return buf.getvalue()
