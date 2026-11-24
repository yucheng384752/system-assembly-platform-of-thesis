"""The lot search and trace of query-traceability-kit over forms published into tables of their own (D221).

Why it matters: a form made on the screen keeps its records in its own table (D209). A search that reads the older
record table only answers "no data" for every lot uploaded on a new system, and a search that read the form tables
directly would show one unit the records of another. Over HTTP, through the real entry middleware, on PostgreSQL.

Needs a system assembled with query-traceability-kit; skipped, and reported as skipped, without it.
"""
import importlib.util
import secrets
import unittest
import uuid

from app.api import deps, routes_generic_forms
from app.models.core.edit_reason import EditReason
from app.models.core.tenant import Tenant

from test_scopes import HttpCase

# Skipped only when the Kit is not in the assembled system. When it is there, a failure to import it (a missing
# dependency of the route) fails this file instead of hiding behind a skip.
if importlib.util.find_spec("app.api.routes_query_v2") is None:
    routes_query_v2 = None
else:
    from app.api import routes_query_v2


def csv(header, *rows):
    return ("\n".join([header, *rows]) + "\n").encode("utf-8")


@unittest.skipIf(routes_query_v2 is None, "the assembled system has no query-traceability-kit")
class QueryPublishedTests(HttpCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
        self.app.include_router(routes_query_v2.router, prefix="/api/v2/query")
        tenant_id = self.tenant_id

        async def this_tenant():
            async with self.Session() as db:
                return await db.get(Tenant, tenant_id)
        self.app.dependency_overrides[deps.get_current_tenant] = this_tenant
        async with self.Session() as db:
            reason = EditReason(id=uuid.uuid4(), tenant_id=self.tenant_id, code="fix-" + self.tag, label="輸入錯誤", is_active=True)
            db.add(reason)
            await db.commit()
            self.reason = str(reason.id)
        self.admin = await self.headers(self.builtin["admin"])
        work = ("forms.read", "forms.import", "query.read")
        self.alice = await self.headers(await self.role(self.line_a, grants=work))
        self.bob = await self.headers(await self.role(self.line_b, grants=work))

    async def screen_form(self, fields):
        code = "Q" + secrets.token_hex(3)
        created = await self.client.post("/api/forms", headers=self.admin, json={"code": code, "name": "品質抽查"})
        self.assertEqual(created.status_code, 201, created.text)
        saved = await self.client.put(f"/api/forms/{code}/schema", headers=self.admin, json={"fields": fields, "reason_id": self.reason})
        self.assertEqual(saved.status_code, 200, saved.text)
        done = await self.client.post(f"/api/forms/{code}/publish", headers=self.admin)
        self.assertEqual(done.status_code, 200, done.text)
        return code

    async def upload(self, code, headers, content):
        done = await self.client.post(f"/api/forms/{code}/upload", headers=headers, files={"file": ("records.csv", content, "text/csv")})
        self.assertEqual(done.status_code, 200, done.text)

    async def lot(self, headers, lot):
        found = await self.client.get(f"/api/v2/query/lot/{lot}", headers=headers)
        self.assertEqual(found.status_code, 200, found.text)
        return found.json()

    async def test_a_lot_uploaded_to_a_published_form_is_found_with_its_values_and_only_within_the_callers_scopes(self):
        a, b = "A" + self.tag, "B" + self.tag
        code = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                {"name": "qty", "type": "integer", "sourceName": "數量", "label": "數量"},
                                {"name": "made", "type": "date", "sourceName": "日期"}])
        await self.upload(code, self.alice, csv("批號,數量,日期", f"{a},7,2026-11-07"))
        await self.upload(code, self.bob, csv("批號,數量,日期", f"{b},8,2026-11-08"))
        found = await self.lot(self.alice, a)
        self.assertEqual([(card["station_code"], len(card["records"])) for card in found], [(code, 1)])
        record = found[0]["records"][0]
        # Named as the record list names them: the display name where there is one, else the field name.
        self.assertEqual((record["lot_no_raw"], record["data"]), (a, {"lot": a, "數量": 7, "made": "2026-11-07"}))
        self.assertTrue(record["created_at"])
        uuid.UUID(record["id"])
        # The record of another unit is not there for this caller: answered exactly like a lot nobody uploaded.
        self.assertEqual(await self.lot(self.alice, b), [])
        self.assertEqual(await self.lot(self.alice, "nobody-" + self.tag), [])
        self.assertEqual([card["station_code"] for card in await self.lot(self.admin, b)], [code])
        # Only the whole lot number: part of one finds nothing.
        self.assertEqual(await self.lot(self.alice, a[:-1]), [])

    async def test_every_record_of_a_lot_is_found_when_the_key_is_the_lot_and_something_more(self):
        lot = "L" + self.tag
        code = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                {"name": "roll", "type": "integer", "is_key": True, "required": True, "sourceName": "捲號"},
                                {"name": "note", "type": "string", "sourceName": "備註"}])
        await self.upload(code, self.alice, csv("批號,捲號,備註", f"{lot},1,甲", f"{lot},2,乙", f"other-{lot},1,丙"))
        found = await self.lot(self.alice, lot)
        self.assertEqual([card["station_code"] for card in found], [code])
        self.assertEqual(sorted((r["data"]["roll"], r["data"]["note"]) for r in found[0]["records"]), [(1, "甲"), (2, "乙")])
        # A number is not a lot number: the roll "1" finds nothing, and is not an error.
        self.assertEqual(await self.lot(self.alice, "1"), [])

    async def test_the_trace_of_a_lot_in_a_published_form_has_its_record_as_a_node(self):
        lot = "T" + self.tag
        code = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"}])
        await self.upload(code, self.alice, csv("批號", lot))
        traced = await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice)
        self.assertEqual(traced.status_code, 200, traced.text)
        self.assertEqual([(n["station_code"], n["record"]["data"], n["depth"]) for n in traced.json()["nodes"]], [(code, {"lot": lot}, 0)])
        self.assertEqual(traced.json()["edges"], [])
        other = await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.bob)
        self.assertEqual((other.status_code, other.json()), (200, {"nodes": [], "edges": []}))

    async def test_a_lot_with_more_records_than_one_page_is_answered_whole(self):
        # Why (Codex review): the entry reads 500 records a page. A lot of 501 answered with 500 would look complete.
        lot = "P" + self.tag
        code = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                       {"name": "roll", "type": "integer", "is_key": True, "required": True, "sourceName": "捲號"}])
        await self.upload(code, self.alice, csv("批號,捲號", *(f"{lot},{n}" for n in range(1, 502))))
        found = await self.lot(self.alice, lot)
        self.assertEqual(sorted(r["data"]["roll"] for r in found[0]["records"]), list(range(1, 502)))

    async def test_fields_sharing_a_display_name_and_a_record_matched_by_two_keys(self):
        lot = "D" + self.tag
        code = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                       {"name": "parent", "type": "string", "is_key": True, "required": True, "sourceName": "母批"},
                                       {"name": "a", "type": "integer", "sourceName": "甲", "label": "數量"},
                                       {"name": "b", "type": "integer", "sourceName": "乙", "label": "數量"}])
        # Both key fields hold the lot: still one record. Both quantities are answered, neither under the bare name.
        await self.upload(code, self.alice, csv("批號,母批,甲,乙", f"{lot},{lot},1,2"))
        found = await self.lot(self.alice, lot)
        self.assertEqual(len(found[0]["records"]), 1)
        data = found[0]["records"][0]["data"]
        self.assertEqual(sorted(value for name, value in data.items() if name.startswith("數量")), [1, 2])
        self.assertNotIn("數量", data)

    async def test_without_a_way_to_tell_scopes_the_search_is_refused_once_a_form_is_published_and_not_before(self):
        resolver = self.app.state.form_access
        self.app.state.form_access = None
        try:
            before = await self.client.get("/api/v2/query/lot/any-" + self.tag, headers=self.admin)
            self.assertEqual((before.status_code, before.json()), (200, []))
        finally:
            self.app.state.form_access = resolver
        await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"}])
        self.app.state.form_access = None
        try:
            after = await self.client.get("/api/v2/query/lot/any-" + self.tag, headers=self.admin)
        finally:
            self.app.state.form_access = resolver
        self.assertEqual(after.status_code, 403, after.text)
