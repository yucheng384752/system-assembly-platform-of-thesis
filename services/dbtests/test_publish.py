"""Publishing a form version (contract 3.2, 3.3; D209), on a real PostgreSQL.

Why it matters: publishing is the only thing in the product that changes the database structure while the system is
running. It must create exactly what the contract describes, refuse what cannot be undone, never leave a form half
registered, and never hang a request behind a lock.
"""
import asyncio
import time
import uuid

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from app.form_data import entry
from app.form_data.definition import NotFound, Rejected, table_names
from app.form_data.publish import Busy, lock_key

from support import DbCase, F

ALL_TYPES = [F("lot"), F("qty", "integer"), F("weight", "decimal"), F("made", "date"), F("at", "datetime"), F("ok", "boolean")]


class PublishTests(DbCase):
    async def test_first_publish_creates_the_table_the_contract_describes(self):
        station_id, schema_id = await self.draft(ALL_TYPES, unique=["lot"])
        result = await self.publish(schema_id)
        table = "form_" + station_id.hex[:12]
        self.assertEqual(result, {"station_id": station_id, "record_table": table, "item_table": None,
                                  "added": ["lot", "qty", "weight", "made", "at", "ok"], "stamp": 1,
                                  "check": None})  # not a tiered publish: no impact check (D214)
        self.assertEqual(await self.columns(table), {
            "id": ("uuid", "NO"), "tenant_id": ("uuid", "NO"), "scope_code": ("text", "YES"),
            "schema_version_id": ("uuid", "NO"), "extras": ("jsonb", "NO"),
            "created_at": ("timestamp with time zone", "NO"), "updated_at": ("timestamp with time zone", "NO"),
            "f_lot": ("text", "YES"), "f_qty": ("bigint", "YES"), "f_weight": ("numeric", "YES"),
            "f_made": ("date", "YES"), "f_at": ("timestamp with time zone", "YES"), "f_ok": ("boolean", "YES")})
        indexes = {row.indexname: row.indexdef for row in await self.sql(
            "select indexname, indexdef from pg_indexes where tablename = :name", name=table)}
        # Unique inside the tenant, without the scope: a key may not be registered twice by two units of one site.
        self.assertRegex(indexes[table + "_uq1"], r"CREATE UNIQUE INDEX .* \(tenant_id, f_lot\)$")
        self.assertRegex(indexes[table + "_ix1"], r"\(tenant_id, scope_code\)$")
        registered = await self.sql("select record_table, item_table, columns, version from form_tables where station_id = :id",
                                    id=station_id)
        self.assertEqual([(row.record_table, row.item_table, row.version) for row in registered], [(table, None, 1)])
        self.assertEqual(registered[0].columns["record"]["qty"], {"column": "f_qty", "type": "integer"})
        self.assertEqual(registered[0].columns["unique"], ["lot"])
        self.assertEqual(await self.schema_states(station_id), {1: ("published", True)})

    async def test_a_form_with_items_gets_an_item_table_tied_to_its_records(self):
        station_id, schema_id = await self.draft([F("lot")], items=[F("roll"), F("width", "decimal")])
        result = await self.publish(schema_id)
        self.assertEqual(result["item_table"], result["record_table"] + "_items")
        self.assertEqual(await self.columns(result["item_table"]), {
            "id": ("uuid", "NO"), "record_id": ("uuid", "NO"), "row_no": ("integer", "NO"), "tenant_id": ("uuid", "NO"),
            "scope_code": ("text", "YES"), "extras": ("jsonb", "NO"), "f_roll": ("text", "YES"), "f_width": ("numeric", "YES")})
        foreign = await self.sql(
            "select confdeltype::text as confdeltype, confrelid::regclass::text as target from pg_constraint "
            "where conrelid = to_regclass(:name) and contype = 'f'", name=result["item_table"])
        self.assertEqual([(row.confdeltype, row.target) for row in foreign], [("c", result["record_table"])])
        unique = await self.sql("select indexdef from pg_indexes where tablename = :name and indexname = :index",
                                name=result["item_table"], index=result["item_table"] + "_uq1")
        self.assertRegex(unique[0].indexdef, r"CREATE UNIQUE INDEX .* \(record_id, row_no\)$")

    async def test_nothing_a_user_typed_reaches_a_table_name(self):
        station_id, schema_id = await self.draft([F("lot")], code='P1"; drop--')
        result = await self.publish(schema_id)
        self.assertRegex(result["record_table"], r"^form_[0-9a-f]{12}$")
        self.assertEqual(result["record_table"], table_names(station_id)[0])

    async def test_a_definition_that_cannot_be_stored_is_refused_and_leaves_nothing_behind(self):
        cases = {
            "an upper-case key": dict(fields=[F("Lot")]),
            "a key starting with a digit": dict(fields=[F("1lot")]),
            "a key of 49 characters": dict(fields=[F("a" * 49)]),
            "a key with a quote": dict(fields=[F('lot"')]),
            "a type outside the list": dict(fields=[F("lot", "json")]),
            "a legacy type name": dict(fields=[F("lot", "float")]),
            "the same key twice": dict(fields=[F("lot"), F("lot", "integer")]),
            "a unique key that is not a field": dict(fields=[F("lot")], unique=["batch"]),
            "no fields": dict(fields=[]),
            "an item with a bad key": dict(fields=[F("lot")], items=[F("Roll")]),
        }
        for name, case in cases.items():
            with self.subTest(name):
                station_id, schema_id = await self.draft(case["fields"], items=case.get("items"), unique=case.get("unique", ()))
                with self.assertRaises(Rejected):
                    await self.publish(schema_id)
                self.assertFalse(await self.table_exists(table_names(station_id)[0]))
                self.assertEqual(await self.sql("select 1 from form_tables where station_id = :id", id=station_id), [])
                self.assertEqual(await self.schema_states(station_id), {1: ("draft", False)})
        # The longest key allowed still makes a column PostgreSQL does not cut short.
        station_id = await self.form([F("a" * 48)])
        self.assertIn("f_" + "a" * 48, await self.columns(table_names(station_id)[0]))

    async def test_a_later_version_adds_a_field_and_older_records_stay_readable(self):
        station_id, first = await self.draft([F("lot"), F("qty", "integer")], unique=["lot"])
        await self.publish(first)
        old = await self.do(entry.insert_record, self.access("a"), station_id, {"lot": "L1", "qty": 5})
        _, second = await self.draft([F("lot"), F("qty", "integer"), F("note")], unique=["lot"], station_id=station_id)
        result = await self.publish(second)
        self.assertEqual((result["added"], result["stamp"]), (["note"], 2))
        self.assertEqual((await self.columns(result["record_table"]))["f_note"], ("text", "YES"))
        self.assertEqual(await self.schema_states(station_id), {1: ("retired", False), 2: ("published", True)})
        again = await self.do(entry.get_record, self.access("a"), station_id, old["id"])
        # Not converted: the old record keeps the version it was written under and reads the new field as empty.
        self.assertEqual((again["schema_version_id"], again["values"]), (first, {"lot": "L1", "qty": 5, "note": None}))
        new = await self.do(entry.insert_record, self.access("a"), station_id, {"lot": "L2", "note": "x"})
        self.assertEqual(new["schema_version_id"], second)

    async def test_removing_retyping_or_rekeying_a_published_field_is_refused_with_the_reason(self):
        station_id = await self.form([F("lot"), F("qty", "integer")], items=[F("roll")], unique=["lot"])
        plain_id = await self.form([F("lot")])
        cases = {
            "a removed field": (station_id, dict(fields=[F("lot")], items=[F("roll")], unique=["lot"]), "qty"),
            "a retyped field": (station_id, dict(fields=[F("lot"), F("qty", "decimal")], items=[F("roll")], unique=["lot"]), "qty"),
            "a renamed key": (station_id, dict(fields=[F("lot"), F("quantity", "integer")], items=[F("roll")], unique=["lot"]), "qty"),
            "a removed item field": (station_id, dict(fields=[F("lot"), F("qty", "integer")], items=[F("coil")], unique=["lot"]), "roll"),
            "other unique keys": (station_id, dict(fields=[F("lot"), F("qty", "integer")], items=[F("roll")], unique=["lot", "qty"]), "唯一鍵"),
            "items taken away": (station_id, dict(fields=[F("lot"), F("qty", "integer")], unique=["lot"]), "明細"),
            "items added later": (plain_id, dict(fields=[F("lot")], items=[F("roll")]), "明細"),
        }
        for name, (form_id, case, mentioned) in cases.items():
            with self.subTest(name):
                before = await self.columns(table_names(form_id)[0])
                _, schema_id = await self.draft(case["fields"], items=case.get("items"), unique=case.get("unique", ()),
                                                station_id=form_id)
                with self.assertRaises(Rejected) as refused:
                    await self.publish(schema_id)
                self.assertIn(mentioned, str(refused.exception))
                self.assertEqual(await self.columns(table_names(form_id)[0]), before)
                self.assertEqual((await self.sql("select version from form_tables where station_id = :id", id=form_id))[0].version, 1)
                states = await self.schema_states(form_id)
                self.assertEqual((states[1], states[max(states)]), (("published", True), ("draft", False)))

    async def test_only_a_draft_can_be_published(self):
        station_id, schema_id = await self.draft([F("lot")])
        await self.publish(schema_id)
        with self.assertRaises(Rejected):
            await self.publish(schema_id)
        _, second = await self.draft([F("lot"), F("note")], station_id=station_id)
        await self.publish(second)
        with self.assertRaises(Rejected):  # a retired version does not come back
            await self.publish(schema_id)
        self.assertEqual(await self.schema_states(station_id), {1: ("retired", False), 2: ("published", True)})

    async def test_another_tenants_version_looks_like_a_missing_one(self):
        station_id, schema_id = await self.draft([F("lot")])
        other = await self.new_tenant()
        with self.assertRaises(NotFound) as theirs:
            await self.publish(schema_id, tenant_id=other)
        with self.assertRaises(NotFound) as missing:
            await self.publish(uuid.uuid4())
        self.assertEqual(str(theirs.exception), str(missing.exception))
        self.assertFalse(await self.table_exists(table_names(station_id)[0]))

    async def test_a_publish_that_cannot_get_the_form_in_time_gives_up_and_changes_nothing(self):
        station_id, schema_id = await self.draft([F("lot")])
        holder = await self.engine.connect()
        try:
            await holder.execute(text("select pg_advisory_lock(:key)"), {"key": lock_key(station_id)})
            started = time.monotonic()
            with self.assertRaises(Busy):
                await self.publish(schema_id, lock_timeout_ms=300)
            self.assertLess(time.monotonic() - started, 3)
            self.assertFalse(await self.table_exists(table_names(station_id)[0]))
            self.assertEqual(await self.schema_states(station_id), {1: ("draft", False)})
        finally:
            await holder.close()
        await self.publish(schema_id)  # once the other publish is done, the same request goes through
        self.assertEqual(await self.schema_states(station_id), {1: ("published", True)})

    async def test_a_table_held_by_a_long_statement_does_not_make_the_publish_wait_forever(self):
        station_id = await self.form([F("lot")])
        table = table_names(station_id)[0]
        _, second = await self.draft([F("lot"), F("note")], station_id=station_id)
        reader = await self.engine.connect()
        try:
            await reader.execute(text(f'select count(*) from "{table}"'))  # an open transaction that has read the table
            started = time.monotonic()
            with self.assertRaises(Busy):
                await self.publish(second, lock_timeout_ms=300)
            self.assertLess(time.monotonic() - started, 3)
            self.assertNotIn("f_note", await self.columns(table))
            self.assertEqual(await self.schema_states(station_id), {1: ("published", True), 2: ("draft", False)})
            self.assertEqual((await self.sql("select version from form_tables where station_id = :id", id=station_id))[0].version, 1)
        finally:
            await reader.close()

    async def test_two_forms_whose_table_names_collide_never_share_a_table(self):
        # Names come from the first 12 hex digits of the form id, so two ids can map to one name (contract section 9).
        first = await self.form([F("lot"), F("qty", "integer")])
        await self.do(entry.insert_record, self.access("a"), first, {"lot": "kept", "qty": 1})
        twin = uuid.UUID(first.hex[:12] + uuid.uuid4().hex[12:])
        self.assertNotEqual(twin, first)
        self.assertEqual(table_names(twin), table_names(first))
        async with self.Session() as db:
            from app.models.station import Station
            db.add(Station(id=twin, tenant_id=self.tenant_id, code="twin" + uuid.uuid4().hex[:6], name="twin", has_items=False))
            await db.commit()
        _, schema_id = await self.draft([F("other", "date")], station_id=twin)
        with self.assertRaises(DBAPIError):
            await self.publish(schema_id)
        # Nothing of the second form was recorded, and the first form's table and records are as they were.
        self.assertEqual(await self.sql("select 1 from form_tables where station_id = :id", id=twin), [])
        self.assertEqual(await self.schema_states(twin), {1: ("draft", False)})
        self.assertNotIn("f_other", await self.columns(table_names(first)[0]))
        rows = await self.do(entry.list_records, self.access("a"), first)
        self.assertEqual([row["values"] for row in rows], [{"lot": "kept", "qty": 1}])

    async def test_the_same_draft_published_at_once_from_several_sessions_is_published_once(self):
        station_id, schema_id = await self.draft([F("lot")])
        outcomes = await asyncio.gather(*(self.publish(schema_id) for _ in range(5)), return_exceptions=True)
        self.assertEqual(sum(isinstance(item, dict) for item in outcomes), 1, outcomes)
        self.assertTrue(all(isinstance(item, (dict, Rejected)) for item in outcomes), outcomes)
        self.assertEqual(await self.schema_states(station_id), {1: ("published", True)})
        self.assertEqual([row.version for row in await self.sql("select version from form_tables where station_id = :id", id=station_id)], [1])

    async def test_different_versions_published_at_once_leave_one_consistent_form(self):
        # Several sessions stand in for several processes: the advisory lock and the row locks belong to a session.
        station_id, base = await self.draft([F("lot")])
        await self.publish(base)
        drafts = []
        for extra in ("a", "b", "c", "d"):
            _, schema_id = await self.draft([F("lot"), F("note_" + extra)], station_id=station_id)
            drafts.append(schema_id)
        outcomes = await asyncio.gather(*(self.publish(schema_id) for schema_id in drafts), return_exceptions=True)
        succeeded = [item for item in outcomes if isinstance(item, dict)]
        # Each later version drops the field an earlier one added, so only the first to get the lock can go through.
        self.assertEqual(len(succeeded), 1, outcomes)
        self.assertTrue(all(isinstance(item, (dict, Rejected)) for item in outcomes), outcomes)
        states = await self.schema_states(station_id)
        self.assertEqual(sum(status == "published" for status, _ in states.values()), 1)
        self.assertEqual(sum(active for _, active in states.values()), 1)
        added = succeeded[0]["added"][0]
        columns = await self.columns(table_names(station_id)[0])
        self.assertEqual(sorted(name for name in columns if name.startswith("f_")), sorted(["f_lot", "f_" + added]))
        self.assertEqual([row.version for row in await self.sql("select version from form_tables where station_id = :id", id=station_id)], [2])

    async def test_a_failure_midway_undoes_the_whole_publish(self):
        station_id, schema_id = await self.draft([F("lot")], items=[F("roll")])
        record_table, item_table = table_names(station_id)
        # The record table can be created, the item table cannot: its name is taken by something unrelated.
        async with self.engine.begin() as connection:
            await connection.execute(text(f'create table "{item_table}" (unrelated integer)'))
        with self.assertRaises(DBAPIError):
            await self.publish(schema_id)
        self.assertFalse(await self.table_exists(record_table))
        self.assertEqual(await self.sql("select 1 from form_tables where station_id = :id", id=station_id), [])
        self.assertEqual(await self.schema_states(station_id), {1: ("draft", False)})
        self.assertEqual(set(await self.columns(item_table)), {"unrelated"})

    async def test_the_database_itself_allows_one_current_version_per_form(self):
        station_id = await self.form([F("lot")])
        await self.draft([F("lot"), F("note")], station_id=station_id)
        with self.assertRaises(IntegrityError):
            async with self.engine.begin() as connection:
                await connection.execute(text("update station_schemas set status = 'published' where station_id = :id"),
                                         {"id": station_id})
        with self.assertRaises(IntegrityError):
            async with self.engine.begin() as connection:
                await connection.execute(text("update station_schemas set status = 'live' where station_id = :id"),
                                         {"id": station_id})

    async def test_versions_marked_active_the_old_way_stop_being_active_when_a_version_is_published(self):
        # Seeding code of other Kits still writes is_active without a status. Such a version has no table behind it.
        station_id, legacy = await self.draft([F("name")])
        async with self.engine.begin() as connection:
            await connection.execute(text("update station_schemas set is_active = true where id = :id"), {"id": legacy})
        _, schema_id = await self.draft([F("lot")], station_id=station_id)
        await self.publish(schema_id)
        self.assertEqual(await self.schema_states(station_id), {1: ("draft", False), 2: ("published", True)})
