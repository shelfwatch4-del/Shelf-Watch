"""api/clock.py - the one server clock for every stored timestamp.

created_at, updated_at and approved_at all read the database's own clock (CURRENT_TIMESTAMP),
so they agree with each other on any server and time zone. Do not stamp a row with a Python
clock (utcnow(), datetime.now()): it can differ from the database clock by hours. A test
(tests/test_api_plans.py) fails if one is added to the api package.
"""

from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.sql.functions import Function


def server_now() -> Function:
    """SQL expression for the database clock, used as a column default and in UPDATE statements."""
    return func.now()
