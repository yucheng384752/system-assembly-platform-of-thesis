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

from sqlalchemy import text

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

    # ── the trace along the links between published forms (D256) ─────────────────────────────────────────────────────
    #
    # Why it matters: a link between two forms says which fields must be equal for two records to belong together.
    # A trace that ignored the links showed the records of a lot side by side with nothing between them; one that
    # joined every record of the lot along a link would join records the link does not join. And the records of
    # another unit must stay out of the graph, link or no link.

    async def linked_forms(self):
        """Two published forms, the first linked to the second where its roll equals the other's parent roll, the link
        written by the installation from a delivered file (D256). Returns their codes."""
        import json
        import tempfile
        from pathlib import Path
        from app.services import delivered_links

        first = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                        {"name": "roll", "type": "string", "sourceName": "捲號"}])
        second = await self.screen_form([{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                                         {"name": "seq", "type": "integer", "is_key": True, "required": True, "sourceName": "序"},
                                         {"name": "parent", "type": "string", "sourceName": "母捲"}])
        keys = {}
        for code in (first, second):
            fields = (await self.sql("select v.record_fields from station_schemas v join stations s on s.id = v.station_id "
                                     "where s.tenant_id = :t and s.code = :c and v.status = 'published'", t=self.tenant_id, c=code))[0].record_fields
            keys[code] = {field["sourceName"]: field["fieldKey"] for field in fields}
        file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "form-links.json"
        file.write_text(json.dumps({"format": "composer-delivered-form-links", "version": 1, "flowCode": "default", "links": [
            {"relationId": "rel-1", "fromCode": first, "toCode": second, "sortOrder": 0,
             "rules": [{"from": keys[first]["捲號"], "to": keys[second]["母捲"]}]}]}), encoding="utf-8")
        self.assertEqual(await delivered_links.apply_delivered_links(self.Session, self.tenant_id, file),
                         {"created": 1, "updated": 0, "deleted": 0})
        return first, second

    async def graph(self, headers, lot):
        """The trace as (nodes, edges), a record named by its form and its roll (or parent roll)."""
        traced = await self.client.get(f"/api/v2/query/trace/{lot}", headers=headers)
        self.assertEqual(traced.status_code, 200, traced.text)
        body = traced.json()
        node = {n["key"]: (n["station_code"], n["record"]["data"].get("roll") or n["record"]["data"].get("parent") or "", n["depth"]) for n in body["nodes"]}
        return sorted(node.values()), sorted((node[e["from"]][:2], node[e["to"]][:2]) for e in body["edges"])

    async def test_records_of_a_lot_are_joined_along_a_delivered_link_only_where_the_linked_fields_are_equal(self):
        first, second = await self.linked_forms()
        lot = "K" + self.tag
        await self.upload(first, self.alice, csv("批號,捲號", f"{lot},R1"))
        await self.upload(second, self.alice, csv("批號,序,母捲", f"{lot},1,R1", f"{lot},2,R2", f"{lot},3,"))
        nodes, edges = await self.graph(self.alice, lot)
        self.assertEqual(nodes, sorted([(first, "R1", 0), (second, "R1", 1), (second, "R2", 1), (second, "", 1)]))
        # One edge: to the record whose parent roll is the same. Not to the other roll, not to the empty one.
        self.assertEqual(edges, [((first, "R1"), (second, "R1"))])
        # What the links compare is not answered: the records carry what the record list shows, nothing more.
        traced = (await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice)).json()
        self.assertEqual({key for n in traced["nodes"] for key in n["record"]}, {"id", "lot_no_raw", "data", "created_at"})

    async def test_a_record_of_another_unit_is_neither_a_node_nor_the_end_of_an_edge(self):
        first, second = await self.linked_forms()
        lot = "S" + self.tag
        await self.upload(first, self.alice, csv("批號,捲號", f"{lot},R1"))
        await self.upload(second, self.bob, csv("批號,序,母捲", f"{lot},1,R1"))
        self.assertEqual(await self.graph(self.alice, lot), ([(first, "R1", 0)], []))
        self.assertEqual(await self.graph(self.bob, lot), ([(second, "R1", 0)], []))
        nodes, edges = await self.graph(self.admin, lot)
        self.assertEqual((len(nodes), edges), (2, [((first, "R1"), (second, "R1"))]))

    async def test_seven_forms_linked_one_after_the_other_still_answer_all_seven_records(self):
        # Why (review of 2026-12-09): with the forms linked in a chain the walk stopped at its depth limit and the
        # record of the seventh form was gone from the answer, although the same data without any link answers seven
        # nodes. A link adds lines between the records found; it must never hide one.
        from app.models.form_link import FormLink
        from app.models.station import Station

        fields = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
                  {"name": "roll", "type": "string", "sourceName": "捲號"}]
        codes = [await self.screen_form(fields) for _ in range(7)]
        lot = "C" + self.tag
        for code in codes:
            await self.upload(code, self.alice, csv("批號,捲號", f"{lot},R1"))
        before = (await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice)).json()
        self.assertEqual((len(before["nodes"]), before["edges"], {n["depth"] for n in before["nodes"]}), (7, [], {0}))
        async with self.Session() as db:
            ids = {}
            for code in codes:
                ids[code] = (await db.execute(text("select id from stations where tenant_id = :t and code = :c"),
                                              {"t": self.tenant_id, "c": code})).scalar_one()
            key = (await db.execute(text("select record_fields from station_schemas where station_id = :s and status = 'published'"),
                                    {"s": ids[codes[0]]})).scalar_one()
            roll = next(field["fieldKey"] for field in key if field["sourceName"] == "捲號")
            lot_key = next(field["fieldKey"] for field in key if field["sourceName"] == "批號")
            for source, target in zip(codes, codes[1:]):
                db.add(FormLink(id=uuid.uuid4(), tenant_id=self.tenant_id, from_station_id=ids[source], to_station_id=ids[target],
                                flow_code="default", rules=[{"from": roll, "to": roll}], sort_order=0))
            await db.commit()
        after = (await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice)).json()
        # The same nodes in the same order, six lines between them, each form one step after the one before.
        self.assertEqual([n["key"] for n in after["nodes"]], [n["key"] for n in before["nodes"]])
        self.assertEqual(len(after["edges"]), 6)
        self.assertEqual(sorted((n["station_code"], n["depth"]) for n in after["nodes"]), sorted(zip(codes, range(7))))
        # No value in common: still seven records, and no line.
        async with self.Session() as db:
            await db.execute(text("update form_links set rules = cast(:r as jsonb) where tenant_id = :t"),
                             {"t": self.tenant_id, "r": '[{"from": "%s", "to": "%s"}]' % (roll, lot_key)})
            await db.commit()
        apart = (await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice)).json()
        self.assertEqual((len(apart["nodes"]), apart["edges"]), (7, []))

    async def test_a_link_of_another_flow_is_followed_only_when_that_flow_is_traced(self):
        # Why: one pair of forms may be linked differently in different flows (contract 3.6). A trace of one flow that
        # followed the links of another would join records by a rule that does not belong to it.
        first, second = await self.linked_forms()
        async with self.Session() as db:
            await db.execute(text("update form_links set flow_code = 'repair' where tenant_id = :t"), {"t": self.tenant_id})
            await db.commit()
        lot = "F" + self.tag
        await self.upload(first, self.alice, csv("批號,捲號", f"{lot},R1"))
        await self.upload(second, self.alice, csv("批號,序,母捲", f"{lot},1,R1"))
        self.assertEqual((await self.graph(self.alice, lot))[1], [])
        repair = await self.client.get(f"/api/v2/query/trace/{lot}", headers=self.alice, params={"flow_code": "repair"})
        self.assertEqual((repair.status_code, len(repair.json()["edges"])), (200, 1), repair.text)

    async def test_a_system_without_station_data_link_kit_traces_as_before(self):
        # Why: this Kit may be selected without that one. Its trace must answer the nodes as it did, not fail on a
        # model that is not there.
        import sys
        from unittest import mock

        first, second = await self.linked_forms()
        lot = "N" + self.tag
        await self.upload(first, self.alice, csv("批號,捲號", f"{lot},R1"))
        await self.upload(second, self.alice, csv("批號,序,母捲", f"{lot},1,R1"))
        with mock.patch.dict(sys.modules, {"app.models.form_link": None}):
            nodes, edges = await self.graph(self.alice, lot)
        self.assertEqual((nodes, edges), (sorted([(first, "R1", 0), (second, "R1", 0)]), []))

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

    async def test_without_a_way_to_tell_scopes_the_search_is_refused_when_the_tenant_has_a_published_form(self):
        # The tenant of every test here already holds a published form (the base class makes one), so only this side
        # can be shown on a database: the search is refused whole, not answered from the older records alone.
        resolver = self.app.state.form_access
        self.app.state.form_access = None
        try:
            refused = await self.client.get("/api/v2/query/lot/any-" + self.tag, headers=self.admin)
        finally:
            self.app.state.form_access = resolver
        self.assertEqual(refused.status_code, 403, refused.text)
        self.assertEqual((await self.lot(self.admin, "any-" + self.tag)), [])
