"""Forms the Composer delivered with the system (D229): published at installation, and the installation run again (an
upgrade, D213) never overwrites a form changed on site and never skips a conflict silently.

Why it matters: once installed, a delivered form is the site's. People change it on the forms screen and write records
under it; an upgrade that quietly put the delivered definition back would undo their change, and one that quietly
skipped it would leave the site believing the new definition was in. Every case below is what an installation decides
by the mark each delivered version carries (created_by composer-delivery, the fingerprint of its definition).
"""
import asyncio
import copy
import json
import secrets
import tempfile
from pathlib import Path

from sqlalchemy import text

from app.form_data import bundled, delivered
from app.form_data.definition import Rejected
from app.form_data.publish import lock_key, publish
from app.models.station import StationSchema

from support import DbCase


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
        real, calls = delivered.publish, []

        async def second_fails(db, **options):
            calls.append(options["schema_id"])
            if len(calls) == 2:
                raise Rejected("模擬的發布拒絕")
            return await real(db, **options)
        delivered.publish = second_fails
        try:
            with self.assertRaises(Rejected) as raised:
                await self.install()
        finally:
            delivered.publish = real
        self.assertIn(f"表單「P3 檢驗」（{self.c3}）", str(raised.exception))   # the form that failed is named
        self.assertEqual((await self.versions(self.c2), await self.versions(self.c3)), ([], []))
        self.assertEqual(await self.sql("select 1 from stations where tenant_id = :t", t=self.tenant_id), [])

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

    async def sql_write(self, query, **parameters):
        async with self.engine.begin() as connection:
            await connection.execute(text(query), parameters)
