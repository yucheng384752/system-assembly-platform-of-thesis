"""產品追溯的前綴比對只比對字面（補掃第 8 項）。需要組裝後的後端。

product_id 本身就含底線。前綴比對若不跳脫，底線與百分號會被資料庫當成萬用字元：別的產品會被當成
同一個產品追溯出來，或因為比對到多筆而回 500。這裡用真正的處理函式，攔下它送出的前綴查詢，再拿到
記憶體中的 SQLite 上實際執行。
"""
from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api import routes_traceability as trace
from app.models.p3_item_v2 import P3ItemV2
from app.models.p3_record import P3Record

TENANT = uuid.uuid4()


class Nothing:
    """每個查詢都查無資料，讓處理函式一路走到前綴比對。"""

    def scalar_one_or_none(self):
        return None

    def scalars(self):
        return self

    def all(self):
        return []

    def first(self):
        return None


class Recorder:
    def __init__(self):
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)
        return Nothing()


def prefix_statement(product_id):
    db = Recorder()

    async def no_legacy(_db):
        return False

    with patch.object(trace, "_legacy_fallback_enabled", no_legacy):
        with pytest.raises(HTTPException):
            asyncio.run(trace.trace_by_product_id(product_id, db=db, current_tenant=SimpleNamespace(id=TENANT)))
    found = [s for s in db.statements if " LIKE " in str(s).upper()]
    assert len(found) == 1
    return found[0]


@pytest.fixture
def session():
    engine = create_engine("sqlite://")
    P3Record.__table__.create(engine)
    P3ItemV2.__table__.create(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def record(session, product_id, n):
    session.add(P3Record(tenant_id=TENANT, lot_no_raw=f"990101{n}_01", lot_no_norm=990101001 + n,
                         production_date_yyyymmdd=20990103, machine_no="P91", mold_no="M-701", product_id=product_id,
                         extras={}))
    session.commit()


def matched(session, product_id):
    return sorted(row.product_id for row in session.execute(prefix_statement(product_id)).scalars().all())


def test_an_underscore_in_the_product_id_matches_only_an_underscore(session):
    record(session, "20990103_P91_M-701_301_1", 1)
    record(session, "20990103XP91_M-701_301_1", 2)   # 別的產品：只有把底線當萬用字元時才會被比對到
    assert matched(session, "20990103_P91_M-701_301_9") == ["20990103_P91_M-701_301_1"]


def test_a_percent_sign_typed_by_the_caller_does_not_match_every_product(session):
    record(session, "20990103_P91_M-701_301_1", 1)
    record(session, "20990104_P92_M-702_302_1", 2)
    assert matched(session, "%_%_%_%_x") == []
