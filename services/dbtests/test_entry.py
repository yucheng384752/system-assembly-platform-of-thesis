"""The common data entry (contract 3.4, 3.5, 7.2; D209), on a real PostgreSQL.

Why it matters: this is the only path by which any Kit reads or writes form records, so the rule "your tenant and
your scopes, nothing else" is decided here once. A mistake here shows one unit another unit's records.
"""
import asyncio
import datetime
import uuid
from decimal import Decimal

from sqlalchemy import text

from app.form_data import entry
from app.form_data.definition import Conflict, NotFound, Rejected, table_names
from app.form_data.tables import TableCache

from support import DbCase, F

FIELDS = [F("lot"), F("qty", "integer"), F("weight", "decimal"), F("made", "date"), F("at", "datetime"), F("ok", "boolean")]


class EntryTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.form_id = await self.form(FIELDS, unique=["lot"])

    async def add(self, scope, **values):
        return await self.do(entry.insert_record, self.access(scope), self.form_id, values)

    async def lots(self, access, **options):
        return sorted(row["values"]["lot"] for row in await self.do(entry.list_records, access, self.form_id, **options))

    async def test_a_caller_sees_only_its_tenant_and_its_scopes(self):
        await self.add("line-a", lot="A1")
        await self.add("line-b", lot="B1")
        orphan = await self.add("line-a", lot="N1")
        async with self.engine.begin() as connection:
            await connection.execute(text(f'update "{table_names(self.form_id)[0]}" set scope_code = null where id = :id'),
                                     {"id": orphan["id"]})
        self.assertEqual(await self.lots(self.access("line-a")), ["A1"])
        self.assertEqual(await self.lots(self.access("line-b")), ["B1"])
        self.assertEqual(await self.lots(self.access("line-a", "line-b")), ["A1", "B1"])
        # No scope at all, a scope that holds nothing, and a record without a scope: none of these is "public".
        self.assertEqual(await self.lots(self.access()), [])
        self.assertEqual(await self.lots(self.access("line-c")), [])
        self.assertEqual(await self.do(entry.count_records, self.access("line-a"), self.form_id), 1)
        self.assertEqual(await self.lots(self.access(all_scopes=True)), ["A1", "B1", "N1"])
        self.assertEqual(await self.do(entry.count_records, self.access(all_scopes=True), self.form_id), 3)
        # Another tenant does not even learn that the form exists, whatever scopes it claims.
        other = await self.new_tenant()
        for access in (self.access("line-a", tenant_id=other), self.access(all_scopes=True, tenant_id=other)):
            with self.assertRaises(NotFound):
                await self.do(entry.list_records, access, self.form_id)

    async def test_outside_the_scope_a_record_looks_exactly_like_one_that_does_not_exist(self):
        record = await self.add("line-a", lot="A1", qty=1)
        outsider, nobody = self.access("line-b"), uuid.uuid4()
        messages = set()
        for target in (record["id"], nobody):
            for call in ((entry.get_record,), (entry.update_record, {"qty": 9}), (entry.delete_record,)):
                with self.assertRaises(NotFound) as missing:
                    await self.do(call[0], outsider, self.form_id, target, *call[1:])
                messages.add(str(missing.exception))
        self.assertEqual(len(messages), 1)
        untouched = await self.do(entry.get_record, self.access("line-a"), self.form_id, record["id"])
        self.assertEqual(untouched["values"]["qty"], 1)

    async def test_a_new_record_goes_into_a_scope_the_caller_holds(self):
        only = await self.do(entry.insert_record, self.access("line-a"), self.form_id, {"lot": "S1"})
        self.assertEqual(only["scope_code"], "line-a")
        named = await self.do(entry.insert_record, self.access("line-a", "line-b"), self.form_id, {"lot": "S2"}, scope_code="line-b")
        self.assertEqual(named["scope_code"], "line-b")
        unrestricted = await self.do(entry.insert_record, self.access("line-a", "line-b", all_scopes=True), self.form_id,
                                     {"lot": "S3"}, scope_code="line-a")
        self.assertEqual(unrestricted["scope_code"], "line-a")
        refused = [
            (self.access("line-a", "line-b"), None),          # two scopes and none named
            (self.access(), None),                            # no scope at all
            (self.access("line-a"), "line-b"),                # a scope the caller does not hold
            (self.access("line-a", all_scopes=True), "nowhere"),  # seeing everything is not writing anywhere
            (self.access("line-a", "line-b", all_scopes=True), None),
        ]
        for number, (access, scope) in enumerate(refused):
            with self.subTest(number), self.assertRaises(Rejected):
                await self.do(entry.insert_record, access, self.form_id, {"lot": "X%d" % number}, scope_code=scope)
        self.assertEqual(await self.lots(self.access(all_scopes=True)), ["S1", "S2", "S3"])

    async def test_values_are_stored_as_the_types_the_form_declares(self):
        row = await self.do(entry.insert_record, self.access("a"), self.form_id,
                            {"lot": "T1", "qty": "12", "weight": "1.50", "made": "2026-11-16",
                             "at": "2026-11-16T08:00:00+08:00", "ok": "true"}, extras={"原始欄位": "保留"})
        self.assertEqual(row["values"], {
            "lot": "T1", "qty": 12, "weight": Decimal("1.50"), "made": datetime.date(2026, 11, 16),
            "at": datetime.datetime(2026, 11, 16, 0, 0, tzinfo=datetime.timezone.utc), "ok": True})
        self.assertEqual(row["extras"], {"原始欄位": "保留"})
        empty = await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "T2", "qty": "", "made": " ", "ok": None})
        self.assertEqual(empty["values"], {"lot": "T2", "qty": None, "weight": None, "made": None, "at": None, "ok": None})
        naive = await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "T3", "at": "2026-11-16 08:00:00"})
        self.assertEqual(naive["values"]["at"], datetime.datetime(2026, 11, 16, 8, 0, tzinfo=datetime.timezone.utc))
        bad = [{"qty": "1.5"}, {"qty": "abc"}, {"qty": True}, {"weight": "NaN"}, {"weight": float("inf")}, {"made": "2026-13-01"},
               {"at": "yesterday"}, {"ok": "maybe"}, {"lot": 5}, {"unknown": 1}, {"f_lot": "x"}, {"id": str(uuid.uuid4())}]
        for values in bad:
            with self.subTest(values=values), self.assertRaises(Rejected) as refused:
                await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "T9", **values})
            self.assertIn(next(iter(values)), str(refused.exception))
        self.assertEqual(await self.lots(self.access("a")), ["T1", "T2", "T3"])

    async def test_fields_outside_the_definition_are_kept_but_cannot_be_searched(self):
        await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "E1"}, extras={"color": "red"})
        for options in (dict(filters=[("color", "eq", "red")]), dict(filters=[("extras", "eq", "red")]),
                        dict(filters=[("scope_code", "eq", "b")]), dict(order_by=[("extras", "asc")]),
                        dict(order_by=[("color", "asc")]), dict(order_by=[("id", "asc")])):
            with self.subTest(options=options), self.assertRaises(Rejected):
                await self.do(entry.list_records, self.access("a"), self.form_id, **options)

    async def test_a_taken_key_is_refused_in_the_same_words_whichever_scope_holds_it(self):
        await self.add("line-a", lot="K1")
        with self.assertRaises(Conflict) as same_scope:
            await self.add("line-a", lot="K1")
        with self.assertRaises(Conflict) as other_scope:
            await self.add("line-b", lot="K1")
        self.assertEqual(str(same_scope.exception), str(other_scope.exception))
        self.assertNotIn("line-a", str(other_scope.exception))
        self.assertEqual(await self.lots(self.access("line-b")), [])
        # A record without the key is not held to it.
        await self.add("line-a", qty=1)
        await self.add("line-a", qty=2)
        self.assertEqual(await self.do(entry.count_records, self.access("line-a"), self.form_id), 3)
        # The refusal does not spoil the transaction it happened in: the caller can go on and commit other work.
        async with self.Session() as db:
            with self.assertRaises(Conflict):
                await entry.insert_record(db, self.access("line-a"), self.form_id, {"lot": "K1"}, cache=self.cache)
            await entry.insert_record(db, self.access("line-a"), self.form_id, {"lot": "K2"}, cache=self.cache)
            await db.commit()
        self.assertIn("K2", await self.lots(self.access("line-a"), filters=[("lot", "is_null", False)]))

    async def test_update_changes_fields_and_never_the_scope(self):
        record = await self.add("line-a", lot="U1", qty=1)
        await self.add("line-a", lot="U2")
        changed = await self.do(entry.update_record, self.access("line-a"), self.form_id, record["id"], {"qty": "7", "ok": True})
        self.assertEqual((changed["values"]["qty"], changed["values"]["ok"], changed["values"]["lot"]), (7, True, "U1"))
        self.assertGreater(changed["updated_at"], record["updated_at"])
        self.assertEqual((changed["scope_code"], changed["schema_version_id"]), ("line-a", record["schema_version_id"]))
        for changes in ({"scope_code": "line-b"}, {"qty": 1, "scope_code": "line-b"}, {"tenant_id": str(uuid.uuid4())},
                        {"unknown": 1}, {}, {"qty": "x"}):
            with self.subTest(changes=changes), self.assertRaises(Rejected):
                await self.do(entry.update_record, self.access("line-a", "line-b"), self.form_id, record["id"], changes)
        with self.assertRaises(Conflict):
            await self.do(entry.update_record, self.access("line-a"), self.form_id, record["id"], {"lot": "U2"})
        still = await self.do(entry.get_record, self.access("line-a"), self.form_id, record["id"])
        self.assertEqual((still["scope_code"], still["values"]["lot"], still["values"]["qty"]), ("line-a", "U1", 7))

    async def test_items_belong_to_their_record_and_go_with_it(self):
        form_id = await self.form([F("lot")], items=[F("roll"), F("width", "decimal")])
        record = await self.do(entry.insert_record, self.access("line-a"), form_id, {"lot": "I1"}, items=[
            {"values": {"roll": "R1", "width": "10.5"}}, {"values": {"roll": "R2"}, "extras": {"note": "x"}}, {"values": {}}])
        items = await self.do(entry.list_items, self.access("line-a"), form_id, record["id"])
        self.assertEqual([(item["row_no"], item["values"], item["extras"]) for item in items], [
            (1, {"roll": "R1", "width": Decimal("10.5")}, {}), (2, {"roll": "R2", "width": None}, {"note": "x"}),
            (3, {"roll": None, "width": None}, {})])
        item_table = table_names(form_id)[1]
        owners = await self.sql(f'select distinct tenant_id, scope_code from "{item_table}" where record_id = :id', id=record["id"])
        self.assertEqual([(row.tenant_id, row.scope_code) for row in owners], [(self.tenant_id, "line-a")])
        with self.assertRaises(NotFound):
            await self.do(entry.list_items, self.access("line-b"), form_id, record["id"])
        for items in ([{"values": {"width": "wide"}}], [{"values": {"unknown": 1}}], [{"roll": "R1"}], "R1", [{"values": {}, "row_no": 9}]):
            with self.subTest(items=items), self.assertRaises(Rejected):
                await self.do(entry.insert_record, self.access("line-a"), form_id, {"lot": "I2"}, items=items)
        self.assertEqual(await self.do(entry.count_records, self.access("line-a"), form_id), 1)  # no record without its items
        with self.assertRaises(Rejected):  # this test's other form has no items
            await self.do(entry.insert_record, self.access("line-a"), self.form_id, {"lot": "I3"}, items=[{"values": {}}])
        with self.assertRaises(Rejected):
            await self.do(entry.list_items, self.access("line-a"), self.form_id, uuid.uuid4())
        await self.do(entry.delete_record, self.access("line-a"), form_id, record["id"])
        self.assertEqual(await self.sql(f'select 1 from "{item_table}" where record_id = :id', id=record["id"]), [])
        with self.assertRaises(NotFound):
            await self.do(entry.get_record, self.access("line-a"), form_id, record["id"])

    async def test_pages_neither_overlap_nor_skip_and_sorting_uses_declared_fields(self):
        for number in range(7):
            await self.add("a", lot="P%d" % number, qty=number % 2, made="2026-11-%02d" % (10 + number))
        seen = []
        for offset in (0, 3, 6):
            page = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("qty", "desc")], limit=3, offset=offset)
            seen.extend(row["id"] for row in page)
        self.assertEqual((len(seen), len(set(seen))), (7, 7))  # qty ties everywhere, yet nothing twice and nothing lost
        by_date = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("made", "desc")], limit=2)
        self.assertEqual([row["values"]["lot"] for row in by_date], ["P6", "P5"])
        two_keys = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("qty", "asc"), ("lot", "desc")], limit=3)
        self.assertEqual([row["values"]["lot"] for row in two_keys], ["P6", "P4", "P2"])
        newest = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("created_at", "desc")], limit=1)
        self.assertEqual(newest[0]["values"]["lot"], "P6")
        for options in (dict(limit=0), dict(limit=501), dict(limit="3"), dict(offset=-1), dict(order_by=[("qty", "down")]), dict(order_by=["qty"])):
            with self.subTest(options=options), self.assertRaises(Rejected):
                await self.do(entry.list_records, self.access("a"), self.form_id, **options)

    async def test_filters_use_a_fixed_list_of_operators_on_declared_fields(self):
        await self.add("a", lot="F-alpha", qty=1, weight="1.5", made="2026-11-01", ok=True)
        await self.add("a", lot="F-beta", qty=5, weight="2.5", made="2026-11-02", ok=False)
        await self.add("a", lot="F_gamma%", qty=9, made="2026-11-03")
        cases = [
            ([("qty", "eq", "5")], ["F-beta"]), ([("qty", "ne", 5)], ["F-alpha", "F_gamma%"]),
            ([("qty", "lt", 5)], ["F-alpha"]), ([("qty", "le", 5)], ["F-alpha", "F-beta"]),
            ([("qty", "gt", 5)], ["F_gamma%"]), ([("made", "ge", "2026-11-02")], ["F-beta", "F_gamma%"]),
            ([("lot", "contains", "-b")], ["F-beta"]),
            ([("lot", "contains", "%")], ["F_gamma%"]),   # the pattern characters are searched for, not obeyed
            ([("lot", "contains", "_")], ["F_gamma%"]),
            ([("qty", "in", [1, "9"])], ["F-alpha", "F_gamma%"]), ([("weight", "is_null", True)], ["F_gamma%"]),
            ([("ok", "eq", False)], ["F-beta"]), ([("qty", "ge", 1), ("weight", "lt", "2")], ["F-alpha"]),
        ]
        for filters, expected in cases:
            with self.subTest(filters=filters):
                self.assertEqual(await self.lots(self.access("a"), filters=filters), expected)
                self.assertEqual(await self.do(entry.count_records, self.access("a"), self.form_id, filters=filters), len(expected))
        for filters in ([("qty", "like", 1)], [("qty", "contains", "1")], [("ok", "lt", True)], [("ok", "ge", "false")], [("lot", "contains", "")], [("qty", "in", [])],
                        [("qty", "in", 5)], [("qty", "is_null", "yes")], [("qty", "eq", None)], [("qty", "eq", "x")], [("qty", "eq")],
                        [("lot; drop table x", "eq", 1)]):
            with self.subTest(filters=filters), self.assertRaises(Rejected):
                await self.do(entry.list_records, self.access("a"), self.form_id, filters=filters)

    async def test_a_process_notices_a_publish_made_by_another_process(self):
        this_process, other_process = TableCache(), TableCache()
        await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "V1"}, cache=this_process)
        with self.assertRaises(Rejected):  # the field does not exist yet
            await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "V2", "note": "n"}, cache=this_process)
        _, second = await self.draft(FIELDS + [F("note")], unique=["lot"], station_id=self.form_id)
        await self.publish(second)  # done elsewhere; this_process still holds the mapping it built before
        row = await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "V2", "note": "n"}, cache=this_process)
        self.assertEqual((row["values"]["note"], row["schema_version_id"]), ("n", second))
        listed = await self.do(entry.list_records, self.access("a"), self.form_id, order_by=[("lot", "asc")], cache=other_process)
        self.assertEqual([r["values"].get("note") for r in listed], [None, "n"])

    async def test_records_written_together_without_a_key_are_paged_in_one_order_without_repeats(self):
        # A form with no key field still lists the records of one upload, which share created_at, in the same order
        # every time and pages them without repeating or skipping one: the record id is the last sort key (D214).
        form_id = await self.form([F("note")])
        written = await self.do(entry.insert_records, self.access("a"), form_id, [{"values": {"note": "n%d" % n}} for n in range(7)])
        self.assertEqual(written, {})
        times = {row.created_at for row in await self.sql(f'select created_at from "{table_names(form_id)[0]}"')}
        self.assertEqual(len(times), 1)   # the case this is about: one time for all of them

        async def pages():
            found = []
            for offset in (0, 3, 6):
                found += [row["id"] for row in await self.do(entry.list_records, self.access("a"), form_id,
                                                             order_by=[("created_at", "desc")], limit=3, offset=offset)]
            return found
        once = await pages()
        self.assertEqual((len(once), len(set(once))), (7, 7))
        self.assertEqual(await pages(), once)

    async def test_a_form_that_was_never_published_cannot_be_read_or_written(self):
        station_id, _ = await self.draft([F("lot")])
        for call in ((entry.list_records,), (entry.count_records,), (entry.insert_record, {"lot": "x"}), (entry.get_record, uuid.uuid4())):
            with self.subTest(call=call[0].__name__), self.assertRaises(NotFound):
                await self.do(call[0], self.access("a"), station_id, *call[1:])
        with self.assertRaises(NotFound):
            await self.do(entry.list_records, self.access("a"), uuid.uuid4())

    async def test_there_is_no_way_to_ask_without_a_tenant_and_scopes(self):
        for arguments in (("not-a-uuid", frozenset()), (self.tenant_id, ["a"]), (self.tenant_id, {"a"}),
                          (self.tenant_id, frozenset({""})), (self.tenant_id, frozenset({1})), (self.tenant_id, frozenset(), "yes"),
                          (None, frozenset())):
            with self.subTest(arguments=arguments), self.assertRaises(TypeError):
                entry.Access(*arguments)
        with self.assertRaises(TypeError):
            entry.Access(self.tenant_id)  # scopes cannot be left out


class BatchTests(DbCase):
    """insert_records, the batch write an upload uses (D216). Why: a file is written whole or not at all and every row
    that cannot be written is named (D209 decision 7), so a person who corrects a file and sends it again never stores
    part of it twice; and it must judge each record exactly as insert_record would, on the real unique index."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.form_id = await self.form(FIELDS, unique=["lot"])

    async def batch(self, access, records, form_id=None, **options):
        return await self.do(entry.insert_records, access, form_id or self.form_id, records, **options)

    async def lots(self):
        return sorted(row["values"]["lot"] for row in await self.do(entry.list_records, self.access(all_scopes=True), self.form_id))

    async def test_a_refused_batch_names_every_record_and_writes_none_of_them(self):
        await self.do(entry.insert_record, self.access("line-b"), self.form_id, {"lot": "HELD"})
        found = await self.batch(self.access("line-a"), [
            {"values": {"lot": "G1"}}, {"values": {"lot": "G2", "qty": "many"}}, {"values": {"lot": "G1"}},
            {"values": {"lot": "HELD"}}, {"values": {"lot": "G3"}}])
        # 1: a value that does not fit; 2: a key the first record of the batch holds; 3: a key another unit holds,
        # refused in the same words as any taken key (D209 decision 7).
        self.assertEqual({index: type(problem) for index, problem in found.items()}, {1: Rejected, 2: Conflict, 3: Conflict})
        self.assertEqual(str(found[2]), str(found[3]))
        self.assertNotIn("line-b", str(found[3]))
        self.assertEqual(await self.lots(), ["HELD"])  # G1 and G3 were fine, and are not written either

    async def test_a_good_batch_is_stored_as_insert_record_would_store_it(self):
        found = await self.batch(self.access("line-a"), [
            {"values": {"lot": "W1", "qty": "12", "weight": "1.50", "at": "2026-11-16 08:00:00"}, "extras": {"色": "紅"}},
            {"values": {"lot": "W2"}}, {"values": {"qty": "3"}}, {"values": {"qty": "4"}}])
        self.assertEqual(found, {})
        # The two records without a key are not held to it, as with insert_record.
        self.assertEqual(await self.do(entry.count_records, self.access("line-a"), self.form_id), 4)
        rows = {row["values"]["lot"]: row for row in await self.do(entry.list_records, self.access("line-a"), self.form_id)}
        self.assertEqual(rows["W1"]["values"], {"lot": "W1", "qty": 12, "weight": Decimal("1.50"), "made": None,
                                               "at": datetime.datetime(2026, 11, 16, 8, 0, tzinfo=datetime.timezone.utc), "ok": None})
        self.assertEqual((rows["W1"]["extras"], rows["W1"]["scope_code"]), ({"色": "紅"}, "line-a"))

    async def test_a_key_is_looked_up_as_the_column_stores_it(self):
        # The unique index compares stored values: "07" is the integer 7 that is already there.
        form_id = await self.form([F("n", "integer"), F("note")], unique=["n"])
        await self.do(entry.insert_record, self.access("a"), form_id, {"n": 7})
        found = await self.batch(self.access("a"), [{"values": {"n": "8"}}, {"values": {"n": "07"}}], form_id=form_id)
        self.assertEqual(list(found), [1])
        self.assertIsInstance(found[1], Conflict)

    async def test_more_records_than_one_batch_are_checked_and_written_across_batches(self):
        await self.do(entry.insert_record, self.access("a"), self.form_id, {"lot": "B2400"})
        many = [{"values": {"lot": "B%04d" % n}} for n in range(2500)]
        found = await self.batch(self.access("a"), many)
        self.assertEqual(list(found), [2400])  # found in the third lookup
        self.assertEqual(await self.do(entry.count_records, self.access("a"), self.form_id), 1)
        del many[2400]
        self.assertEqual(await self.batch(self.access("a"), many), {})
        self.assertEqual(await self.do(entry.count_records, self.access("a"), self.form_id), 2500)

    async def test_records_with_items_are_written_together_and_a_refused_one_takes_its_items_with_it(self):
        form_id = await self.form([F("lot")], items=[F("roll"), F("width", "decimal")], unique=["lot"])
        await self.do(entry.insert_record, self.access("a"), form_id, {"lot": "I0"}, items=[{"values": {"roll": "R0"}}])
        found = await self.batch(self.access("a"), [
            {"values": {"lot": "I1"}, "items": [{"values": {"roll": "R1"}}]},
            {"values": {"lot": "I0"}, "items": [{"values": {"roll": "R9"}}]}], form_id=form_id)
        self.assertEqual(list(found), [1])
        item_table = table_names(form_id)[1]
        self.assertEqual([row.count for row in await self.sql(f'select count(*) from "{item_table}"')], [1])
        found = await self.batch(self.access("a"), [
            {"values": {"lot": "I1"}, "items": [{"values": {"roll": "R1", "width": "10.5"}}, {"values": {"roll": "R2"}}]},
            {"values": {"lot": "I2"}, "items": [{"values": {}}]}], form_id=form_id)
        self.assertEqual(found, {})
        records = {row["values"]["lot"]: row for row in await self.do(entry.list_records, self.access("a"), form_id)}
        items = await self.do(entry.list_items, self.access("a"), form_id, records["I1"]["id"])
        self.assertEqual([(item["row_no"], item["values"]) for item in items],
                         [(1, {"roll": "R1", "width": Decimal("10.5")}), (2, {"roll": "R2", "width": None})])
        self.assertEqual(len(await self.do(entry.list_items, self.access("a"), form_id, records["I2"]["id"])), 1)

    async def test_a_key_stored_by_another_writer_during_the_write_refuses_the_whole_batch(self):
        # Two uploads at once with one key in common. The other writer has stored it but not committed, so the lookup
        # cannot see it; the write then waits on the unique index and fails when the other commits. Nothing of this
        # batch may stay behind: the person is told to look and send the file again, and must not get half of it.
        async with self.Session() as other:
            await entry.insert_record(other, self.access("line-a"), self.form_id, {"lot": "RACE"}, cache=self.cache)

            async def upload():
                async with self.Session() as db:
                    return await entry.insert_records(db, self.access("line-b"), self.form_id,
                                                      [{"values": {"lot": "FREE"}}, {"values": {"lot": "RACE"}}], cache=TableCache())
            racing = asyncio.create_task(upload())
            for _ in range(100):
                waiting = await self.sql("select count(*) as n from pg_stat_activity where wait_event_type = 'Lock'")
                if waiting[0].n:
                    break
                await asyncio.sleep(0.1)
            self.assertTrue(waiting[0].n, "the second writer never waited on the key")
            await other.commit()
        with self.assertRaises(Conflict) as lost:
            await racing
        self.assertEqual(str(lost.exception), entry.RACE)
        self.assertEqual(await self.lots(), ["RACE"])
