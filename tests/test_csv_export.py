"""Task B2: formula cells are defused in every CSV export (FR-W-4).

The API has one export, GET /api/plans/{id}/export.
"""

from __future__ import annotations

import csv
import io
import os

import pytest
from fastapi.testclient import TestClient

from api.crud_plans import EXPORT_COLUMNS, rows_to_csv
from api.csv_export import defuse
from api.main import app, data_store
from api.models import PurchaseOrder
from api.db import SessionLocal
from tests.test_api_plans import _wipe_plans

HEADERS = {"X-API-Key": os.environ["API_KEY"]}

DANGEROUS = [
    '=HYPERLINK("http://example.com","click")',
    "+1+1",
    "-2+3",
    "@SUM(A1:A9)",
    "\t=1+1",
    "\r=1+1",
]
NORMAL = ["WHITE HANGING HEART T-LIGHT HOLDER", "85123A", "SET = 6", "a+b@c", " =1", "'quoted'", ""]
AWKWARD = [
    "RED, WHITE AND BLUE",
    'THE "BIG" ONE',
    'BOX, 12" WIDE',
    "line one\nline two",
    "line one\rline two",
    "line one\r\nline two",
]
TEXT_COLUMNS = ["product_id", "description", "status"]


def _row(**changes) -> dict:
    return {"id": 1, "product_id": "85123A", "description": "MUG", "quantity": 12, "status": "Draft", **changes}


def _parse(body: str) -> list:
    # newline="" keeps carriage returns inside quoted fields as they were written.
    return list(csv.reader(io.StringIO(body, newline="")))


@pytest.mark.parametrize("text", DANGEROUS)
def test_defuse_prefixes_formula_text(text):
    assert defuse(text) == "'" + text


@pytest.mark.parametrize("value", NORMAL + [5, -5, -2.5, 0, None])
def test_defuse_leaves_other_values_alone(value):
    result = defuse(value)
    assert result == value and type(result) is type(value)


@pytest.mark.parametrize("column", TEXT_COLUMNS)
@pytest.mark.parametrize("text", DANGEROUS)
def test_plan_export_defuses_every_text_column(column, text):
    header, row = _parse(rows_to_csv([_row(**{column: text})]))
    assert header == EXPORT_COLUMNS
    expected = {c: str(_row()[c]) for c in EXPORT_COLUMNS}
    expected[column] = "'" + text
    assert dict(zip(header, row)) == expected


@pytest.mark.parametrize("quantity", [12, 0, -5])
def test_plan_export_writes_numbers_bare(quantity):
    body = rows_to_csv([_row(quantity=quantity)])
    assert body == f"product_id,description,quantity,status\n85123A,MUG,{quantity},Draft\n"


def test_plan_export_leaves_normal_text_and_missing_description():
    rows = [_row(description=text) for text in NORMAL + [None]]
    parsed = _parse(rows_to_csv(rows))
    assert [r[1] for r in parsed[1:]] == NORMAL + [""]


@pytest.mark.parametrize("text", AWKWARD)
@pytest.mark.parametrize("prefix", ["", "=", "\r"])
def test_plan_export_escaping_round_trips(prefix, text):
    value = prefix + text
    parsed = _parse(rows_to_csv([_row(description=value), _row()]))
    assert len(parsed) == 3 and all(len(r) == len(EXPORT_COLUMNS) for r in parsed)
    assert parsed[1] == ["85123A", ("'" if prefix else "") + value, "12", "Draft"]
    assert parsed[2] == ["85123A", "MUG", "12", "Draft"]


def test_plan_export_quotes_are_doubled():
    body = rows_to_csv([_row(description='=A1,"x"')])
    assert body.splitlines()[1] == '85123A,"\'=A1,""x""",12,Draft'


@pytest.fixture
def client():
    with TestClient(app) as tc:
        _wipe_plans()
        yield tc
        _wipe_plans()


def test_export_endpoint_defuses_draft_and_approved_plans(client, monkeypatch):
    r = client.post("/api/plans/generate", headers=HEADERS)
    assert r.status_code == 201, r.text
    plan = r.json()
    assert plan["orders"]
    texts = {
        line["product_id"]: DANGEROUS[i % len(DANGEROUS)] + ', "x"'
        for i, line in enumerate(plan["orders"])
    }
    monkeypatch.setattr(
        data_store, "products", [{"product_id": p, "description": d} for p, d in texts.items()]
    )
    expected = sorted(
        [line["product_id"], "'" + texts[line["product_id"]], str(line["quantity"])]
        for line in plan["orders"]
    )

    def export(status: str) -> None:
        r = client.get(f"/api/plans/{plan['id']}/export")
        assert r.status_code == 200
        rows = _parse(r.text)
        assert rows[0] == EXPORT_COLUMNS
        assert sorted(row[:3] for row in rows[1:]) == expected
        assert {row[3] for row in rows[1:]} == {status}

    export("Draft")
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    s = SessionLocal()
    try:
        assert s.query(PurchaseOrder).filter_by(plan_id=plan["id"]).count() == len(expected)
    finally:
        s.close()
    export("Approved")
