"""The links between forms the Composer delivered with the system (D256): written at installation, kept in step with
the delivery on every upgrade, never over a link made at the site, and never skipped silently.

Why it matters: a link decides which records are taken to be the same lot at the station before and after. A link
written wrongly is worse than none: records that do not belong together are shown as one lot. And a link that failed
to arrive without a word leaves the site believing its trace is complete. So an installation writes every delivered
link exactly, or none and says which and why; and an upgrade tells the delivery's links (created_by
composer-delivery) from the site's own, which it never changes.

Needs a system assembled with station-data-link-kit (as the rest of the suite does, see README.md).
"""
import asyncio
import contextlib
import io
import json
import os
import secrets
import sys
import tempfile
import uuid
from pathlib import Path
from unittest import mock

from sqlalchemy import select, text

from app.form_data import bundled, delivered, entry
from app.form_data.definition import Rejected
from app.models.form_link import FormLink
from app.services import delivered_links
from app.services.form_links import linked_records

from support import DbCase, F


class DeliveredLinkTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "form-links.json"
        # A form code is unique across the deployment and the tests share one database: codes of this test's own.
        tag = secrets.token_hex(4)
        self.a, self.b, self.c = "a-" + tag, "b-" + tag, "c-" + tag
        self.id = {
            self.a: await self.form([F("lot"), F("qty", "integer"), F("note")], unique=["lot"], code=self.a),
            self.b: await self.form([F("lot"), F("parent"), F("qty", "integer")], unique=["lot"], code=self.b),
            self.c: await self.form([F("lot")], unique=["lot"], code=self.c),
        }

    def link(self, source, target, rules=(("lot", "lot"),), relation="rel-1"):
        return {"relationId": relation, "fromCode": source, "toCode": target,
                "rules": [{"from": left, "to": right} for left, right in rules], "sortOrder": 0}

    def deliver(self, *links, flow="default"):
        """The file of a system package a delivery was merged into, as the assembler writes it. A delivery without
        relations carries the file all the same, with an empty list."""
        self.file.write_text(json.dumps({"format": "composer-delivered-form-links", "version": 1, "flowCode": flow,
                                         "links": list(links)}, ensure_ascii=False), encoding="utf-8")

    def no_delivery(self):
        """A system package no delivery was merged into (a Kit update only): it carries no links file."""
        self.file.unlink(missing_ok=True)

    async def install(self):
        return await delivered_links.apply_delivered_links(self.Session, self.tenant_id, self.file)

    async def links(self):
        """What the tenant's links are: {(from code, to code, flow): (rules as pairs, created_by, id)}."""
        code = {station: code for code, station in self.id.items()}
        rows = await self.sql("select id, from_station_id, to_station_id, flow_code, rules, created_by, sort_order from form_links "
                              "where tenant_id = :t order by sort_order", t=self.tenant_id)
        return {(code[r.from_station_id], code[r.to_station_id], r.flow_code, r.sort_order):
                ([(p["from"], p["to"]) for p in r.rules], r.created_by, r.id) for r in rows}

    async def site_link(self, source, target, rules=(("lot", "lot"),), flow="default", sort_order=0):
        """A link a person at the site set up (no mark), as the route that sets one up stores it."""
        async with self.Session() as db:
            link = FormLink(id=uuid.uuid4(), tenant_id=self.tenant_id, from_station_id=self.id[source], to_station_id=self.id[target],
                            flow_code=flow, rules=[{"from": left, "to": right} for left, right in rules], sort_order=sort_order)
            db.add(link)
            await db.commit()
            return link.id

    async def refused(self):
        """The installation is refused; returns what it says. Whatever was there before must be there unchanged."""
        before = await self.links()
        with self.assertRaises(Rejected) as raised:
            await self.install()
        self.assertEqual(await self.links(), before, "a refused installation wrote something")
        self.assertIn("這次沒有寫入任何關聯", str(raised.exception))
        return str(raised.exception)

    # ── a first installation, and the same installation again ────────────────────────────────────────────────────────

    async def test_the_first_installation_writes_every_delivered_link_and_records_are_read_across_it(self):
        self.deliver(self.link(self.a, self.b, relation="rel-1"), self.link(self.b, self.c, (("parent", "lot"),), relation="rel-2"))
        self.assertEqual(await self.install(), {"created": 2, "updated": 0, "deleted": 0})
        found = await self.links()
        self.assertEqual({key: value[:2] for key, value in found.items()}, {
            (self.a, self.b, "default", 0): ([("lot", "lot")], "composer-delivery"),
            (self.b, self.c, "default", 0): ([("parent", "lot")], "composer-delivery")})
        # The link does what a link is for: the record of the next form with the same lot, and no other.
        mine = await self.do(entry.insert_record, self.access("line"), self.id[self.a], {"lot": "L1", "qty": 1})
        await self.do(entry.insert_record, self.access("line"), self.id[self.b], {"lot": "L1", "parent": "M1", "qty": 5})
        await self.do(entry.insert_record, self.access("line"), self.id[self.b], {"lot": "L2", "parent": "M1", "qty": 6})
        async with self.Session() as db:
            link = await db.get(FormLink, found[(self.a, self.b, "default", 0)][2])
            total, rows = await linked_records(db, self.access("line"), link, mine["id"], cache=self.cache)
        self.assertEqual((total, [row["values"]["qty"] for row in rows]), (1, [5]))

    async def test_running_the_installation_again_adds_nothing_and_changes_nothing(self):
        self.deliver(self.link(self.a, self.b))
        await self.install()
        before = await self.links()
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 0})
        self.assertEqual(await self.links(), before)

    async def test_an_upgrade_with_a_package_no_delivery_was_merged_into_keeps_every_link(self):
        # Why: an operator who only updates the Kits upgrades with a package that never went through the merge of a
        # delivery. It carries no links file. Reading that as "the delivery has no relation" would remove every link
        # the earlier delivery brought, in every flow, with the upgrade reported as a success and nothing shown.
        # "No setting was given" is not "clear the setting".
        self.deliver(self.link(self.a, self.b))
        await self.install()
        site = await self.site_link(self.a, self.c, flow="qc")
        before = await self.links()
        self.assertEqual(sorted(value[1] or "site" for value in before.values()), ["composer-delivery", "site"])
        self.no_delivery()
        self.assertIsNone(await self.install())
        self.assertEqual(await self.links(), before)
        self.assertEqual(before[(self.a, self.c, "qc", 0)][2], site)
        # The installation step itself, not only the function it calls.
        error, printed = await self.initialize()
        self.assertIsNone(error, printed)
        self.assertEqual(await self.links(), before)

    async def test_a_delivery_that_says_it_has_no_relation_removes_the_last_delivered_link_and_only_that(self):
        # The other half: the last relation dropped in the Composer must go, or it keeps joining records in the trace
        # with no screen that shows it. The delivery says so with an empty list.
        self.deliver(self.link(self.a, self.b))
        await self.install()
        site = await self.site_link(self.a, self.c, flow="qc")
        self.deliver()
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 1})
        self.assertEqual({key: value[2] for key, value in (await self.links()).items()}, {(self.a, self.c, "qc", 0): site})
        # On a system that never had a delivered link, the same delivery changes nothing.
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 0})

    # ── an upgrade: the delivery's links follow the delivery, the site's own are never touched ───────────────────────

    async def test_a_new_delivery_with_other_fields_changes_the_delivered_link_in_place(self):
        self.deliver(self.link(self.a, self.b))
        await self.install()
        first = (await self.links())[(self.a, self.b, "default", 0)]
        self.deliver(self.link(self.a, self.b, (("lot", "parent"),)))
        self.assertEqual(await self.install(), {"created": 0, "updated": 1, "deleted": 0})
        self.assertEqual((await self.links())[(self.a, self.b, "default", 0)], ([("lot", "parent")], "composer-delivery", first[2]))

    async def test_a_relation_the_new_delivery_dropped_is_removed_and_the_sites_own_links_stay(self):
        self.deliver(self.link(self.a, self.b, relation="rel-1"), self.link(self.b, self.c, relation="rel-2"))
        await self.install()
        site = await self.site_link(self.a, self.c, flow="qc")
        self.deliver(self.link(self.a, self.b, relation="rel-1"))
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 1})
        found = await self.links()
        self.assertEqual(sorted(found), sorted([(self.a, self.b, "default", 0), (self.a, self.c, "qc", 0)]))
        self.assertEqual(found[(self.a, self.c, "qc", 0)], ([("lot", "lot")], None, site))
        # A delivery with no relation at all (an empty list): the last delivered link goes, the site's still stays.
        self.deliver()
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 1})
        self.assertEqual(list(await self.links()), [(self.a, self.c, "qc", 0)])

    async def test_removing_a_delivered_link_removes_no_record(self):
        self.deliver(self.link(self.a, self.b))
        await self.install()
        await self.do(entry.insert_record, self.access("line"), self.id[self.a], {"lot": "K1", "qty": 1})
        await self.do(entry.insert_record, self.access("line"), self.id[self.b], {"lot": "K1", "parent": "M", "qty": 2})
        self.deliver()
        await self.install()
        for code in (self.a, self.b):
            self.assertEqual(await self.do(entry.count_records, self.access("line"), self.id[code]), 1)

    async def test_a_link_the_site_made_with_the_same_fields_is_left_alone_and_stays_the_sites(self):
        site = await self.site_link(self.a, self.b)
        self.deliver(self.link(self.a, self.b))
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 0})
        self.assertEqual(await self.links(), {(self.a, self.b, "default", 0): ([("lot", "lot")], None, site)})
        # Not taken over: when the delivery later drops the relation, the site's link is still there.
        self.deliver()
        await self.install()
        self.assertEqual(await self.links(), {(self.a, self.b, "default", 0): ([("lot", "lot")], None, site)})

    async def test_a_link_the_site_made_with_other_fields_is_a_conflict_that_names_it_and_writes_nothing(self):
        await self.site_link(self.a, self.b, (("lot", "parent"),))
        # The second link of the delivery is harmless; it must not be written either.
        self.deliver(self.link(self.a, self.b, relation="rel-1"), self.link(self.b, self.c, relation="rel-2"))
        said = await self.refused()
        self.assertIn(f"關聯 rel-1（表單「form」（{self.a}）到表單「form」（{self.b}））", said)
        self.assertIn("現場已為這兩張表單建立了欄位不同的關聯", said)
        self.assertNotIn("rel-2", said)

    async def test_a_delivery_that_names_another_flow_takes_its_links_out_of_the_flow_it_left(self):
        # Why: the delivered links are the delivery's wherever they are. If a later delivery wrote them under another
        # flow and the old ones stayed, the trace of the old flow would go on joining records by links no delivery
        # carries any more, with nothing on the site that shows them. The site's own links of either flow stay.
        self.deliver(self.link(self.a, self.b))
        await self.install()
        site_default = await self.site_link(self.b, self.c)
        site_qc = await self.site_link(self.a, self.c, flow="qc")
        self.deliver(self.link(self.a, self.b), flow="qc")
        self.assertEqual(await self.install(), {"created": 1, "updated": 0, "deleted": 1})
        found = await self.links()
        self.assertEqual({key: value[1] for key, value in found.items()}, {
            (self.a, self.b, "qc", 0): "composer-delivery", (self.b, self.c, "default", 0): None, (self.a, self.c, "qc", 0): None})
        self.assertEqual((found[(self.b, self.c, "default", 0)][2], found[(self.a, self.c, "qc", 0)][2]), (site_default, site_qc))

    async def test_a_relation_turned_round_in_the_composer_replaces_the_link_of_the_other_direction(self):
        # A link has a direction (which form comes first in the trace). Turned round, it is another link: the old one
        # goes and the new one is added, in one installation, and the two never stand together as a loop.
        self.deliver(self.link(self.a, self.b))
        await self.install()
        first = (await self.links())[(self.a, self.b, "default", 0)][2]
        self.deliver(self.link(self.b, self.a))
        self.assertEqual(await self.install(), {"created": 1, "updated": 0, "deleted": 1})
        found = await self.links()
        self.assertEqual(list(found), [(self.b, self.a, "default", 0)])
        self.assertNotEqual(found[(self.b, self.a, "default", 0)][2], first)

    async def test_the_same_pairs_of_fields_in_another_order_are_the_same_link(self):
        # Why: every pair must hold, so their order says nothing. Taking another order for another link would rewrite
        # the delivered link at every upgrade, and report a conflict with a link the site set up with the same fields.
        one, other = (("lot", "lot"), ("qty", "qty")), (("qty", "qty"), ("lot", "lot"))
        self.deliver(self.link(self.a, self.b, one))
        await self.install()
        self.deliver(self.link(self.a, self.b, other))
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 0})
        await self.site_link(self.a, self.b, one, flow="qc")
        self.deliver(self.link(self.a, self.b, other), flow="qc")
        # The site's link with the same fields: no conflict, left alone; the delivered link of the other flow goes.
        self.assertEqual(await self.install(), {"created": 0, "updated": 0, "deleted": 1})

    async def test_links_over_numbers_and_dates_are_written_and_join_by_value(self):
        tag = secrets.token_hex(4)
        first = await self.form([F("lot"), F("width", "decimal"), F("made", "date")], unique=["lot"], code="n-" + tag)
        second = await self.form([F("lot"), F("width", "decimal"), F("made", "date")], unique=["lot"], code="m-" + tag)
        self.id.update({"n-" + tag: first, "m-" + tag: second})
        self.deliver(self.link("n-" + tag, "m-" + tag, (("width", "width"), ("made", "made"))))
        self.assertEqual(await self.install(), {"created": 1, "updated": 0, "deleted": 0})
        mine = await self.do(entry.insert_record, self.access("line"), first, {"lot": "L1", "width": "1.50", "made": "2026-12-01"})
        for lot, width, made in (("same", "1.5", "2026-12-01"), ("day", "1.5", "2026-12-02"), ("width", "1.51", "2026-12-01")):
            await self.do(entry.insert_record, self.access("line"), second, {"lot": lot, "width": width, "made": made})
        async with self.Session() as db:
            link = await db.get(FormLink, (await self.links())[("n-" + tag, "m-" + tag, "default", 0)][2])
            total, rows = await linked_records(db, self.access("line"), link, mine["id"], cache=self.cache)
        self.assertEqual((total, [row["values"]["lot"] for row in rows]), (1, ["same"]))
        # A text field cannot be compared with a number or a date: refused when the link is written, by name.
        self.deliver(self.link("n-" + tag, "m-" + tag, (("lot", "made"),)))
        self.assertIn("型別不同", await self.refused())

    async def test_a_link_made_on_the_site_while_the_installation_writes_fails_it_with_a_reason(self):
        # Why: the lock of the installation keeps two installations apart, not a person who sets up the same link on
        # the site between the installation's reading and its writing. The database then refuses the second row; that
        # is not a refusal written for a person, so the engine showed nothing. It must be one, without the database's
        # own words, and nothing of the installation may stay.
        self.deliver(self.link(self.a, self.b), self.link(self.b, self.c, relation="rel-2"))
        made = []

        async def site_makes_it(db, *args, **options):
            if not made:
                # Decided while the pair was free; taken by a person before the installation writes.
                made.append(await self.site_link(self.a, self.b, (("lot", "parent"),)))
            return await real_flush(db, *args, **options)
        from sqlalchemy.ext.asyncio import AsyncSession
        real_flush = AsyncSession.flush
        with mock.patch.object(AsyncSession, "flush", site_makes_it):
            with self.assertRaises(Rejected) as raised:
                await self.install()
        said = str(raised.exception)
        self.assertIn("這次沒有寫入任何關聯", said)
        self.assertIn("請稍後再執行一次", said)
        for word in ("uq_form_links", "duplicate", "IntegrityError", "INSERT"):
            self.assertNotIn(word, said)
        # Only the site's link is there; the harmless second link of the delivery was not written either.
        self.assertEqual({key: value[1] for key, value in (await self.links()).items()}, {(self.a, self.b, "default", 0): None})
        # Run again, it meets the site's link as any other: a conflict, by name.
        self.assertIn("現場已為這兩張表單建立了欄位不同的關聯", await self.refused())
        # And the installation step puts the reason of the first failure on the one line the engine reads.
        async with self.Session() as db:
            await db.execute(text("delete from form_links where tenant_id = :t"), {"t": self.tenant_id})
            await db.commit()
        made.clear()
        with mock.patch.object(AsyncSession, "flush", site_makes_it):
            error, printed = await self.initialize()
        self.assertIsInstance(error, Rejected)
        self.assertEqual(len([line for line in printed.splitlines() if line.startswith("SYSTEM_INIT_REASON ")]), 1, printed)
        self.assertNotIn("uq_form_links", printed)

    async def test_a_site_link_in_another_flow_is_not_in_the_way(self):
        await self.site_link(self.a, self.b, (("lot", "parent"),), flow="qc")
        self.deliver(self.link(self.a, self.b))
        self.assertEqual(await self.install(), {"created": 1, "updated": 0, "deleted": 0})

    # ── what an installation refuses, each named, nothing written ───────────────────────────────────────────────────

    async def test_a_loop_together_with_the_sites_own_links_is_refused(self):
        await self.site_link(self.b, self.c)
        await self.site_link(self.c, self.a)
        self.deliver(self.link(self.a, self.b))
        said = await self.refused()
        self.assertIn("關聯 rel-1", said)
        self.assertIn("形成循環", said)

    async def test_a_form_that_is_not_published_or_not_this_tenants_is_refused_by_name(self):
        draft_code = "d-" + secrets.token_hex(4)
        await self.draft([F("lot")], code=draft_code)                       # saved, never published
        other = await self.new_tenant()
        theirs = "o-" + secrets.token_hex(4)
        await self.publish((await self.draft([F("lot")], tenant_id=other, code=theirs))[1], tenant_id=other)
        for code, named in ((draft_code, f"表單「form」（{draft_code}）"), (theirs, f"表單（{theirs}）"), ("nowhere", "表單（nowhere）")):
            with self.subTest(code=code):
                self.deliver(self.link(self.a, code))
                said = await self.refused()
                self.assertIn(f"關聯 rel-1：{named}不在系統裡或尚未發布", said)

    async def test_fields_that_cannot_be_compared_are_refused_as_the_route_refuses_them(self):
        for rules, why in (((("lot", "qty"),), "型別不同"), ((("lot", "missing"),), "紀錄欄位以外的欄位"), ((("scope_code", "lot"),), "紀錄欄位以外的欄位")):
            with self.subTest(rules=rules):
                self.deliver(self.link(self.a, self.b, rules))
                self.assertIn(why, await self.refused())

    async def test_a_field_switched_off_cannot_carry_a_link(self):
        # Switched off on the forms screen after the flow was designed: a link over it would never match anything, and
        # the site would not know why its trace is empty.
        _, schema_id = await self.draft([F("lot"), F("qty", "integer"), {**F("note"), "disabled": True}], unique=["lot"], station_id=self.id[self.a])
        await self.publish(schema_id)
        self.deliver(self.link(self.a, self.b, (("note", "parent"),)))
        said = await self.refused()
        self.assertIn("「note」（note）已停用", said)

    async def test_every_link_that_cannot_be_used_is_named_at_once(self):
        self.deliver(self.link(self.a, "nowhere", relation="rel-1"), self.link(self.b, self.c, (("qty", "lot"),), relation="rel-2"))
        said = await self.refused()
        self.assertIn("rel-1", said)
        self.assertIn("rel-2", said)

    async def test_a_file_that_is_not_the_format_is_refused_before_the_database_is_touched(self):
        await self.site_link(self.a, self.b)
        self.file.write_text(json.dumps({"format": "composer-delivered-form-links", "version": 2, "flowCode": "default", "links": []}), encoding="utf-8")
        before = await self.links()
        with self.assertRaises(Rejected):
            await self.install()
        self.assertEqual(await self.links(), before)

    # ── two installations at once ────────────────────────────────────────────────────────────────────────────────────

    async def test_an_installation_waits_for_another_one_deciding_on_the_same_tenants_links(self):
        # Why: two installations that both read "no link yet" would both add it. The second must wait and then see
        # what the first wrote.
        self.deliver(self.link(self.a, self.b))
        holding, release = asyncio.Event(), asyncio.Event()

        async def someone():
            async with self.Session() as db:
                await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": delivered_links.tenant_lock(self.tenant_id)})
                holding.set()
                await release.wait()
                await db.rollback()

        held = asyncio.create_task(someone())
        await holding.wait()
        waiting = asyncio.create_task(self.install())
        try:
            done, _ = await asyncio.wait({waiting}, timeout=0.5)
            self.assertEqual(done, set(), "the installation did not wait for the lock of its tenant")
            self.assertEqual(await self.links(), {})
        finally:
            release.set()
            await held
        self.assertEqual(await waiting, {"created": 1, "updated": 0, "deleted": 0})

    async def test_two_installations_at_once_write_each_link_once(self):
        self.deliver(self.link(self.a, self.b), self.link(self.b, self.c, relation="rel-2"))
        results = await asyncio.gather(self.install(), self.install())
        self.assertEqual(sorted(result["created"] for result in results), [0, 2])
        self.assertEqual(len(await self.links()), 2)

    # ── the installation step itself (app.system_init) ───────────────────────────────────────────────────────────────

    async def initialize(self):
        """The installation step for this test's tenant, reading this test's file, with what it prints. The forms are
        left to the other tests: a Kit's form code is registered once per deployment."""
        from app import system_init

        real = delivered_links.apply_delivered_links
        settings = {"DEFAULT_TENANT_ID": str(self.tenant_id), "SYSTEM_ID": "dbtests-" + secrets.token_hex(4)}
        printed = io.StringIO()
        self.steps = []   # what the installation step called, in the order it called it

        def step(name, work=None):
            async def called(sessions, tenant, *rest):
                self.steps.append(name)
                return await work(sessions, tenant) if work else []
            return called
        with mock.patch.dict(os.environ, settings), mock.patch.object(bundled, "publish_bundled", step("kit forms")), \
                mock.patch.object(delivered, "publish_delivered", step("delivered forms")), \
                mock.patch.object(delivered_links, "apply_delivered_links",
                                  step("delivered links", lambda sessions, tenant: real(sessions, tenant, self.file))), \
                contextlib.redirect_stdout(printed):
            try:
                await system_init.initialize()
            except Exception as error:
                return error, printed.getvalue()
        return None, printed.getvalue()

    async def test_the_installation_step_writes_the_delivered_links_after_the_forms(self):
        self.deliver(self.link(self.a, self.b))
        error, printed = await self.initialize()
        self.assertIsNone(error, printed)
        self.assertEqual({key: value[1] for key, value in (await self.links()).items()}, {(self.a, self.b, "default", 0): "composer-delivery"})
        self.assertNotIn("SYSTEM_INIT_REASON", printed)
        # After the forms: a link names forms by their codes, and a first installation has none until they are published.
        self.assertEqual(self.steps, ["kit forms", "delivered forms", "delivered links"])

    async def test_the_installation_step_says_in_one_line_which_links_it_could_not_write(self):
        # The installation engine throws away what this step prints and shows only this line (D232): without it the
        # person at the site learns that the installation failed, and not which link or why.
        await self.site_link(self.a, self.b, (("lot", "parent"),))
        self.deliver(self.link(self.a, self.b))
        error, printed = await self.initialize()
        self.assertIsInstance(error, Rejected, "the installation still fails")
        marked = [line for line in printed.splitlines() if line.startswith("SYSTEM_INIT_REASON ")]
        self.assertEqual(len(marked), 1, printed)
        said = json.loads(marked[0][len("SYSTEM_INIT_REASON "):])
        self.assertEqual((set(said), said["version"], said["kind"]), ({"version", "kind", "reason"}, 1, "forms"))
        self.assertEqual(said["reason"], str(error))
        self.assertIn(f"（{self.a}）", said["reason"])
        self.assertIn("現場已為這兩張表單建立了欄位不同的關聯", said["reason"])

    async def test_a_links_file_the_backend_may_not_read_fails_the_installation_with_a_reason_on_the_one_line(self):
        # Why (review of 2026-12-09): the file was there and the account of the backend could not read it. The error
        # of the operating system is not a refusal written for a person, so the engine showed "the command failed"
        # and nothing else. Now the one line carries a reason: which file, and what to do, without the error's text.
        self.deliver(self.link(self.a, self.b))
        real = Path.read_text

        def refuse(path, *args, **options):
            if path == self.file:
                raise PermissionError(13, "Permission denied", "/opt/system-1/secret-place/form-links.json")
            return real(path, *args, **options)
        with mock.patch.object(Path, "read_text", refuse):
            error, printed = await self.initialize()
        self.assertIsInstance(error, Rejected, "the installation still fails")
        marked = [line for line in printed.splitlines() if line.startswith("SYSTEM_INIT_REASON ")]
        self.assertEqual(len(marked), 1, printed)
        said = json.loads(marked[0][len("SYSTEM_INIT_REASON "):])
        self.assertEqual((said["kind"], said["reason"]), ("forms", str(error)))
        self.assertIn("form-links.json 無法讀取", said["reason"])
        self.assertNotIn("secret-place", printed)
        self.assertNotIn("Permission denied", printed)
        self.assertEqual(await self.links(), {})

    async def test_a_system_without_the_kit_does_nothing_and_a_links_file_without_the_kit_fails(self):
        # Why: a system assembled without station-data-link-kit keeps no links and carries no file, and its
        # installation must go through as before. A file with no module to write it is a package put together wrongly:
        # passing over it would leave the site believing the links are in.
        from app import system_init

        async def never(*_):
            self.fail("no session may be opened without the Kit")
        with mock.patch.dict(sys.modules, {"app.services.delivered_links": None}):
            with mock.patch.object(system_init, "DELIVERED_LINKS_FILE", self.file):
                self.no_delivery()
                self.assertIsNone(await system_init.deliver_form_links(never, self.tenant_id))
                self.deliver(self.link(self.a, self.b))
                with self.assertRaisesRegex(Rejected, "站點資料串聯"):
                    await system_init.deliver_form_links(never, self.tenant_id)
        self.assertEqual(await self.links(), {})

    async def test_only_this_tenants_links_are_touched(self):
        other = await self.new_tenant()
        ids = {}
        for name in ("x", "y"):
            station_id, schema_id = await self.draft([F("lot")], tenant_id=other, code=f"{name}-{secrets.token_hex(4)}")
            await self.publish(schema_id, tenant_id=other)
            ids[name] = station_id
        async with self.Session() as db:
            db.add(FormLink(id=uuid.uuid4(), tenant_id=other, from_station_id=ids["x"], to_station_id=ids["y"], flow_code="default",
                            rules=[{"from": "lot", "to": "lot"}], sort_order=0, created_by="composer-delivery"))
            await db.commit()
        self.deliver()
        await self.install()
        async with self.Session() as db:
            self.assertEqual(len((await db.execute(select(FormLink).where(FormLink.tenant_id == other))).scalars().all()), 1)
