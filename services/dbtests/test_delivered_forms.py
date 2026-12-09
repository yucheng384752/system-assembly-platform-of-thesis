"""Forms the Composer delivered with the system (D229): published at installation, and the installation run again (an
upgrade, D213) never overwrites a form changed on site and never skips a conflict silently.

Why it matters: once installed, a delivered form is the site's. People change it on the forms screen and write records
under it; an upgrade that quietly put the delivered definition back would undo their change, and one that quietly
skipped it would leave the site believing the new definition was in. Every case below is what an installation decides
by the mark each delivered version carries (created_by composer-delivery, the fingerprint of its definition).
"""
import asyncio
import contextlib
import copy
import io
import json
import os
import secrets
import tempfile
import uuid
from pathlib import Path
from unittest import mock

from sqlalchemy import text

from app.api import deps, routes_generic_forms
from app.form_data import bundled, delivered
from app.form_data.definition import Rejected
from app.form_data.publish import lock_key, publish
from app.models.core.edit_reason import EditReason
from app.models.core.tenant import Tenant
from app.models.station import StationSchema

from support import DbCase
from test_scopes import HttpCase


def field(key, label, kind="string", **extra):
    return {"fieldKey": key, "sourceName": label, "label": label, "type": kind, "required": False, **extra}


P2 = {"code": "form-3", "name": "P2 分條檢驗", "itemFields": None, "uniqueKeyFields": ["field_1", "field_2"], "recordFields": [
    field("field_1", "Semi-finished productsLOT NO", required=True), field("field_2", "Winder number", "decimal"),
    {**field("field_3", "Qaulity inspecrion"), "sourceName": " Qaulity inspecrion"}]}
P3 = {"code": "form-7", "name": "P3 檢驗", "itemFields": None, "uniqueKeyFields": [], "recordFields": [field("field_1", "lot no")]}


class DeliveredFormTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        # A form code is unique across the deployment (publish registers it for import jobs), and these tests share
        # one database, so each test delivers its forms under codes of its own.
        self.renew()

    def renew(self):
        tag = secrets.token_hex(4)
        self.P2, self.P3 = {**P2, "code": "f3-" + tag}, {**P3, "code": "f7-" + tag}
        self.c2, self.c3 = self.P2["code"], self.P3["code"]

    def deliver(self, *forms):
        """The definition files of a system package, as the assembler writes them (one per form)."""
        for old in self.folder.glob("*.json"):
            old.unlink()
        for form in forms:
            (self.folder / f"{form['code']}.json").write_text(json.dumps(form, ensure_ascii=False), encoding="utf-8")

    async def install(self):
        return await delivered.publish_delivered(self.Session, self.tenant_id, self.folder)

    async def versions(self, code):
        return await self.sql("select v.version, v.status, v.created_by, v.record_fields from station_schemas v join stations s on s.id = v.station_id "
                              "where s.tenant_id = :t and s.code = :c order by v.version", t=self.tenant_id, c=code)

    async def station(self, code):
        return (await self.sql("select id from stations where tenant_id = :t and code = :c", t=self.tenant_id, c=code))[0].id

    async def change_on_site(self, code, fields):
        """A person changes the form on the forms screen: a version that is not the delivery's, published."""
        _, schema_id = await self.draft(fields, station_id=await self.station(code), unique=P2["uniqueKeyFields"] if code == self.c2 else ())
        await self.publish(schema_id)

    async def test_the_first_installation_publishes_every_delivered_form_as_the_composer_defined_it(self):
        self.deliver(self.P2, self.P3)
        self.assertEqual(await self.install(), [self.c2, self.c3])
        rows = await self.versions(self.c2)
        self.assertEqual([(r.version, r.status, r.created_by) for r in rows], [(1, "published", "composer-delivery")])
        # Names, types, required, keys and the column titles of the files are those of the flow document.
        self.assertEqual(rows[0].record_fields, self.P2["recordFields"])
        table = (await self.sql("select record_table from form_tables where station_id = :s", s=await self.station(self.c2)))[0].record_table
        self.assertTrue((await self.sql("select to_regclass(:t) is not null as there", t=table))[0].there)

    async def test_running_the_installation_again_publishes_nothing_twice(self):
        self.deliver(self.P2, self.P3)
        await self.install()
        self.assertEqual(await self.install(), [])
        self.assertEqual(len(await self.versions(self.c2)), 1)

    async def test_a_form_changed_on_site_stays_as_the_site_left_it_while_the_delivery_is_unchanged(self):
        self.deliver(self.P2)
        await self.install()
        renamed = copy.deepcopy(self.P2["recordFields"])
        renamed[1]["label"] = "卷號"
        await self.change_on_site(self.c2, renamed)
        self.assertEqual(await self.install(), [])
        rows = await self.versions(self.c2)
        self.assertEqual([(r.version, r.status) for r in rows], [(1, "retired"), (2, "published")])
        self.assertEqual(rows[1].record_fields[1]["label"], "卷號")

    async def test_a_new_delivery_over_a_form_changed_on_site_fails_naming_the_form_and_writes_nothing(self):
        self.deliver(self.P2)
        await self.install()
        renamed = copy.deepcopy(self.P2["recordFields"])
        renamed[1]["label"] = "卷號"
        await self.change_on_site(self.c2, renamed)
        newer = copy.deepcopy(self.P2)
        newer["recordFields"].append(field("field_4", "Production Date", "date"))
        p1 = {**self.P3, "code": "f1-" + secrets.token_hex(4), "name": "P1 押出"}
        self.deliver(newer, p1)
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertIn(f"表單「P2 分條檢驗」（{self.c2}）", str(raised.exception))
        self.assertIn("現場已改過", str(raised.exception))
        # Nothing at all: the site's version is untouched and the other, harmless form was not created either.
        self.assertEqual(len(await self.versions(self.c2)), 2)
        self.assertEqual(await self.versions(p1["code"]), [])

    async def initialize(self, publish_delivered):
        """The installation step itself (app.system_init) for this test's tenant, with what it prints. The Kits' own
        forms are left out: their code is registered once per deployment, and another test installs them."""
        from app import system_init

        settings = {"DEFAULT_TENANT_ID": str(self.tenant_id), "SYSTEM_ID": "dbtests-" + secrets.token_hex(4)}
        printed = io.StringIO()
        with mock.patch.dict(os.environ, settings), mock.patch.object(bundled, "publish_bundled", mock.AsyncMock()), \
                mock.patch.object(delivered, "publish_delivered", publish_delivered), contextlib.redirect_stdout(printed):
            try:
                await system_init.initialize()
            except Exception as error:
                return error, printed.getvalue()
        return None, printed.getvalue()

    async def test_the_installation_step_says_in_one_line_which_forms_it_could_not_publish(self):
        # The installation engine throws away what this step prints (it can hold credentials) and, after an upgrade
        # is undone, nothing is left to run again. The one line it reads must carry the forms and the reason (D232).
        self.deliver(self.P2)
        await self.install()
        renamed = copy.deepcopy(self.P2["recordFields"])
        renamed[1]["label"] = "卷號"
        await self.change_on_site(self.c2, renamed)
        newer = copy.deepcopy(self.P2)
        newer["recordFields"].append(field("field_4", "Production Date", "date"))
        self.deliver(newer)
        real = delivered.publish_delivered
        error, printed = await self.initialize(lambda sessions, tenant: real(sessions, tenant, self.folder))
        self.assertIsInstance(error, Rejected, "the installation still fails")
        marked = [line for line in printed.splitlines() if line.startswith("SYSTEM_INIT_REASON ")]
        self.assertEqual(len(marked), 1, printed)
        said = json.loads(marked[0][len("SYSTEM_INIT_REASON "):])
        self.assertEqual((set(said), said["version"], said["kind"]), ({"version", "kind", "reason"}, 1, "forms"))
        self.assertEqual(said["reason"], str(error))
        self.assertIn(f"表單「P2 分條檢驗」（{self.c2}）", said["reason"])
        self.assertIn("現場已改過", said["reason"])
        self.assertEqual(len(await self.versions(self.c2)), 2, "and nothing was written")

    async def test_the_installation_step_says_nothing_of_a_failure_that_is_not_about_forms(self):
        # An error of the database or of the system can carry a connection string: it never goes on that line.
        async def broken(sessions, tenant):
            raise RuntimeError("could not connect to postgresql://app:not-a-real-password@postgres/app")
        error, printed = await self.initialize(broken)
        self.assertIsInstance(error, RuntimeError)
        self.assertNotIn("SYSTEM_INIT_REASON", printed)
        self.assertNotIn("not-a-real-password", printed)

    async def test_a_code_taken_by_a_form_that_was_not_delivered_is_a_conflict(self):
        # A form made on the forms screen (or shipped by a Kit) under the same code is the site's, not the delivery's.
        await self.form([field("field_1", "x")], code=self.c3)
        self.deliver(self.P3)
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertIn(f"表單「P3 檢驗」（{self.c3}）", str(raised.exception))
        self.assertIn("不是由設定交付包建立的", str(raised.exception))
        self.assertEqual(len(await self.versions(self.c3)), 1)

    async def test_a_new_delivery_that_only_adds_a_field_is_published_over_an_unchanged_form(self):
        self.deliver(self.P2)
        await self.install()
        newer = copy.deepcopy(self.P2)
        newer["recordFields"].append(field("field_4", "Production Date", "date"))
        self.deliver(newer)
        self.assertEqual(await self.install(), [self.c2])
        rows = await self.versions(self.c2)
        self.assertEqual([(r.version, r.status, r.created_by) for r in rows],
                         [(1, "retired", "composer-delivery"), (2, "published", "composer-delivery")])
        self.assertEqual(await self.install(), [])   # and it is now the one delivered

    async def test_a_new_delivery_an_installation_may_not_publish_fails_with_its_changes_named(self):
        # Why: an engineer's change (a type) cannot go over a form with records at all, and a second-tier change (a
        # field made required) needs a person to see its impact check first (D214). An installation has no person.
        for label, change, said in (("type", lambda fields: fields[1].update(type="integer"), "型別"),
                                    ("required", lambda fields: fields[2].update(required=True), "必填")):
            with self.subTest(label):
                self.tenant_id = await self.new_tenant()
                self.renew()
                self.deliver(self.P2)
                await self.install()
                newer = copy.deepcopy(self.P2)
                change(newer["recordFields"])
                self.deliver(newer)
                with self.assertRaises(Rejected) as raised:
                    await self.install()
                self.assertIn(f"（{self.c2}）", str(raised.exception))
                self.assertIn(said, str(raised.exception))
                self.assertEqual(len(await self.versions(self.c2)), 1)

    async def test_a_system_delivered_without_forms_does_nothing(self):
        self.assertEqual(await delivered.publish_delivered(self.Session, self.tenant_id, self.folder / "missing"), [])
        self.assertEqual(await delivered.publish_delivered(self.Session, self.tenant_id, self.folder), [])

    # ── what the scan of 2026-11-27 asked for ─────────────────────────────────────────────────────────────────────────

    async def test_when_a_later_form_fails_to_publish_the_earlier_one_is_not_left_behind(self):
        # Why: "nothing written" must hold even when the refusal comes from the publish itself, after an earlier form of
        # the same delivery was already saved; otherwise a failed installation leaves half a delivery in the database.
        self.deliver(self.P2, self.P3)
        real, calls, made = delivered.publish, [], {}

        async def second_fails(db, **options):
            calls.append(options["schema_id"])
            if len(calls) == 2:
                raise Rejected("模擬的發布拒絕")
            done = await real(db, **options)
            # What the first publish made inside the transaction, to look for after the rollback.
            made["table"] = await db.scalar(text("select record_table from form_tables f join stations s on s.id = f.station_id "
                                                 "where s.code = :c"), {"c": self.c2})
            return done
        delivered.publish = second_fails
        try:
            with self.assertRaises(Rejected) as raised:
                await self.install()
        finally:
            delivered.publish = real
        self.assertIn(f"表單「P3 檢驗」（{self.c3}）", str(raised.exception))   # the form that failed is named
        self.assertEqual((await self.versions(self.c2), await self.versions(self.c3)), ([], []))
        self.assertEqual(await self.sql("select 1 from stations where tenant_id = :t", t=self.tenant_id), [])
        # Nor anything the first publish made: its table, its import registration (table_registry, schema_versions).
        self.assertTrue(made["table"])
        self.assertFalse((await self.sql("select to_regclass(:t) is not null as there", t=made["table"]))[0].there)
        self.assertEqual(await self.sql("select 1 from table_registry where table_code = :c", c=self.c2), [])
        self.assertEqual(await self.sql("select 1 from schema_versions where schema_json->>'station_schema_id' = :s",
                                        s=str(calls[0])), [])

    async def test_a_form_held_too_long_fails_naming_it_and_writes_nothing(self):
        # Why: an installation waits only so long for a form someone else is working on (another installation on the
        # code, a person on the forms screen). When the wait runs out, the person running it must learn which form, that
        # nothing was written and to try again; not get a raw database error.
        self.deliver(self.P2)
        await self.install()
        station_id = await self.station(self.c2)
        newer = copy.deepcopy(self.P2)
        newer["recordFields"].append(field("field_4", "Production Date", "date"))
        p3 = {**self.P3, "code": "f9-" + secrets.token_hex(4)}   # sorts after P2: planned after the held form is looked at
        # The code of a form not yet in the system (held by another installation), and the publish lock of a form that is
        # (held by the forms screen); each time the other form of the delivery is harmless and must not be written either.
        cases = (("code", delivered.code_lock(self.c3), self.P3, (newer, self.P3)),
                 ("form", lock_key(station_id), newer, (newer, p3)))
        for what, key, form, delivery in cases:
            with self.subTest(what):
                holding, release = asyncio.Event(), asyncio.Event()

                async def someone():
                    async with self.Session() as db:
                        await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})
                        holding.set()
                        await release.wait()
                        await db.rollback()

                held = asyncio.create_task(someone())
                await holding.wait()
                self.deliver(*delivery)
                try:
                    with self.assertRaises(delivered.Busy) as raised:
                        await delivered.publish_delivered(self.Session, self.tenant_id, self.folder, lock_timeout_ms=200)
                finally:
                    release.set()
                    await held
                said = str(raised.exception)
                self.assertIn(f"表單「{form['name']}」（{form['code']}）正在被使用", said)
                self.assertIn("這次沒有寫入任何表單，請稍後再執行一次", said)
                self.assertEqual(len(await self.versions(self.c2)), 1)
                self.assertEqual((await self.versions(self.c3), await self.versions(p3["code"])), ([], []))

    async def test_a_code_held_by_a_published_form_of_another_tenant_is_a_conflict_before_anything_is_written(self):
        # Why: a code is unique across the deployment; finding that out in the middle of writing is what left half a
        # delivery behind. The check comes first and names the form.
        other = await self.new_tenant()
        _, schema_id = await self.draft([field("field_1", "x")], code=self.c3, tenant_id=other)
        await self.publish(schema_id, tenant_id=other)
        self.deliver(self.P2, self.P3)
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertIn(f"（{self.c3}）：這個代碼已被同一套系統裡另一個租戶的已發布表單使用", str(raised.exception))
        self.assertEqual(await self.versions(self.c2), [])

    async def test_a_site_change_made_while_the_installation_waits_is_seen_and_not_overwritten(self):
        # Why: what the installation decides must be what is true when it writes. A person publishing on the forms
        # screen holds the form's lock; the installation waits for it, reads the form again, finds the change and
        # refuses, instead of publishing the delivered definition over the version just published.
        self.deliver(self.P2)
        await self.install()
        station_id = await self.station(self.c2)
        renamed = copy.deepcopy(self.P2["recordFields"])
        renamed[1]["label"] = "卷號"
        holding, release = asyncio.Event(), asyncio.Event()

        async def person():
            async with self.Session() as db:
                await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key(station_id)})
                holding.set()
                await release.wait()
                version = await db.scalar(text("select max(version) from station_schemas where station_id = :s"), {"s": station_id})
                draft = StationSchema(station_id=station_id, version=version + 1, status="draft", is_active=False,
                                      record_fields=renamed, item_fields=None, unique_key_fields=P2["uniqueKeyFields"], created_by="site-user")
                db.add(draft)
                await db.flush()
                await publish(db, tenant_id=self.tenant_id, schema_id=draft.id, commit=False)
                await db.commit()

        site = asyncio.create_task(person())
        await holding.wait()
        newer = copy.deepcopy(self.P2)
        newer["recordFields"].append(field("field_4", "Production Date", "date"))
        self.deliver(newer)
        installing = asyncio.create_task(self.install())
        await asyncio.sleep(0.5)          # the installation is now waiting for the form's lock
        self.assertFalse(installing.done())
        release.set()
        await site
        with self.assertRaises(Rejected) as raised:
            await installing
        self.assertIn("現場已改過", str(raised.exception))
        rows = await self.versions(self.c2)
        self.assertEqual([(r.version, r.status, r.created_by) for r in rows],
                         [(1, "retired", "composer-delivery"), (2, "published", "site-user")])

    async def test_a_delivered_form_and_a_kit_form_never_take_each_other_over(self):
        # Why: one code, two owners. A Kit's definition published over a delivered form undoes the delivery (and any
        # site change) while the installation reports success; so both directions are refused, naming the form.
        kit = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (kit / "p.json").write_text(json.dumps({**self.P3, "name": "內附的表單"}, ensure_ascii=False), encoding="utf-8")
        self.deliver(self.P3)
        with self.assertRaises(Rejected) as raised:
            delivered.check_overlap(kit, self.folder)
        self.assertIn(f"表單「P3 檢驗」（{self.c3}） 與內附的「內附的表單」", str(raised.exception))
        await self.install()                               # delivered first (an older package had no such Kit form)
        with self.assertRaises(Rejected) as raised:
            await bundled.publish_bundled(self.Session, self.tenant_id, kit)
        self.assertIn(f"（{self.c3}）的代碼已被設定交付包建立的表單使用", str(raised.exception))
        self.assertEqual(len(await self.versions(self.c3)), 1)

    async def test_a_new_name_of_a_delivered_form_is_taken_and_a_name_changed_on_site_is_kept(self):
        # Why: the name is part of what the Composer delivers. An upgrade that only renames the form must rename it
        # (not report success and leave the old name), and a name a person changed on site is the site's, like a field.
        self.deliver(self.P2)
        await self.install()
        self.deliver({**self.P2, "name": "P2 分條檢驗（新名稱）"})
        self.assertEqual(await self.install(), [self.c2])
        self.assertEqual((await self.sql("select name from stations where id = :s", s=await self.station(self.c2)))[0].name, "P2 分條檢驗（新名稱）")
        self.assertEqual(await self.install(), [])
        await self.sql_write("update stations set name = '現場取的名稱' where id = :s", s=await self.station(self.c2))
        self.assertEqual(await self.install(), [])        # the delivery did not change: the site's name stays
        newer = {**self.P2, "name": "P2 分條檢驗（新名稱）", "recordFields": [*self.P2["recordFields"], field("field_4", "Production Date", "date")]}
        self.deliver(newer)
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertIn("名稱改為「現場取的名稱」", str(raised.exception))
        self.assertEqual((await self.sql("select name from stations where id = :s", s=await self.station(self.c2)))[0].name, "現場取的名稱")

    async def test_a_rename_made_while_the_installation_waits_is_seen_and_kept(self):
        # Why: the name is decided on like the fields. A form read before its lock was had keeps the name it had then, so
        # a rename committed while the installation waited would be taken for "not changed on site" and overwritten.
        self.deliver(self.P2)
        await self.install()
        station_id = await self.station(self.c2)
        holding, release = asyncio.Event(), asyncio.Event()

        async def person():
            async with self.Session() as db:
                await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key(station_id)})
                holding.set()
                await release.wait()
                await db.execute(text("update stations set name = '現場取的名稱' where id = :s"), {"s": station_id})
                await db.commit()

        site = asyncio.create_task(person())
        await holding.wait()
        self.deliver({**self.P2, "recordFields": [*self.P2["recordFields"], field("field_4", "Production Date", "date")]})
        installing = asyncio.create_task(self.install())
        await asyncio.sleep(0.5)          # the installation has read the form and waits for its lock
        self.assertFalse(installing.done())
        release.set()
        await site
        with self.assertRaises(Rejected) as raised:
            await installing
        self.assertIn("名稱改為「現場取的名稱」", str(raised.exception))
        self.assertEqual(len(await self.versions(self.c2)), 1)
        self.assertEqual((await self.sql("select name from stations where id = :s", s=station_id))[0].name, "現場取的名稱")

    async def sql_write(self, query, **parameters):
        async with self.engine.begin() as connection:
            await connection.execute(text(query), parameters)


class DeliveredFormScreenTests(HttpCase):
    """The forms screen, over HTTP on this database, while an installation publishes a delivered form."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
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
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.shipped = {**P3, "code": "f7-" + secrets.token_hex(4)}

    def deliver(self, form):
        for old in self.folder.glob("*.json"):
            old.unlink()
        (self.folder / f"{form['code']}.json").write_text(json.dumps(form, ensure_ascii=False), encoding="utf-8")

    async def test_a_draft_saved_on_the_screen_while_the_installation_writes_comes_after_it(self):
        # Why: the installation decides "no draft waiting, publish the new definition" and then writes. A draft a person
        # saves in between would be left behind a delivered version published over it, the person's work silently
        # outdated. Saving a draft takes the form's publish lock, so it waits until the installation has committed and
        # is saved as the version after the delivered one.
        self.deliver(self.shipped)
        await delivered.publish_delivered(self.Session, self.tenant_id, self.folder)
        self.deliver({**self.shipped, "recordFields": [*self.shipped["recordFields"], field("field_2", "Production Date", "date")]})
        decided, go_on = asyncio.Event(), asyncio.Event()
        real = delivered._write

        async def write_later(*arguments):
            decided.set()             # every form decided on, its locks held, nothing written yet
            await go_on.wait()
            return await real(*arguments)
        delivered._write = write_later
        try:
            installing = asyncio.create_task(delivered.publish_delivered(self.Session, self.tenant_id, self.folder))
            await decided.wait()
            saving = asyncio.create_task(self.client.put(
                f"/api/forms/{self.shipped['code']}/schema", headers=self.admin,
                json={"fields": [{"name": "lot no", "type": "string"}], "reason_id": self.reason}))
            await asyncio.sleep(0.5)
            self.assertFalse(saving.done())        # the draft waits for the installation
            go_on.set()
            self.assertEqual(await installing, [self.shipped["code"]])
            saved = await saving
        finally:
            delivered._write = real
        self.assertEqual(saved.status_code, 200, saved.text)
        rows = await self.sql("select v.version, v.status, v.created_by from station_schemas v join stations s on s.id = v.station_id "
                              "where s.tenant_id = :t and s.code = :c order by v.version", t=self.tenant_id, c=self.shipped["code"])
        self.assertEqual([(r.version, r.status) for r in rows], [(1, "retired"), (2, "published"), (3, "draft")])
        self.assertEqual([r.created_by for r in rows][:2], ["composer-delivery", "composer-delivery"])


ITEM_FORM = {"code": "f3", "name": "P2 分條檢驗（含明細）", "uniqueKeyFields": ["field_1"],
             "recordFields": [field("field_1", "批號", required=True), field("field_2", "材料")],
             "itemFields": [field("field_3", "收卷機號", "integer", required=True), field("field_4", "板寬", "decimal")]}


def csv(*rows):
    return ("\n".join(["批號,材料,收卷機號,板寬", *rows]) + "\n").encode("utf-8")


class DeliveredItemFormTests(HttpCase):
    """D255: a form the Composer delivered with item fields, installed and filled through the upload page.

    Why it matters: a lot whose rows (rolls, machines, moulds) are items is one record with many item rows. A delivered
    form that could only be one-row-one-record made item judgments and the lot trace impossible to deliver. The cases are
    what the installation and the upload page do with such a definition, written in the shape the assembler writes
    (services/package/delivered-forms.mjs)."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
        tenant_id = self.tenant_id

        async def this_tenant():
            async with self.Session() as db:
                return await db.get(Tenant, tenant_id)
        self.app.dependency_overrides[deps.get_current_tenant] = this_tenant
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.item_form = {**ITEM_FORM, "code": "f3-" + secrets.token_hex(4)}
        self.code = self.item_form["code"]
        self.alice = await self.headers(await self.role(self.line_a, grants=("forms.read", "forms.import")))

    def deliver(self, form):
        for old in self.folder.glob("*.json"):
            old.unlink()
        (self.folder / f"{form['code']}.json").write_text(json.dumps(form, ensure_ascii=False), encoding="utf-8")

    async def install(self):
        return await delivered.publish_delivered(self.Session, self.tenant_id, self.folder)

    async def upload(self, content):
        return await self.client.post(f"/api/forms/{self.code}/upload", headers=self.alice, files={"file": ("p2.csv", content, "text/csv")})

    async def tables(self):
        rows = await self.sql("select f.record_table, f.item_table from form_tables f join stations s on s.id = f.station_id "
                              "where s.tenant_id = :t and s.code = :c", t=self.tenant_id, c=self.code)
        return rows[0].record_table, rows[0].item_table

    async def count(self, table):
        return (await self.sql(f'select count(*) as n from "{table}"'))[0].n

    async def test_a_delivered_form_with_items_is_published_with_items(self):
        self.deliver(self.item_form)
        self.assertEqual(await self.install(), [self.code])
        station = (await self.sql("select has_items from stations where tenant_id = :t and code = :c", t=self.tenant_id, c=self.code))[0]
        self.assertTrue(station.has_items)
        version = (await self.sql("select v.status, v.record_fields, v.item_fields, v.unique_key_fields from station_schemas v "
                                  "join stations s on s.id = v.station_id where s.tenant_id = :t and s.code = :c", t=self.tenant_id, c=self.code))[0]
        self.assertEqual((version.status, version.record_fields, version.item_fields, version.unique_key_fields),
                         ("published", self.item_form["recordFields"], self.item_form["itemFields"], ["field_1"]))
        self.assertTrue((await self.tables())[1])
        self.assertEqual(await self.install(), [])           # and installing again changes nothing

    async def test_rows_with_one_key_become_one_record_with_many_items(self):
        self.deliver(self.item_form)
        await self.install()
        done = await self.upload(csv("L1,PET,1,10.5", "L1,PET,2,10.6", "L1,PET,3,10.4", "L2,PP,1,9.9"))
        self.assertEqual(done.status_code, 200, done.text)
        body = done.json()
        self.assertEqual((body["imported_records"], body["imported_items"], body["errors"]), (2, 4, []))
        record_table, item_table = await self.tables()
        self.assertEqual((await self.count(record_table), await self.count(item_table)), (2, 4))

    async def test_rows_of_one_key_that_disagree_on_a_record_field_refuse_the_whole_file_and_name_the_rows(self):
        # Why: the record fields of a group are taken from one row; if the rows disagree, taking the first would
        # silently drop what the others said.
        self.deliver(self.item_form)
        await self.install()
        done = await self.upload(csv("L1,PET,1,10.5", "L9,PP,1,9.9", "L1,PP,2,10.6"))
        self.assertEqual(done.status_code, 422, done.text)
        detail = done.json()["detail"]
        self.assertEqual(sorted(error["row"] for error in detail["errors"]), [1, 3])
        self.assertIn("不一致", str(detail["errors"]))
        self.assertIn("整個檔案都沒有寫入", detail["message"])
        record_table, item_table = await self.tables()
        self.assertEqual((await self.count(record_table), await self.count(item_table)), (0, 0))

    async def test_an_installed_form_without_items_is_not_given_items_by_a_later_delivery_and_nothing_is_written(self):
        # Why: items live in a table of their own; adding them to a published form would need its rows moved. The
        # installation names what it cannot do and writes nothing (D255 design 4.4: only the refusal is built).
        plain = {**self.item_form, "itemFields": None, "recordFields": [*self.item_form["recordFields"], field("field_3", "收卷機號", "integer")]}
        self.deliver(plain)
        await self.install()
        self.deliver(self.item_form)
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertIn(f"（{self.code}）", str(raised.exception))
        self.assertIn("增加或移除明細", str(raised.exception))
        rows = await self.sql("select v.version, v.status, v.item_fields from station_schemas v join stations s on s.id = v.station_id "
                              "where s.tenant_id = :t and s.code = :c order by v.version", t=self.tenant_id, c=self.code)
        self.assertEqual([(r.version, r.status, r.item_fields) for r in rows], [(1, "published", None)])
        self.assertIsNone((await self.tables())[1])
