"""Limits, options and switched-off fields in the common data entry (contract 13.3, D214), on a real PostgreSQL.

Why it matters: a client tightens a published form without an engineer. From the moment the new version is published
every way in (an upload, a job import, a change of a record) must hold new values to it, in every process, while the
records written before stay as they were and can still be read and changed in their other fields. A limit compared in
floating point, or a process still holding the definition it read before the publish, lets a value through that the
form says cannot be there.
"""
from decimal import Decimal

from app.form_data import entry
from app.form_data.definition import Rejected
from app.form_data.tables import TableCache

from support import DbCase, F


def field(key, kind="string", **attributes):
    return {**F(key, kind), **attributes}


class LimitTests(DbCase):
    async def version(self, *fields, first=False):
        """Publish these fields as the form's next version (or its first). Returns the version's id."""
        station_id, schema_id = await self.draft(list(fields), unique=["lot"], station_id=None if first else self.form_id)
        await self.publish(schema_id)
        if first:
            self.form_id = station_id
        return schema_id

    async def add(self, cache=None, **values):
        return await self.do(entry.insert_record, self.access("a"), self.form_id, values, cache=cache or self.cache)

    async def test_the_next_write_after_a_publish_is_held_to_the_new_limits(self):
        await self.version(field("lot"), field("qty", "decimal", max="10"), first=True)
        this_process = TableCache()
        await self.add(this_process, lot="L1", qty="9")  # this process now holds the first version
        await self.version(field("lot"), field("qty", "decimal", max="5"))
        for cache in (this_process, TableCache()):
            with self.subTest(cache=cache is this_process), self.assertRaisesRegex(Rejected, "「qty」的值不能大於 5"):
                await self.add(cache, lot="L2", qty="9")
            refused = await self.do(entry.insert_records, self.access("a"), self.form_id, [{"values": {"lot": "L3", "qty": "9"}}],
                                    cache=cache)
            self.assertIsInstance(refused[0], Rejected)
        await self.add(this_process, lot="L4", qty="5")
        # The record written under the first version is not converted and still reads as it was.
        rows = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("lot", "asc")])
        self.assertEqual([(r["values"]["lot"], r["values"]["qty"]) for r in rows], [("L1", Decimal("9")), ("L4", Decimal("5"))])

    async def test_limits_are_compared_exactly_on_a_decimal_column(self):
        await self.version(field("lot"), field("qty", "decimal", min="0.1", max="0.3"), first=True)
        for given in ("0.1", "0.3", "0.30"):
            await self.add(lot="ok" + given, qty=given)
        # Both are 0.1 and 0.3 as floats; only an exact comparison refuses them.
        for given in ("0.0999999999999999999999", "0.3000000000000000000001"):
            with self.subTest(given=given), self.assertRaises(Rejected):
                await self.add(lot="no" + given, qty=given)
        stored = await self.sql(f"select f_qty from form_{self.form_id.hex[:12]} order by f_qty")
        self.assertEqual([row.f_qty for row in stored], [Decimal("0.1"), Decimal("0.3"), Decimal("0.30")])

    async def test_a_change_is_held_to_the_limits_only_in_the_fields_it_changes(self):
        await self.version(field("lot"), field("qty", "integer", max="10"), field("note"), first=True)
        record = await self.add(lot="C1", qty="9", note="before")
        await self.version(field("lot"), field("qty", "integer", max="5"), field("note"))
        # The stored 9 no longer fits; changing another field of the record must still be possible.
        changed = await self.do(entry.update_record, self.access("a"), self.form_id, record["id"], {"note": "after"})
        self.assertEqual((changed["values"]["qty"], changed["values"]["note"]), (9, "after"))
        with self.assertRaisesRegex(Rejected, "「qty」的值不能大於 5"):
            await self.do(entry.update_record, self.access("a"), self.form_id, record["id"], {"qty": 8})
        fixed = await self.do(entry.update_record, self.access("a"), self.form_id, record["id"], {"qty": 4})
        self.assertEqual(fixed["values"]["qty"], 4)

    async def test_a_required_field_cannot_be_emptied_by_a_change(self):
        await self.version(field("lot"), field("qty", "integer"), first=True)
        record = await self.add(lot="R1", qty="1")
        await self.version(field("lot"), field("qty", "integer", required=True))
        with self.assertRaisesRegex(Rejected, "「qty」是必填欄位"):
            await self.do(entry.update_record, self.access("a"), self.form_id, record["id"], {"qty": None})
        with self.assertRaisesRegex(Rejected, "「qty」是必填欄位"):
            await self.do(entry.update_record, self.access("a"), self.form_id, record["id"], {"qty": ""})
        self.assertEqual((await self.do(entry.get_record, self.access("a"), self.form_id, record["id"]))["values"]["qty"], 1)

    async def test_a_field_switched_off_takes_no_new_value_and_keeps_the_old_ones(self):
        await self.version(field("lot"), field("note"), first=True)
        old = await self.add(lot="D1", note="kept")
        await self.version(field("lot"), field("note", disabled=True))
        await self.add(lot="D2")
        await self.add(lot="D3", note=None)
        with self.assertRaisesRegex(Rejected, "「note」已停用"):
            await self.add(lot="D4", note="new")
        refused = await self.do(entry.insert_records, self.access("a"), self.form_id, [{"values": {"lot": "D5", "note": "new"}}])
        self.assertEqual(list(refused), [0])
        for change in ({"note": "changed"}, {"note": None}):
            with self.subTest(change=change), self.assertRaisesRegex(Rejected, "「note」已停用"):
                await self.do(entry.update_record, self.access("a"), self.form_id, old["id"], change)
        kept = await self.do(entry.get_record, self.access("a"), self.form_id, old["id"])
        self.assertEqual(kept["values"]["note"], "kept")

    async def test_options_hold_new_values_and_leave_old_ones(self):
        await self.version(field("lot"), field("grade", options=["A", "B"]), field("note"), first=True)
        old = await self.add(lot="O1", grade="B")
        with self.assertRaisesRegex(Rejected, "「grade」的值須為下列之一：A、B"):
            await self.add(lot="O2", grade="C")
        await self.version(field("lot"), field("grade", options=["A"]), field("note"))
        with self.assertRaises(Rejected):
            await self.add(lot="O3", grade="B")
        changed = await self.do(entry.update_record, self.access("a"), self.form_id, old["id"], {"note": "n"})
        self.assertEqual(changed["values"]["grade"], "B")
