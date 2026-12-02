"""Task B19: weekly replenishment plan workflow (/api/plans)."""

from __future__ import annotations

import csv
import io
import math
import os
import threading
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from api.crud_orders import ConflictError
from api.crud_plans import create_draft_plan, get_plan, update_plan_status
from api.db import SessionLocal, init_db
from api.main import _invalidate_risk_cache, app
from api.models import InventoryLevel, PlanLine, PurchaseOrder, ReplenishmentPlan

HEADERS = {"X-API-Key": os.environ["API_KEY"]}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as tc:
        yield tc


def _wipe_plans() -> None:
    s = SessionLocal()
    try:
        s.query(PurchaseOrder).filter(PurchaseOrder.plan_id.isnot(None)).delete()
        s.query(PlanLine).delete()
        s.query(ReplenishmentPlan).delete()
        s.commit()
    finally:
        s.close()
    _invalidate_risk_cache()


@pytest.fixture(autouse=True)
def clean_plans(client):
    _wipe_plans()
    yield
    _wipe_plans()


RISK_RANK = {"LOW": 1, "MEDIUM": 2, "HIGH": 3}


def _risk_item(client, pid: str) -> dict:
    items = client.post("/api/risk", json={}).json()["items"]
    return next(i for i in items if i["product_id"] == pid)


def _generate(client) -> dict:
    r = client.post("/api/plans/generate", headers=HEADERS)
    assert r.status_code == 201, r.text
    return r.json()


def _plan_orders(plan_id: int) -> list:
    s = SessionLocal()
    try:
        return s.query(PurchaseOrder).filter(PurchaseOrder.plan_id == plan_id).all()
    finally:
        s.close()


def test_generate_builds_draft_from_risk(client):
    plan = _generate(client)
    assert plan["status"] == "Draft"
    assert plan["orders"], "expected at least one ORDER_NOW/ORDER_SOON line"
    risk = {i["product_id"]: i for i in client.post("/api/risk", json={}).json()["items"]}
    for line in plan["orders"]:
        item = risk[line["product_id"]]
        assert item["action"] in ("ORDER_NOW", "ORDER_SOON")
        assert line["quantity"] > 0
        assert line["status"] == "Draft"
    wanted = {
        pid for pid, i in risk.items()
        if i["action"] in ("ORDER_NOW", "ORDER_SOON") and i["recommended_order_qty"] > 0
    }
    assert {l["product_id"] for l in plan["orders"]} == wanted
    assert _plan_orders(plan["id"]) == []  # Draft creates no purchase orders


def test_generate_requires_api_key(client):
    assert client.post("/api/plans/generate").status_code == 401
    assert client.patch("/api/plans/1", json={"status": "Approved"}).status_code == 401


def test_duplicate_draft_is_409(client):
    _generate(client)
    r = client.post("/api/plans/generate", headers=HEADERS)
    assert r.status_code == 409
    assert "detail" in r.json()


def test_list_and_get(client):
    plan = _generate(client)
    listing = client.get("/api/plans").json()
    assert [p["id"] for p in listing] == [plan["id"]]
    got = client.get(f"/api/plans/{plan['id']}").json()
    assert got["orders"] == plan["orders"]
    assert client.get("/api/plans/999999").status_code == 404


def test_approve_creates_approved_orders_linked_to_plan(client):
    plan = _generate(client)
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "Approved" and body["approved_at"]
    orders = _plan_orders(plan["id"])
    assert len(orders) == len(plan["orders"])
    assert {o.status for o in orders} == {"Approved"}
    assert {l["status"] for l in body["orders"]} == {"Approved"}
    assert {(o.product_id, o.quantity) for o in orders} == {
        (l["product_id"], l["quantity"]) for l in plan["orders"]
    }
    assert all(l["id"] is not None for l in body["orders"])
    # Approved plan can't be changed again, and a new Draft may now be generated
    assert client.patch(
        f"/api/plans/{plan['id']}", json={"status": "Cancelled"}, headers=HEADERS
    ).status_code == 409
    assert client.post("/api/plans/generate", headers=HEADERS).status_code in (201,)


def _plan_lines(plan_id: int) -> list:
    s = SessionLocal()
    try:
        lines = s.query(PlanLine).filter(PlanLine.plan_id == plan_id).order_by(PlanLine.id).all()
        return [(l.product_id, l.quantity) for l in lines]
    finally:
        s.close()


def test_approve_rolls_back_everything_if_one_order_fails(client):
    plan = _generate(client)
    assert len(plan["orders"]) >= 2, "the failure must come after another order was inserted"
    lines_before = _plan_lines(plan["id"])
    orders_before = client.get("/api/orders").json()
    pid = plan["orders"][0]["product_id"]
    on_order_before = _risk_item(client, pid)["on_order"]
    inserted = []

    def fail_on_second(mapper, connection, target):
        inserted.append(target.product_id)
        if len(inserted) == 2:
            raise RuntimeError("simulated failure while creating an order")

    event.listen(PurchaseOrder, "after_insert", fail_on_second)
    try:
        r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    finally:
        event.remove(PurchaseOrder, "after_insert", fail_on_second)

    assert r.status_code == 500, r.text
    assert len(inserted) == 2
    after = client.get(f"/api/plans/{plan['id']}").json()
    assert after["status"] == "Draft" and after["approved_at"] is None
    assert after["orders"] == plan["orders"]
    assert _plan_orders(plan["id"]) == []
    assert client.get("/api/orders").json() == orders_before
    assert _plan_lines(plan["id"]) == lines_before
    _invalidate_risk_cache()  # read the database again, not the cached result
    assert _risk_item(client, pid)["on_order"] == on_order_before

    # Nothing is stuck: the same plan can be approved afterwards.
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    assert len(_plan_orders(plan["id"])) == len(lines_before)


def test_orders_expose_and_filter_by_plan_id(client):
    first = _generate(client)
    client.patch(f"/api/plans/{first['id']}", json={"status": "Approved"}, headers=HEADERS)
    pid = first["orders"][0]["product_id"]
    # A manual order has no plan, even if the client sends one.
    r = client.post(
        "/api/orders",
        json={"product_id": pid, "quantity": 5, "plan_id": first["id"]},
        headers=HEADERS,
    )
    assert r.status_code == 201, r.text
    manual = r.json()
    try:
        assert manual["plan_id"] is None and manual["status"] == "Pending"

        listed = client.get(f"/api/orders?plan_id={first['id']}").json()
        assert {o["id"] for o in listed} == {l["id"] for l in client.get(
            f"/api/plans/{first['id']}").json()["orders"]}
        assert {o["plan_id"] for o in listed} == {first["id"]}

        everything = {o["id"]: o for o in client.get("/api/orders").json()}
        assert everything[manual["id"]]["plan_id"] is None
        assert everything[listed[0]["id"]]["plan_id"] == first["id"]

        order_id = listed[0]["id"]
        assert client.get(f"/api/orders/{order_id}").json()["plan_id"] == first["id"]
        r = client.patch(f"/api/orders/{order_id}", json={"status": "Cancelled"}, headers=HEADERS)
        assert r.json()["plan_id"] == first["id"]

        base = f"/api/orders?plan_id={first['id']}"
        assert [o["id"] for o in client.get(f"{base}&status=Cancelled").json()] == [order_id]
        assert len(client.get(f"{base}&status=Approved").json()) == len(listed) - 1
        assert client.get(f"{base}&status=Pending").json() == []
        by_product = client.get(f"{base}&product_id={pid}").json()
        assert by_product and {o["product_id"] for o in by_product} == {pid}

        assert client.get("/api/orders?plan_id=999999").json() == []
        assert client.get("/api/orders?plan_id=abc").status_code == 422
    finally:  # clean_plans removes only the orders that belong to a plan
        client.delete(f"/api/orders/{manual['id']}", headers=HEADERS)


def test_cancel_creates_no_orders(client):
    plan = _generate(client)
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Cancelled"}, headers=HEADERS)
    assert r.status_code == 200
    assert r.json()["status"] == "Cancelled"
    assert _plan_orders(plan["id"]) == []
    assert client.patch(
        f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS
    ).status_code == 409


def test_patch_invalid_status_is_422(client):
    plan = _generate(client)
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Received"}, headers=HEADERS)
    assert r.status_code == 422


def test_export_csv_columns(client):
    plan = _generate(client)
    r = client.get(f"/api/plans/{plan['id']}/export")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(r.text)))
    assert rows[0] == ["product_id", "description", "quantity", "status"]
    assert len(rows) == len(plan["orders"]) + 1
    assert client.get("/api/plans/999999/export").status_code == 404


def test_receive_updates_stock_and_source_becomes_user(client):
    plan = _generate(client)
    client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    order = client.get(f"/api/orders?plan_id={plan['id']}&status=Approved").json()[0]
    pid, qty = order["product_id"], order["quantity"]

    s = SessionLocal()
    try:
        before = s.query(InventoryLevel).filter_by(product_id=pid).first()
        before_qty = before.on_hand if before else None
    finally:
        s.close()
    item_before = _risk_item(client, pid)
    if before_qty is None:  # SRS 7.3: the record starts from the simulated stock
        assert item_before["on_hand_source"] == "simulated"
        before_qty = math.floor(item_before["on_hand"] + 0.5)

    # A plan order is already Approved, so it can be received at once.
    r = client.patch(f"/api/orders/{order['id']}", json={"status": "Received"}, headers=HEADERS)
    assert r.status_code == 200, r.text

    s = SessionLocal()
    try:
        after = s.query(InventoryLevel).filter_by(product_id=pid).first()
        assert after.on_hand == before_qty + qty
    finally:
        s.close()

    item = _risk_item(client, pid)
    assert item["on_hand_source"] == "user"
    assert item["on_hand"] == before_qty + qty
    assert RISK_RANK[item["risk_level"]] <= RISK_RANK[item_before["risk_level"]]


def _delete_record(pid: str) -> None:
    s = SessionLocal()
    try:
        s.query(InventoryLevel).filter_by(product_id=pid).delete()
        s.commit()
    finally:
        s.close()
    _invalidate_risk_cache()


def test_receive_without_record_adds_to_the_listed_simulated_stock(client):
    pid, qty = "85123A", 300
    s = SessionLocal()
    try:
        r = s.query(InventoryLevel).filter_by(product_id=pid).first()
        saved = (r.on_hand, r.lead_time_weeks, r.service_level) if r else None
    finally:
        s.close()
    _delete_record(pid)
    order_id = None
    try:
        before = _risk_item(client, pid)
        assert before["on_hand_source"] == "simulated"

        order_id = client.post(
            "/api/orders", json={"product_id": pid, "quantity": qty}, headers=HEADERS
        ).json()["id"]
        for status in ("Approved", "Received"):
            r = client.patch(f"/api/orders/{order_id}", json={"status": status}, headers=HEADERS)
            assert r.status_code == 200, r.text

        after = _risk_item(client, pid)
        print(
            f"\n{pid}: simulated {before['on_hand']} + {qty} = {after['on_hand']}, "
            f"risk {before['risk_level']} -> {after['risk_level']}"
        )
        assert after["on_hand"] == math.floor(before["on_hand"] + 0.5) + qty
        assert RISK_RANK[after["risk_level"]] <= RISK_RANK[before["risk_level"]]
    finally:  # leave the shared test database as it was
        _delete_record(pid)
        s = SessionLocal()
        try:
            s.query(PurchaseOrder).filter_by(id=order_id).delete()
            if saved:
                s.add(InventoryLevel(
                    product_id=pid, on_hand=saved[0], lead_time_weeks=saved[1], service_level=saved[2]
                ))
            s.commit()
        finally:
            s.close()
        _invalidate_risk_cache()


# ---------------------------------------------------------------- two approvals of one plan


def test_approving_twice_creates_the_orders_once(client):
    plan = _generate(client)
    url, body = f"/api/plans/{plan['id']}", {"status": "Approved"}
    first = client.patch(url, json=body, headers=HEADERS)
    second = client.patch(url, json=body, headers=HEADERS)
    assert (first.status_code, second.status_code) == (200, 409), second.text
    assert "from 'Approved' to 'Approved'" in second.text
    assert len(_plan_orders(plan["id"])) == len(plan["orders"])


@pytest.fixture
def file_db(tmp_path):
    """A file database, so that two sessions use two connections as on a server."""
    engine = create_engine(f"sqlite:///{(tmp_path / 'plans.db').as_posix()}", connect_args={"timeout": 30})
    init_db(engine)
    sessions = sessionmaker(bind=engine, autoflush=False)
    with sessions() as s:
        lines = [{"product_id": "A", "quantity": 3}, {"product_id": "B", "quantity": 4}]
        plan_id = create_draft_plan(s, date(2011, 12, 5), lines).id
    yield sessions, plan_id
    engine.dispose()


def _state(sessions, plan_id):
    with sessions() as s:
        plan = get_plan(s, plan_id)
        return plan.status, plan.approved_at is not None, sorted((o.product_id, o.quantity) for o in plan.orders)


@pytest.mark.parametrize(
    "first, second", [("Approved", "Approved"), ("Approved", "Cancelled"), ("Cancelled", "Approved")]
)
def test_a_request_that_read_the_plan_before_it_changed_is_refused(file_db, first, second):
    sessions, plan_id = file_db
    with sessions() as early, sessions() as late:
        seen = [get_plan(early, plan_id), get_plan(late, plan_id)]  # held, so both sessions still say Draft
        assert [p.status for p in seen] == ["Draft", "Draft"]
        update_plan_status(early, plan_id, first)
        with pytest.raises(ConflictError, match=f"from '{first}' to '{second}'"):
            update_plan_status(late, plan_id, second)
    orders = [("A", 3), ("B", 4)] if first == "Approved" else []
    assert _state(sessions, plan_id) == (first, first == "Approved", orders)


def test_two_threads_approving_at_once_create_the_orders_once(file_db):
    sessions, plan_id = file_db
    both_read = threading.Barrier(2, timeout=20)
    results = []

    def approve():
        with sessions() as s:
            try:
                seen = get_plan(s, plan_id)
                assert seen.status == "Draft"
                both_read.wait()
                update_plan_status(s, plan_id, "Approved")
                results.append("approved")
            except ConflictError:
                results.append("refused")
            except Exception as exc:  # reported by the assertion below
                results.append(repr(exc))

    threads = [threading.Thread(target=approve) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert sorted(results) == ["approved", "refused"]
    assert _state(sessions, plan_id) == ("Approved", True, [("A", 3), ("B", 4)])


@pytest.mark.parametrize("status", ["Draft", "Received", ""])
def test_a_draft_plan_can_only_become_approved_or_cancelled(file_db, status):
    sessions, plan_id = file_db
    with sessions() as s:
        with pytest.raises(ConflictError, match=f"from 'Draft' to '{status}'"):
            update_plan_status(s, plan_id, status)
    assert _state(sessions, plan_id) == ("Draft", False, [])


# --- F11 finding 1: approved_at and created_at read the same server clock ---------------------


def test_server_now_is_the_one_clock_for_created_at_and_approved_at():
    """Both come from api.clock.server_now(): the column defaults and the approval stamp."""
    from api import clock

    expr = str(clock.server_now())
    from api.models import Base

    checked = 0
    for table in Base.metadata.sorted_tables:
        for name in ("created_at", "updated_at"):
            col = table.c.get(name)
            if col is not None and col.server_default is not None:
                checked += 1
                assert str(col.server_default.arg) == expr, f"{table.name}.{name} uses another clock"
    assert checked >= 5


def test_approval_stamps_approved_at_with_the_server_clock(client, monkeypatch):
    """The stamp is the server_now() expression, not a Python clock such as utcnow()."""
    from sqlalchemy import literal_column

    from api import clock, crud_plans

    marker = "2031-02-03 04:05:06"
    monkeypatch.setattr(clock, "server_now", lambda: literal_column(f"'{marker}'"))
    monkeypatch.setattr(crud_plans, "server_now", clock.server_now, raising=False)
    plan = _generate(client)
    r = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS)
    assert r.status_code == 200, r.text
    assert r.json()["approved_at"].startswith("2031-02-03T04:05:06"), r.json()["approved_at"]


def test_approved_at_is_not_before_created_at(client):
    plan = _generate(client)
    body = client.patch(f"/api/plans/{plan['id']}", json={"status": "Approved"}, headers=HEADERS).json()
    from datetime import datetime

    created = datetime.fromisoformat(body["created_at"])
    approved = datetime.fromisoformat(body["approved_at"])
    assert approved >= created, (created, approved)
    assert (approved - created).total_seconds() < 60


def test_no_python_wall_clock_in_the_api_package():
    """utcnow() and datetime.now() stamp a different clock than the database defaults do."""
    import pathlib
    import re

    root = pathlib.Path(__file__).resolve().parent.parent / "api"
    hits = [
        f"{p.name}:{n}"
        for p in root.glob("*.py")
        if p.name != "clock.py"  # its docstring names the clocks it replaces
        for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1)
        if re.search(r"\b(utcnow|datetime\.now)\(", line) and not line.lstrip().startswith("#")
    ]
    assert not hits, f"use api.clock.server_now(): {hits}"
