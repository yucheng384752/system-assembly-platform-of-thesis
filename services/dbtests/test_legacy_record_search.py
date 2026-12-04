"""The specification search over the P1/P2/P3 record tables of station-data-link-kit (D247).

Why it matters: the search joins a record to its items and asks for DISTINCT records, so the database must be able to
compare every column of a record, `extras` included. PostgreSQL cannot compare `json` values ("could not identify an
equality operator for type json"), so while `extras` was `json` every search by specification answered 500, however
little data there was. The system these Kits come from had the same fault and only ran with the column altered by hand.
Over HTTP, through the real entry middleware, on PostgreSQL.

Needs a system assembled with query-traceability-kit; skipped, and reported as skipped, without it.
"""
import importlib.util
import unittest
import uuid

from sqlalchemy import text

from app.api import deps
from app.models.core.tenant import Tenant

from test_scopes import HttpCase

if importlib.util.find_spec("app.api.routes_query_records") is None:
    routes_query_records = None
else:
    from app.api import routes_query_records
    from app.models.p2_item_v2 import P2ItemV2
    from app.models.p2_record import P2Record


@unittest.skipIf(routes_query_records is None, "the assembled system has no query-traceability-kit")
class LegacyRecordSearchTests(HttpCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_query_records.router, prefix="/api/v2/query")
        tenant_id = self.tenant_id

        async def this_tenant():
            async with self.Session() as db:
                return await db.get(Tenant, tenant_id)
        self.app.dependency_overrides[deps.get_current_tenant] = this_tenant
        self.admin = await self.headers(self.builtin["admin"])

    async def p2(self, lot_norm, winder, spec):
        async with self.Session() as db:
            record = P2Record(id=uuid.uuid4(), tenant_id=self.tenant_id, lot_no_raw=f"{str(lot_norm)[:7]}_{str(lot_norm)[7:]}",
                              lot_no_norm=lot_norm, winder_number=winder, extras={"note": "kept"})
            db.add(record)
            await db.flush()
            db.add(P2ItemV2(id=uuid.uuid4(), p2_record_id=record.id, tenant_id=self.tenant_id, winder_number=winder,
                            row_data={"format": spec}))
            await db.commit()

    async def test_the_extras_of_the_three_record_tables_can_be_compared(self):
        async with self.Session() as db:
            kinds = dict((await db.execute(text(
                "SELECT table_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() "
                "AND column_name = 'extras' AND table_name IN ('p1_records', 'p2_records', 'p3_records')"))).all())
        self.assertEqual(kinds, {"p1_records": "jsonb", "p2_records": "jsonb", "p3_records": "jsonb"})

    async def test_a_search_by_specification_answers_with_the_matching_record(self):
        await self.p2(990101101, 1, "SYN-A 10")
        await self.p2(990202202, 1, "SYN-B 12")
        found = await self.client.post("/api/v2/query/records/dynamic", headers=self.admin, json={
            "data_type": "P2", "filters": [{"field": "specification", "op": "all_of", "value": ["SYN-A 10"]}]})
        self.assertEqual(found.status_code, 200, found.text)
        body = found.json()
        self.assertEqual((body["total_count"], [record["lot_no"] for record in body["records"]]), (1, ["9901011_01"]))
