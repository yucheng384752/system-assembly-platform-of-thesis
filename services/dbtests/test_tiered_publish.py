"""Publishing a client's change to a published form by tier (contract 13.4, 13.5; D214), on a real PostgreSQL.

Why it matters: a client changes the form without an engineer. A change that makes older records stop fitting must be
seen, with how many, before it takes effect; a change that would silently cut a link must not take effect at all; a
change of the table itself must never come through this way. What the person confirms is the change, not the counts,
which move while people keep writing, so a busy form can still be published; but a change made after the confirmation
is never published on the strength of it.
"""
import uuid
from decimal import Decimal

from app.form_data import entry
from app.form_data import publish as publishing
from app.form_data.definition import Rejected
from app.models.form_link import FormLink

from support import DbCase, F


def field(key, kind="string", **attributes):
    return {**F(key, kind), **attributes}


BASE = [field("lot"), field("qty", "decimal", label="數量"), field("grade", options=["A", "B"], label="等級"), field("note", label="備註")]


def changed(**by_key):
    return [{**f, **by_key.get(f["fieldKey"], {})} for f in BASE]


class TieredPublishTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.form_id = await self.form(BASE, unique=["lot"])

    async def add(self, **values):
        return await self.do(entry.insert_record, self.access("a"), self.form_id, values)

    async def next_draft(self, fields):
        return (await self.draft(fields, unique=["lot"], station_id=self.form_id))[1]

    async def check(self, schema_id):
        async with self.Session() as db:
            return await publishing.check(db, tenant_id=self.tenant_id, schema_id=schema_id)

    async def tiered(self, schema_id, confirm=None):
        return await self.publish(schema_id, tiered=True, confirm=confirm)

    async def test_a_first_tier_change_is_published_without_a_confirmation(self):
        draft = await self.next_draft(changed(qty={"label": "件數", "min": None}, grade={"options": ["A", "B", "C"]}))
        found = await self.check(draft)
        self.assertEqual(found["tier"], 1)
        self.assertEqual(sorted(change["kind"] for change in found["changes"]), ["label", "options_add"])
        self.assertIn("「件數」改顯示名稱：數量 → 件數", [change["text"] for change in found["changes"]])
        done = await self.tiered(draft)
        self.assertEqual(done["check"]["fingerprint"], found["fingerprint"])
        self.assertEqual((await self.schema_states(self.form_id))[2], ("published", True))

    async def test_a_second_tier_change_waits_for_its_confirmation_and_counts_what_no_longer_fits(self):
        for lot, qty, grade, note in (("L1", "0.1", "A", None), ("L2", "0.0999999999999999999999", "B", "n"),
                                      ("L3", None, "B", "n"), ("L4", "0.3000000000000000000001", None, None)):
            await self.add(lot=lot, qty=qty, grade=grade, note=note)
        draft = await self.next_draft(changed(qty={"min": "0.1", "max": "0.3", "required": True},
                                              grade={"options": ["A"]}, note={"disabled": True}))
        found = await self.check(draft)
        counted = {change["kind"]: change["records"] for change in found["changes"]}
        # Exactly: 0.0999...9 is below 0.1 and 0.3000...01 above 0.3, though as floats they are 0.1 and 0.3.
        self.assertEqual(counted, {"min_tighten": 1, "max_tighten": 1, "require": 1, "options_remove": 2, "disable": 2})
        self.assertEqual(found["tier"], 2)
        with self.assertRaises(publishing.Held) as held:
            await self.tiered(draft)
        self.assertEqual(held.exception.check["fingerprint"], found["fingerprint"])
        self.assertEqual(await self.schema_states(self.form_id), {1: ("published", True), 2: ("draft", False)})
        done = await self.tiered(draft, confirm=found["fingerprint"])
        self.assertEqual((await self.schema_states(self.form_id))[2], ("published", True))
        # Nothing written before is converted.
        row = await self.do(entry.list_records, self.access("a"), self.form_id, filters=[("lot", "eq", "L2")])
        self.assertEqual(row[0]["values"]["qty"], Decimal("0.0999999999999999999999"))
        self.assertEqual(done["check"]["fingerprint"], found["fingerprint"])

    async def test_records_written_after_the_check_do_not_undo_the_confirmation_and_the_publish_counts_them(self):
        await self.add(lot="B1", grade="B")
        draft = await self.next_draft(changed(grade={"options": ["A"]}))
        found = await self.check(draft)
        self.assertEqual([change["records"] for change in found["changes"]], [1])
        await self.add(lot="B2", grade="B")   # someone keeps uploading while the person reads the check
        done = await self.tiered(draft, confirm=found["fingerprint"])
        self.assertEqual([change["records"] for change in done["check"]["changes"]], [2])

    async def test_a_change_made_after_the_confirmation_is_not_published_on_its_strength(self):
        confirmed = await self.check(await self.next_draft(changed(qty={"min": "1"})))
        later = await self.next_draft(changed(qty={"min": "2"}))
        with self.assertRaises(publishing.Held):
            await self.tiered(later, confirm=confirmed["fingerprint"])
        # Even a first-tier change is refused when it is not what was confirmed.
        loose = await self.next_draft(changed(qty={"label": "件數"}))
        with self.assertRaises(publishing.Held):
            await self.tiered(loose, confirm=confirmed["fingerprint"])
        self.assertEqual(await self.schema_states(self.form_id), {1: ("published", True), 2: ("draft", False),
                                                                  3: ("draft", False), 4: ("draft", False)})

    async def test_a_change_of_the_table_itself_is_an_engineer_s_and_is_refused(self):
        for fields in (changed(qty={"type": "integer"}), [f for f in BASE if f["fieldKey"] != "note"]):
            draft = await self.next_draft(fields)
            with self.subTest(fields=len(fields)), self.assertRaisesRegex(Rejected, "需要工程師處理"):
                await self.tiered(draft)
        self.assertEqual((await self.schema_states(self.form_id))[1], ("published", True))

    async def test_switching_off_a_field_a_link_compares_is_held_and_names_the_link(self):
        other = await self.form([field("lot"), field("remark")], unique=["lot"])
        async with self.Session() as db:
            db.add(FormLink(id=uuid.uuid4(), tenant_id=self.tenant_id, from_station_id=self.form_id, to_station_id=other,
                            flow_code="qc", rules=[{"from": "note", "to": "remark"}], sort_order=0))
            # This form at the other end of a link: its field is compared just the same.
            db.add(FormLink(id=uuid.uuid4(), tenant_id=self.tenant_id, from_station_id=other, to_station_id=self.form_id,
                            flow_code="qc", rules=[{"from": "lot", "to": "lot"}, {"from": "remark", "to": "grade"}], sort_order=0))
            await db.commit()
        draft = await self.next_draft(changed(note={"disabled": True}))
        found = await self.check(draft)
        self.assertEqual(found["tier"], "blocked")
        self.assertEqual([(b["flow_code"], b["field"]) for b in found["blocked"]], [("qc", "note")])
        self.assertIn("「備註」", found["blocked"][0]["text"])
        with self.assertRaises(publishing.Held):
            await self.tiered(draft, confirm=found["fingerprint"])  # confirming does not help: it would cut the link
        self.assertEqual((await self.schema_states(self.form_id))[2], ("draft", False))
        draft = await self.next_draft(changed(grade={"disabled": True}))
        self.assertEqual([b["field"] for b in (await self.check(draft))["blocked"]], ["grade"])
        # Another field, which no link compares, can be switched off.
        free = await self.next_draft(changed(qty={"disabled": True}))
        found = await self.check(free)
        self.assertEqual((found["tier"], found["blocked"]), (2, []))
        await self.tiered(free, confirm=found["fingerprint"])

    async def test_a_new_required_field_counts_every_older_record(self):
        for lot in ("N1", "N2", "N3"):
            await self.add(lot=lot)
        draft = await self.next_draft([*BASE, field("shift", required=True, label="班別")])
        found = await self.check(draft)
        self.assertEqual([(c["kind"], c["records"]) for c in found["changes"]], [("add_required", 3)])

    async def test_a_publish_that_is_not_tiered_keeps_to_d209_alone(self):
        # The installation publishes a Kit's own forms; an engineer made that change and nothing waits for a click.
        draft = await self.next_draft(changed(grade={"options": ["A"]}))
        done = await self.publish(draft)
        self.assertIsNone(done["check"])
