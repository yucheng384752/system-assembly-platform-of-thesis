"""Vertical slice, group 2 (contract sections 5 and 11, D209): a form with items that ships with a Kit (P2), published
at installation, filled by the job import, and linked to a form designed on the screen.

Why it matters: this is the path a production file takes. A file is written whole or not at all; rows become records
and items by a stated rule, never by guessing; the background work writes only into the data scope its starter chose;
and reading across a link never shows, or hints at, a record of another unit.

Everything goes over HTTP through the real entry middleware and the real routers, on PostgreSQL. All data is synthetic.
"""
import json
import os
import secrets
import tempfile
import uuid
from pathlib import Path
from unittest import mock

from app.api import deps, routes_edit, routes_form_links, routes_generic_forms, routes_import, routes_import_v2
from app.core.config import get_settings
from app.entry_permission.security import issue_token
from app.form_data import bundled, entry
from app.form_data.definition import Rejected
from app.models.core.edit_reason import EditReason
from app.models.core.tenant import Tenant
from app.models.form_link import FormLink
from app.models.upload_job import JobStatus, UploadJob

from support import F
from test_scopes import SECRET, HttpCase

WORK = ("forms.read", "forms.import", "import.job_run", "import.job_read", "form_links.read", "edit.record_edit", "edit.reasons_read")
HEADER = "lot_no,winder_number,production_date,sheet_width,thickness1"


def csv(*rows, header=HEADER):
    return ("\n".join([header, *rows]) + "\n").encode("utf-8")


class GroupTwoCase(HttpCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
        self.app.include_router(routes_edit.router, prefix="/api/edit")
        self.app.include_router(routes_import_v2.router, prefix="/api/v2/import")
        self.app.include_router(routes_form_links.router)
        tenant_id = self.tenant_id

        async def this_tenant():
            async with self.Session() as db:
                return await db.get(Tenant, tenant_id)
        self.app.dependency_overrides[deps.get_current_tenant] = this_tenant
        self.admin = await self.headers(self.builtin["admin"])
        self.alice_user = await self.user(await self.role(self.line_a, grants=WORK))
        self.alice = {"Authorization": "Bearer " + issue_token(self.alice_user.id, SECRET, self.alice_user.password_hash)}
        self.bob = await self.headers(await self.role(self.line_b, grants=WORK))
        # The Kit's own definition file, under a code of this test's: a code is registered once per deployment.
        self.definition = json.loads((bundled.DIRECTORY / "p2.json").read_text(encoding="utf-8"))
        self.code = "P" + secrets.token_hex(4)
        self.definition["code"] = self.code
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.assertEqual(await self.install(), [self.code])
        self.p2 = (await self.sql("select id from stations where tenant_id = :t and code = :c", t=self.tenant_id, c=self.code))[0].id

    async def install(self, tenant_id=None):
        (self.directory / "p2.json").write_text(json.dumps(self.definition, ensure_ascii=False), encoding="utf-8")
        return await bundled.publish_bundled(self.Session, tenant_id or self.tenant_id, self.directory)

    async def start(self, headers, content, **data):
        return await self.client.post("/api/v2/import/jobs", headers=headers, files={"files": ("p2.csv", content, "text/csv")},
                                      data={"table_code": self.code, **data})

    async def job(self, headers, job_id):
        response = await self.client.get(f"/api/v2/import/jobs/{job_id}", headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def imported(self, headers, content, **data):
        """Start a job, let it be checked, commit it. Returns the job as read afterwards."""
        started = await self.start(headers, content, **data)
        self.assertEqual(started.status_code, 201, started.text)
        job_id = started.json()["id"]
        self.assertEqual((await self.job(headers, job_id))["status"], "READY")
        committed = await self.client.post(f"/api/v2/import/jobs/{job_id}/commit", headers=headers)
        self.assertEqual(committed.status_code, 200, committed.text)
        return await self.job(headers, job_id)

    async def p2_records(self, headers):
        response = await self.client.get(f"/api/form-records/{self.p2}", headers=headers, params={"sort": "lot_no_raw,winder_number"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["records"]

    async def keys(self, headers):
        return [(row["values"]["lot_no_raw"], row["values"]["winder_number"]) for row in await self.p2_records(headers)]

    async def stored(self):
        table = "form_" + uuid.UUID(str(self.p2)).hex[:12]
        return ((await self.sql(f'select count(*) as n from "{table}"'))[0].n, (await self.sql(f'select count(*) as n from "{table}_items"'))[0].n)


class BundledFormTests(GroupTwoCase):
    async def test_installation_publishes_the_kits_p2_form_and_can_be_run_again(self):
        # The real installation step (system_init), the Kit's real definition and the real code. Once per database: a
        # code is registered once per deployment, and this one is P2. The P1/P2/P3 list seeds a registry row for P2
        # first, as a site that kept the older import would have it.
        from app import system_init

        tenant = uuid.uuid4()
        settings = {"DEFAULT_TENANT_ID": str(tenant), "SYSTEM_ID": "dbtests-" + self.tag, "LEGACY_TABLE_CODES_CSV": "P1,P2,P3"}
        with mock.patch.dict(os.environ, settings):
            await system_init.initialize()
            station = (await self.sql("select id, has_items from stations where tenant_id = :t and code = 'P2'", t=tenant))[0]
            first = await self.schema_states(station.id)
            await system_init.initialize()   # installing again publishes nothing and leaves one version
        self.assertEqual((first, await self.schema_states(station.id)), ({1: ("published", True)}, {1: ("published", True)}))
        table = "form_" + station.id.hex[:12]
        self.assertTrue(station.has_items)
        columns, items = await self.columns(table), await self.columns(table + "_items")
        self.assertEqual((columns["f_lot_no_raw"][0], columns["f_winder_number"][0]), ("text", "bigint"))
        self.assertEqual((items["f_sheet_width"][0], items["f_thickness7"][0], items["f_slitting_result"][0], items["f_trace_lot_no"][0]),
                         ("numeric", "numeric", "bigint", "text"))
        unique = await self.sql("select indexdef from pg_indexes where indexname = :name", name=table + "_uq1")
        self.assertIn("(tenant_id, f_lot_no_raw, f_winder_number)", unique[0].indexdef)
        registered = await self.sql("select count(distinct r.id) as tables, count(v.id) as versions from table_registry r "
                                    "left join schema_versions v on v.table_id = r.id where r.table_code = 'P2'")
        self.assertEqual(tuple(registered[0]), (1, 1))

    async def test_publishing_registers_the_form_for_the_job_import_once(self):
        registered = "select v.schema_json from schema_versions v join table_registry r on r.id = v.table_id where r.table_code = :c"
        rows = await self.sql(registered, c=self.code)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].schema_json["unique_key_fields"], ["lot_no_raw", "winder_number"])
        # A column only this test's form has, so that its header row belongs to one form in this database.
        mark = "mark_" + self.tag
        self.definition["itemFields"].append({"fieldKey": mark, "sourceName": mark, "label": "記號", "type": "string"})
        self.assertEqual(await self.install(), [self.code])
        # A file with exactly the form's columns finds the form without naming it.
        names = [f["sourceName"] for f in [*self.definition["recordFields"], *self.definition["itemFields"]]]
        found = await self.client.post("/api/v2/import/jobs", headers=self.alice, data={"table_code": "UNKNOWN"},
                                       files={"files": ("p2.csv", (",".join(names) + "\nL1,5" + "," * (len(names) - 2) + "\n").encode(), "text/csv")})
        self.assertEqual((found.status_code, found.json().get("table_code")), (201, self.code), found.text)
        # A later version with the same columns (only a label changed) must not register those columns a second time.
        self.definition["recordFields"][0]["label"] = "生產批號"
        self.assertEqual(await self.install(), [self.code])
        rows = await self.sql(registered, c=self.code)
        self.assertEqual(sorted(row.schema_json["fields"][0]["label"] for row in rows), ["批號", "生產批號"])

    async def test_a_changed_definition_is_a_new_version_under_the_same_rules_as_any_other(self):
        await self.imported(self.alice, csv("L1,5,20261101,10.5,1.1"))
        self.definition["itemFields"].append({"fieldKey": "inspector", "sourceName": "inspector", "label": "檢驗員", "type": "string"})
        self.assertEqual(await self.install(), [self.code])
        self.assertEqual(await self.schema_states(self.p2), {1: ("retired", False), 2: ("published", True)})
        await self.imported(self.alice, csv("L2,5,20261102,11,1.2,王", header=HEADER + ",inspector"))
        old, new = await self.p2_records(self.alice)
        self.assertNotEqual(old["schema_version_id"], new["schema_version_id"])
        access = self.access(self.line_a)
        # The older record is still readable; the field it never had reads as empty.
        self.assertEqual([item["values"]["inspector"] for item in await self.do(entry.list_items, access, self.p2, uuid.UUID(old["id"]), cache=entry.CACHE)], [None])
        self.assertEqual([item["values"]["inspector"] for item in await self.do(entry.list_items, access, self.p2, uuid.UUID(new["id"]), cache=entry.CACHE)], ["王"])
        # Dropping a field is refused like for any form, and nothing of the attempt stays behind.
        self.definition["itemFields"] = self.definition["itemFields"][1:]
        with self.assertRaises(Rejected):
            await self.install()
        self.assertEqual(await self.schema_states(self.p2), {1: ("retired", False), 2: ("published", True)})

    async def test_a_code_another_published_form_holds_refuses_the_publish_and_creates_nothing(self):
        other = await self.new_tenant()
        with self.assertRaises(Rejected):
            await self.install(other)
        self.assertEqual(await self.sql("select 1 from stations where tenant_id = :t", t=other), [])
        self.assertEqual(len(await self.sql("select 1 from table_registry where table_code = :c", c=self.code)), 1)

    async def test_a_registry_row_nobody_published_under_is_taken_over(self):
        # system_init seeds such rows for LEGACY_TABLE_CODES_CSV before any form is published.
        self.definition["code"] = self.code = "L" + secrets.token_hex(4)
        async with self.engine.begin() as connection:
            from sqlalchemy import text
            await connection.execute(text("insert into table_registry (id, table_code, display_name) values (:i, :c, :c)"),
                                     {"i": uuid.uuid4(), "c": self.code})
        self.assertEqual(await self.install(), [self.code])
        self.assertEqual(len(await self.sql("select 1 from table_registry where table_code = :c", c=self.code)), 1)

    async def listed(self):
        forms = (await self.client.get("/api/forms", headers=self.admin)).json()
        return next(form for form in forms if form["id"] == str(self.p2))

    async def test_the_list_of_forms_names_the_item_fields_and_the_key_fields_for_the_screen(self):
        # The screen heads the columns of an item with these labels and marks these record fields as the key. A form
        # that ships with a Kit says both only here: its fields carry no key mark of their own, and the route that
        # reads items returns field keys.
        form = await self.listed()
        self.assertEqual(form["unique_key_fields"], ["lot_no_raw", "winder_number"])
        self.assertEqual([field["fieldKey"] for field in form["item_fields"]], [field["fieldKey"] for field in self.definition["itemFields"]])
        labels = {field["fieldKey"]: field["label"] for field in form["item_fields"]}
        self.assertEqual((labels["sheet_width"], labels["thickness1"], labels["slitting_result"]), ("寬度", "厚度一", "分條結果"))
        self.assertTrue(all(isinstance(label, str) and label and label != key for key, label in labels.items()), labels)
        self.assertEqual([field["label"] for field in form["fields"]], ["批號", "收卷機號"])

    async def test_the_screen_cannot_save_a_definition_over_a_form_with_items(self):
        # The screen's route describes the fields of a record only. A draft saved through it would have no items; it
        # could never be published (a later version may not remove items) and would be what the screen shows from
        # then on. It is refused, and the published definition stays the newest and only version.
        async with self.Session() as db:
            reason = EditReason(id=uuid.uuid4(), tenant_id=self.tenant_id, code="fix-" + self.tag, label="輸入錯誤", is_active=True)
            db.add(reason)
            await db.commit()
        fields = [{"name": "lot_no_raw", "fieldKey": "lot_no_raw", "type": "string", "required": True, "is_key": True},
                  {"name": "winder_number", "fieldKey": "winder_number", "type": "integer", "required": True, "is_key": True}]
        refused = await self.client.put(f"/api/forms/{self.code}/schema", headers=self.admin, json={"fields": fields, "reason_id": str(reason.id)})
        self.assertEqual(refused.status_code, 409, refused.text)
        self.assertIn("明細", refused.json()["detail"])
        self.assertEqual(await self.schema_states(self.p2), {1: ("published", True)})
        form = await self.listed()
        self.assertEqual((form["schema_version"], form["status"], len(form["item_fields"])), (1, "published", len(self.definition["itemFields"])))


class JobImportTests(GroupTwoCase):
    async def test_a_file_becomes_records_with_items_in_the_starters_scope_and_nowhere_else(self):
        done = await self.imported(self.alice, csv("L1,5,20261101,10.5,1.1", "L2,5,20261101,9,1.0", "L1,5,20261102,11,1.3", "L1,6,20261101,8,0.9"))
        self.assertEqual((done["status"], done["scope_code"], done["error_count"]), ("COMPLETED", self.line_a, 0), done)
        job = (await self.sql("select scope_code, started_by from import_jobs where id = :id", id=uuid.UUID(done["id"])))[0]
        self.assertEqual((job.scope_code, job.started_by), (self.line_a, str(self.alice_user.id)))
        # Rows with the same lot and winder are one record; each row is one item, numbered in file order.
        records = await self.p2_records(self.alice)
        self.assertEqual([(r["values"], r["scope_code"]) for r in records], [
            ({"lot_no_raw": "L1", "winder_number": 5}, self.line_a), ({"lot_no_raw": "L1", "winder_number": 6}, self.line_a),
            ({"lot_no_raw": "L2", "winder_number": 5}, self.line_a)])
        items = await self.do(entry.list_items, self.access(self.line_a), self.p2, uuid.UUID(records[0]["id"]), cache=entry.CACHE)
        self.assertEqual([(i["row_no"], i["values"]["production_date_yyyymmdd"], str(i["values"]["sheet_width"]), i["values"]["thickness2"]) for i in items],
                         [(1, 20261101, "10.5", None), (2, 20261102, "11", None)])
        self.assertEqual(await self.stored(), (3, 4))
        # The list of forms says which ones carry items: the screen offers the items of a record only for those.
        forms = (await self.client.get("/api/forms", headers=self.alice)).json()
        listed = {form["id"]: form["has_items"] for form in forms}
        self.assertEqual((listed[str(self.p2)], listed[str(self.form_id)]), (True, False))
        # A form without items has no item fields to name.
        self.assertIsNone(next(form for form in forms if form["id"] == str(self.form_id))["item_fields"])
        # The other unit sees none of it, and nothing went to the tables the job import used to write.
        self.assertEqual(await self.keys(self.bob), [])
        for table in ("generic_records", "p2_records", "p2_items_v2"):
            self.assertEqual((await self.sql(f"select count(*) as n from {table} where tenant_id = :t", t=self.tenant_id))[0].n, 0, table)

    async def test_two_units_import_and_each_sees_its_own(self):
        await self.imported(self.alice, csv("A1,1,20261101,10,1"))
        await self.imported(self.bob, csv("B1,1,20261101,10,1", "B1,2,20261101,10,1"))
        self.assertEqual((await self.keys(self.alice), await self.keys(self.bob)), ([("A1", 1)], [("B1", 1), ("B1", 2)]))
        self.assertEqual(len(await self.keys(self.admin)), 3)

    async def test_a_key_that_is_already_taken_refuses_the_whole_job_and_lists_it(self):
        await self.imported(self.bob, csv("T1,1,20261101,10,1"))
        # T1/1 belongs to another unit. Nothing of the file is written, not the rows that were fine either.
        done = await self.imported(self.alice, csv("N1,1,20261101,10,1", "T1,1,20261102,10,1", "T1,1,20261103,10,1", "N2,1,20261101,10,1"))
        self.assertEqual(done["status"], "FAILED", done)
        self.assertEqual(done["error_summary"]["rows"], [{"rows": [2, 3], "message": "鍵已存在，無法匯入"}])
        self.assertNotIn(self.line_b, json.dumps(done["error_summary"], ensure_ascii=False))
        self.assertEqual(await self.keys(self.alice), [])
        self.assertEqual(await self.stored(), (1, 1))
        # The same job cannot be committed again into a partial result either.
        again = await self.client.post(f"/api/v2/import/jobs/{done['id']}/commit", headers=self.alice)
        self.assertEqual(again.status_code, 400, again.text)
        # Importing the same key twice in the unit that holds it is refused the same way: no overwrite, no skip.
        twice = await self.imported(self.bob, csv("T1,1,20261109,99,9"))
        self.assertEqual((twice["status"], twice["error_summary"]["rows"][0]["message"]), ("FAILED", "鍵已存在，無法匯入"))
        self.assertEqual(await self.stored(), (1, 1))

    async def test_rows_that_cannot_be_read_are_named_before_the_commit_and_the_commit_writes_nothing(self):
        self.definition["recordFields"].append({"fieldKey": "shift", "sourceName": "shift", "label": "班別", "type": "string"})
        self.assertEqual(await self.install(), [self.code])
        header = HEADER + ",shift"
        started = await self.start(self.alice, csv("G1,1,20261101,10,1,早", "G1,1,20261102,10,1,晚", "G2,x,20261101,10,1,早",
                                                   ",1,20261101,10,1,早", "G3,1,20261101,wide,1,早", "G4,1,20261101,10,1,早", header=header))
        job = await self.job(self.alice, started.json()["id"])
        self.assertEqual((job["status"], job["error_count"]), ("READY", 5))
        errors = (await self.client.get(f"/api/v2/import/jobs/{job['id']}/errors", headers=self.alice)).json()
        self.assertEqual([row["row_index"] for row in errors], [1, 2, 3, 4, 5])
        self.assertIn("第 1、2 列", errors[0]["errors_json"][0]["message"])   # the group that disagrees on the shift
        self.assertEqual([row["errors_json"][0]["field"] for row in errors[2:]], ["winder_number", "lot_no", "sheet_width"])
        committed = await self.client.post(f"/api/v2/import/jobs/{job['id']}/commit", headers=self.alice)
        self.assertEqual(committed.status_code, 200, committed.text)
        done = await self.job(self.alice, job["id"])
        self.assertEqual((done["status"], len(done["error_summary"]["rows"])), ("FAILED", 5), done)
        self.assertEqual(await self.stored(), (0, 0))   # not even the one good row, G4

    # The Kit's form changed under files made before (D214, contract 13.3, 13.4): never silent about a column.

    async def test_a_job_with_the_column_of_a_field_switched_off_is_written_and_lists_the_column(self):
        thickness = next(field for field in self.definition["itemFields"] if field["fieldKey"] == "thickness1")
        thickness["disabled"] = True
        self.assertEqual(await self.install(), [self.code])
        done = await self.imported(self.alice, csv("S1,5,20261101,10.5,1.1"))
        self.assertEqual(done["status"], "COMPLETED", done)
        self.assertEqual(done["error_summary"], {"stored_only": [
            {"column": "thickness1", "message": f"「{thickness['label']}」已停用，這一欄只保存、不能查詢"}]})
        (record,) = await self.p2_records(self.alice)
        (item,) = await self.do(entry.list_items, self.access(self.line_a), self.p2, uuid.UUID(record["id"]), cache=entry.CACHE)
        self.assertEqual((item["values"]["thickness1"], item["extras"]), (None, {"thickness1": "1.1"}))

    async def test_a_required_column_under_its_former_name_refuses_the_job_and_says_it_was_renamed(self):
        winder = next(field for field in self.definition["recordFields"] if field["fieldKey"] == "winder_number")
        winder["sourceName"] = "winder"
        self.assertEqual(await self.install(), [self.code])
        hint = "（這個欄位的匯入欄名已由「winder_number」改為「winder」，檔案中還是舊欄名）"
        started = await self.start(self.alice, csv("W1,5,20261101,10.5,1.1"))
        job = await self.job(self.alice, started.json()["id"])
        errors = (await self.client.get(f"/api/v2/import/jobs/{job['id']}/errors", headers=self.alice)).json()
        self.assertTrue(errors and all(hint in json.dumps(row["errors_json"], ensure_ascii=False) for row in errors), errors)
        committed = await self.client.post(f"/api/v2/import/jobs/{job['id']}/commit", headers=self.alice)
        self.assertEqual(committed.status_code, 200, committed.text)
        done = await self.job(self.alice, job["id"])
        self.assertEqual(done["status"], "FAILED", done)
        self.assertIn(hint, json.dumps(done["error_summary"], ensure_ascii=False))
        self.assertEqual(await self.stored(), (0, 0))
        # Under the new name the same row is written.
        renamed = await self.imported(self.alice, csv("W1,5,20261101,10.5,1.1", header=HEADER.replace("winder_number", "winder")))
        self.assertEqual((renamed["status"], await self.keys(self.alice)), ("COMPLETED", [("W1", 5)]), renamed)

    async def test_the_scope_of_a_job_is_the_callers_and_must_be_clear(self):
        both = await self.headers(await self.role(self.line_a, self.line_b, grants=WORK))
        none = await self.headers(await self.role(grants=WORK))
        for name, headers, data in (("two scopes, none named", both, {}), ("a scope of another unit", self.alice, {"scope_code": self.line_b}),
                                    ("no scope at all", none, {}), ("an unknown scope", both, {"scope_code": "nowhere"})):
            with self.subTest(name):
                refused = await self.start(headers, csv("S1,1,20261101,10,1"), allow_duplicate="true", **data)
                self.assertEqual(refused.status_code, 422, refused.text)
        self.assertEqual(await self.sql("select 1 from import_jobs where tenant_id = :t", t=self.tenant_id), [])
        done = await self.imported(both, csv("S1,1,20261101,10,1"), scope_code=self.line_b)
        self.assertEqual((done["status"], await self.keys(self.bob), await self.keys(self.alice)), ("COMPLETED", [("S1", 1)], []))

    async def test_a_job_and_its_rows_do_not_exist_for_another_unit(self):
        started = await self.start(self.alice, csv("V1,x,20261101,10,1"))
        job_id = started.json()["id"]
        missing = await self.client.get(f"/api/v2/import/jobs/{uuid.uuid4()}", headers=self.bob)
        for method, path in (("GET", ""), ("GET", "/errors"), ("POST", "/commit"), ("POST", "/cancel")):
            with self.subTest(path=path):
                response = await self.client.request(method, f"/api/v2/import/jobs/{job_id}{path}", headers=self.bob)
                self.assertEqual((response.status_code, response.json()), (404, missing.json()))
        self.assertEqual((await self.job(self.alice, job_id))["status"], "READY")
        # A caller not limited by scopes may look at it.
        self.assertEqual((await self.job(self.admin, job_id))["scope_code"], self.line_a)

    async def test_a_scope_switched_off_after_the_job_was_started_cannot_be_written_into(self):
        started = await self.start(self.alice, csv("O1,1,20261101,10,1"))
        await self.client.patch(f"/api/scopes/{self.line_a}", headers=self.admin, json={"is_active": False})
        for headers in (self.alice, self.admin):
            refused = await self.client.post(f"/api/v2/import/jobs/{started.json()['id']}/commit", headers=headers)
            self.assertEqual(refused.status_code, 404, refused.text)
        self.assertEqual(await self.stored(), (0, 0))

    async def test_a_job_without_a_recorded_scope_writes_nothing(self):
        started = await self.start(self.alice, csv("W1,1,20261101,10,1"))
        job_id = uuid.UUID(started.json()["id"])
        async with self.engine.begin() as connection:
            from sqlalchemy import text
            await connection.execute(text("update import_jobs set scope_code = null where id = :id"), {"id": job_id})
        committed = await self.client.post(f"/api/v2/import/jobs/{job_id}/commit", headers=self.alice)
        self.assertEqual(committed.status_code, 200, committed.text)
        job = (await self.sql("select status, error_summary from import_jobs where id = :id", id=job_id))[0]
        self.assertEqual(job.status, "FAILED")
        self.assertIn("資料範圍", job.error_summary["error"])
        self.assertEqual(await self.stored(), (0, 0))

    async def test_a_published_form_is_never_diverted_to_the_legacy_tables_by_its_code(self):
        settings = get_settings()
        before = settings.legacy_table_codes_csv
        settings.legacy_table_codes_csv = f"P1,{self.code},P3"
        self.addCleanup(setattr, settings, "legacy_table_codes_csv", before)
        done = await self.imported(self.alice, csv("X1,1,20261101,10,1"))
        self.assertEqual((done["status"], await self.keys(self.alice)), ("COMPLETED", [("X1", 1)]))
        self.assertEqual((await self.sql("select count(*) as n from p2_records where tenant_id = :t", t=self.tenant_id))[0].n, 0)

    async def test_an_imported_record_is_edited_within_its_scope_with_a_history_entry(self):
        async with self.Session() as db:
            reason = EditReason(id=uuid.uuid4(), tenant_id=self.tenant_id, code="fix-" + self.tag, label="輸入錯誤", is_active=True)
            db.add(reason)
            await db.commit()
        await self.imported(self.alice, csv("E1,1,20261101,10,1"))
        record = (await self.p2_records(self.alice))[0]
        path = f"/api/edit/form-records/{self.p2}/{record['id']}"
        body = {"reason_id": str(reason.id), "changes": {"winder_number": "7"}}
        theirs = await self.client.patch(path, headers=self.bob, json=body)
        missing = await self.client.patch(f"/api/edit/form-records/{self.p2}/{uuid.uuid4()}", headers=self.bob, json=body)
        self.assertEqual((theirs.status_code, missing.status_code, theirs.json()), (404, 404, missing.json()))
        done = await self.client.patch(path, headers=self.alice, json=body)
        self.assertEqual((done.status_code, await self.keys(self.alice)), (200, [("E1", 7)]), done.text)
        history = await self.sql("select before_json, after_json from row_edits where record_id = :id", id=uuid.UUID(record["id"]))
        self.assertEqual([(h.before_json, h.after_json) for h in history], [({"winder_number": 1}, {"winder_number": 7})])


class ScreenUploadTests(GroupTwoCase):
    """The "upload" page of the forms screen (POST /api/forms/{code}/upload) for a form whose records carry items.

    Why it matters: this page is where a person is sent to bring a file in. For a form with items a record without its
    items is half a record: the measurements are the items. So the page must turn rows into records and items by the
    one rule the job import uses (contract section 11, point 1), or write nothing.
    """

    async def upload(self, headers, content, **data):
        return await self.client.post(f"/api/forms/{self.code}/upload", headers=headers,
                                      files={"file": ("p2.csv", content, "text/csv")}, data=data)

    async def records_without_items(self):
        table = "form_" + uuid.UUID(str(self.p2)).hex[:12]
        return (await self.sql(f'select count(*) as n from "{table}" r where not exists '
                               f'(select 1 from "{table}_items" i where i.record_id = r.id)'))[0].n

    async def shape(self, headers):
        """What a unit holds, without what differs from one import to the next: per record its winder and its items."""
        found = []
        for record in await self.p2_records(headers):
            items = (await self.client.get(f"/api/form-records/{self.p2}/{record['id']}/items", headers=headers)).json()["items"]
            found.append((record["values"]["winder_number"], record["scope_code"], record["extras"],
                          [(item["row_no"], item["values"], item["extras"]) for item in items]))
        return found

    async def test_a_file_becomes_records_with_their_items_exactly_as_the_job_import_makes_them(self):
        rows = ("L1,5,20261101,10.5,1.1,甲", "L2,5,20261101,9,1.0,", "L1,5,20261102,11,1.3,乙", "L1,6,20261101,8,0.9,")
        header = HEADER + ",inspector"   # a column the form does not define: kept with the item
        done = await self.upload(self.alice, csv(*rows, header=header))
        # Four rows make three records: imported keeps counting rows here, as callers have read it; the two new fields
        # say what was written in one sense for every form.
        self.assertEqual((done.status_code, done.json().get("errors")), (200, []), done.text)
        self.assertEqual({key: done.json().get(key) for key in ("imported", "imported_records", "imported_items")},
                         {"imported": 4, "imported_records": 3, "imported_items": 4})
        self.assertEqual(await self.keys(self.alice), [("L1", 5), ("L1", 6), ("L2", 5)])
        self.assertEqual((await self.stored(), await self.records_without_items()), ((3, 4), 0))
        mine = await self.shape(self.alice)
        self.assertEqual([(winder, scope, [(number, values["production_date_yyyymmdd"], values["sheet_width"], extras) for number, values, extras in items])
                          for winder, scope, _, items in mine],
                         [(5, self.line_a, [(1, 20261101, "10.5", {"inspector": "甲"}), (2, 20261102, "11", {"inspector": "乙"})]),
                          (6, self.line_a, [(1, 20261101, "8", {})]), (5, self.line_a, [(1, 20261101, "9", {})])])
        # The same rows under other lot numbers, through the job import of the other unit: the same records and items.
        await self.imported(self.bob, csv(*(row.replace("L", "M", 1) for row in rows), header=header))
        theirs = await self.shape(self.bob)
        self.assertEqual([(w, e, i) for w, _, e, i in theirs], [(w, e, i) for w, _, e, i in mine])
        self.assertEqual(await self.keys(self.bob), [("M1", 5), ("M1", 6), ("M2", 5)])   # and each unit sees its own
        for table in ("generic_records", "p2_records", "p2_items_v2"):
            self.assertEqual((await self.sql(f"select count(*) as n from {table} where tenant_id = :t", t=self.tenant_id))[0].n, 0, table)

    async def test_a_dry_run_counts_the_records_and_items_of_a_file_and_stores_neither(self):
        # Why (D220): the upload page shows this count and asks the person to confirm. For a form with items the count
        # is of records and of item rows, and a check that left either behind would leave half a record.
        rows = ("L1,5,20261101,10.5,1.1", "L2,5,20261101,9,1.0", "L1,5,20261102,11,1.3")
        checked = await self.upload(self.alice, csv(*rows), dry_run="true")
        self.assertEqual(checked.status_code, 200, checked.text)
        self.assertEqual({key: checked.json().get(key) for key in ("total", "imported", "imported_records", "imported_items")},
                         {"total": 3, "imported": 0, "imported_records": 2, "imported_items": 3})
        self.assertEqual((await self.keys(self.alice), await self.stored()), ([], (0, 0)))
        done = await self.upload(self.alice, csv(*rows))
        self.assertEqual((done.status_code, done.json()["imported_records"], done.json()["imported_items"]), (200, 2, 3), done.text)
        # A caller who may not upload may not check either: a check answers whether a key exists.
        reader = await self.headers(await self.role(self.line_a, grants=("forms.read",)))
        refused = await self.upload(reader, csv(*rows), dry_run="true")
        self.assertEqual(refused.status_code, 403, refused.text)

    async def test_a_key_that_is_already_taken_refuses_the_whole_file_and_names_its_rows(self):
        await self.imported(self.bob, csv("T1,1,20261101,10,1"))
        # T1/1 belongs to another unit. Nothing of the file is written, not the rows that were fine either.
        # N1/1 comes twice: that is one record with two items, not a key taken by the file itself.
        taken = await self.upload(self.alice, csv("N1,1,20261101,10,1", "T1,1,20261102,10,1", "T1,1,20261103,10,1", "N1,1,20261102,10,1"))
        self.assertEqual(taken.status_code, 409, taken.text)
        self.assertEqual([(e["row"], e["errors"]) for e in taken.json()["detail"]["errors"]],
                         [(2, ["鍵已存在，無法匯入"]), (3, ["鍵已存在，無法匯入"])])
        self.assertNotIn(self.line_b, taken.text)
        # In the unit that holds the key it is refused the same way: no overwrite, no items added to the record.
        twice = await self.upload(self.bob, csv("T1,1,20261109,99,9"))
        self.assertEqual((twice.status_code, twice.json()["detail"]["errors"]), (409, [{"row": 1, "errors": ["鍵已存在，無法匯入"]}]))
        self.assertEqual((await self.keys(self.alice), await self.stored()), ([], (1, 1)))

    async def test_rows_that_cannot_be_read_refuse_the_whole_file_and_are_named(self):
        self.definition["recordFields"].append({"fieldKey": "shift", "sourceName": "shift", "label": "班別", "type": "string"})
        self.assertEqual(await self.install(), [self.code])
        refused = await self.upload(self.alice, csv("G1,1,20261101,10,1,早", "G1,1,20261102,10,1,晚", "G2,x,20261101,10,1,早",
                                                    ",1,20261101,10,1,早", "G3,1,20261101,wide,1,早", "G4,1,20261101,10,1,早", header=HEADER + ",shift"))
        self.assertEqual(refused.status_code, 422, refused.text)
        errors = {e["row"]: "；".join(e["errors"]) for e in refused.json()["detail"]["errors"]}
        self.assertEqual(sorted(errors), [1, 2, 3, 4, 5])
        self.assertIn("第 1、2 列", errors[1])   # two rows of one record that disagree on a field of the record
        self.assertEqual([name in errors[row] for row, name in ((3, "winder_number"), (4, "lot_no"), (5, "sheet_width"))], [True] * 3, errors)
        self.assertEqual(await self.stored(), (0, 0))   # not even the one good row, G4

    async def test_what_the_page_says_is_in_the_words_of_the_person_using_it(self):
        # The upload page shows these texts as they come: no English, no field of the request, no route.
        missing = "Q" + secrets.token_hex(4).upper()
        gone = await self.client.post(f"/api/forms/{missing}/upload", headers=self.alice,
                                      files={"file": ("p2.csv", csv("S1,1,20261101,10,1"), "text/csv")})
        self.assertEqual((gone.status_code, gone.json()), (404, {"detail": f"找不到表單 {missing}"}))
        # A file that cannot be read: the person gets what to check, the log gets the parser's error, never silence.
        with self.assertLogs("app.api.routes_generic_forms", level="WARNING") as logged:
            unreadable = await self.upload(self.alice, b"\xff\xfe\x00\x00not text")
        self.assertEqual((unreadable.status_code, unreadable.json()), (422, {"detail": "無法讀取這個檔案，請確認是以 UTF-8 儲存的 CSV 檔"}))
        self.assertEqual(len(logged.records), 1, logged.output)
        self.assertIn("UnicodeDecodeError", logged.output[0])
        self.assertNotIn("not text", logged.output[0])   # the kind of error and its message, not the file's content
        self.assertEqual(await self.stored(), (0, 0))

    async def test_a_form_that_ships_with_a_kit_cannot_be_deleted(self):
        # The form is the Kit's: removing it on the screen would leave its table and every unit's records behind.
        await self.imported(self.bob, csv("K1,1,20261101,10,1"))
        refused = await self.client.delete(f"/api/forms/{self.code}", headers=self.admin)
        self.assertEqual((refused.status_code, refused.json()), (409, {"detail": "這張表單由系統提供，不能刪除"}))
        self.assertEqual((await self.sql("select count(*) as n from stations where id = :s", s=self.p2))[0].n, 1)
        self.assertEqual(await self.stored(), (1, 1))

    async def test_the_upload_page_learns_the_callers_own_scopes_and_no_other(self):
        # With several scopes the page asks which one; it must never be offered a scope of another unit.
        both = await self.headers(await self.role(self.line_a, self.line_b, grants=WORK))
        none = await self.headers(await self.role(grants=WORK))
        reader = await self.headers(await self.role(self.line_a, grants=("forms.read",)))
        for name, headers, expected in (("one scope", self.alice, [self.line_a]), ("two scopes", both, sorted([self.line_a, self.line_b])),
                                        ("no scope", none, [])):
            with self.subTest(name):
                got = await self.client.get(f"/api/forms/{self.code}/upload-scopes", headers=headers)
                self.assertEqual((got.status_code, got.json()), (200, {"scopes": expected}), got.text)
        self.assertNotIn(self.line_b, (await self.client.get(f"/api/forms/{self.code}/upload-scopes", headers=self.alice)).text)
        # Who may not upload is not told either: the route belongs to the upload entry point.
        self.assertEqual((await self.client.get(f"/api/forms/{self.code}/upload-scopes", headers=reader)).status_code, 403)
        missing = "Q" + secrets.token_hex(4).upper()
        self.assertEqual((await self.client.get(f"/api/forms/{missing}/upload-scopes", headers=self.alice)).status_code, 404)

    async def test_the_scope_is_the_callers_and_must_be_clear(self):
        both = await self.headers(await self.role(self.line_a, self.line_b, grants=WORK))
        none = await self.headers(await self.role(grants=WORK))
        answers = {}
        for name, headers, data, told in (("two scopes, none named", both, {}, "請指定資料範圍"),
                                          ("a scope of another unit", self.alice, {"scope_code": self.line_b}, "資料範圍不在允許的範圍內"),
                                          ("an unknown scope", self.alice, {"scope_code": "nowhere"}, "資料範圍不在允許的範圍內"),
                                          ("no scope at all", none, {}, "沒有可用的資料範圍，無法新增")):
            with self.subTest(name):
                refused = await self.upload(headers, csv("S1,1,20261101,10,1"), **data)
                answers[name] = (refused.status_code, refused.json())
                self.assertEqual(answers[name], (422, {"detail": {"message": "1 列無法匯入，整個檔案都沒有寫入",
                                                                   "errors": [{"row": 1, "errors": [told]}]}}))
        # Naming a scope of another unit must read exactly like naming one that does not exist, or the answer tells
        # the caller which scopes exist elsewhere (D209 decision 7).
        self.assertEqual(answers["a scope of another unit"], answers["an unknown scope"])
        self.assertEqual(await self.stored(), (0, 0))
        done = await self.upload(both, csv("S1,1,20261101,10,1"), scope_code=self.line_b)
        self.assertEqual((done.status_code, await self.keys(self.bob), await self.keys(self.alice)), (200, [("S1", 1)], []), done.text)


class LegacyImportTests(GroupTwoCase):
    """The P1/P2/P3 import (POST /api/import) writes the older `records` tables, outside the common data entry and
    every data scope. Contract section 11, point 3: a form published into its own table takes the new path only."""

    async def legacy(self, filename, content=b"product_name,quantity\nwidget,3\n", state=JobStatus.VALIDATED):
        process_id = uuid.uuid4()
        async with self.Session() as db:
            db.add(UploadJob(id=uuid.uuid4(), process_id=process_id, filename=filename, file_content=content, status=state))
            await db.commit()
        response = await self.client.post("/api/import", headers=self.admin, json={"process_id": str(process_id)})
        status = (await self.sql("select status from upload_jobs where process_id = :p", p=process_id))[0].status
        return response, status

    async def older_records(self, lot):
        return (await self.sql("select count(*) as n from records where lot_no = :lot", lot=lot))[0].n

    async def test_the_older_import_refuses_a_form_published_into_its_own_table(self):
        self.app.include_router(routes_import.router, prefix="/api")
        lot = f"{secrets.randbelow(9000000) + 1000000}_01"
        # A form with the code P1 exists but is not published yet: the older import works as it always did.
        _, draft = await self.draft([F("lot")], code="P1")
        before, status = await self.legacy(f"P1_{lot}.csv")
        self.assertEqual((before.status_code, before.json()["imported_rows"], status, await self.older_records(lot)), (200, 1, "IMPORTED", 1), before.text)
        # Once a form with that code has a table of its own, a file that would be imported as P1 is refused: by its
        # name, and by having no P1/P2/P3 prefix at all (the older import takes such a file for P1).
        await self.publish(draft)
        other = f"{secrets.randbelow(9000000) + 1000000}_02"
        for filename in (f"p1_{other}.csv", f"{other}.csv"):
            with self.subTest(filename=filename):
                refused, status = await self.legacy(filename)
                self.assertEqual((refused.status_code, status), (409, "VALIDATED"), refused.text)
                # Read by a person: where to go instead, in the words of the screen, and no route.
                self.assertIn("「上傳資料」頁", refused.json()["detail"])
                self.assertNotIn("/api", refused.json()["detail"])
        self.assertEqual((await self.older_records(other), await self.older_records("0000000_00")), (0, 0))
        # Whatever state the upload job is in: one that failed its check is told the same, not to have itself checked.
        for state in (JobStatus.PENDING, JobStatus.IMPORTED):
            with self.subTest(state=state):
                self.assertEqual((await self.legacy(f"p1_{other}.csv", state=state))[0].status_code, 409)
        # P3 has no table of its own here: its files are not held back.
        self.assertNotEqual((await self.legacy(f"P3_{other}.csv", b"lot no,P3_No.\n" + other.encode() + b",x\n"))[0].status_code, 409)


class FormLinkTests(GroupTwoCase):
    """One link: the form designed on the screen (group 1) to P2, lot equals lot."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        async with self.Session() as db:
            reason = EditReason(id=uuid.uuid4(), tenant_id=self.tenant_id, code="new-" + self.tag, label="新增", is_active=True)
            db.add(reason)
            await db.commit()
        self.q_code = "Q" + secrets.token_hex(3)
        self.q = (await self.client.post("/api/forms", headers=self.admin, json={"code": self.q_code, "name": "品質抽查"})).json()["id"]
        fields = [{"name": "lot", "type": "string", "sourceName": "批號"},{"name": "qty", "type": "integer", "sourceName": "數量"}]
        saved = await self.client.put(f"/api/forms/{self.q_code}/schema", headers=self.admin, json={"fields": fields, "reason_id": str(reason.id)})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual((await self.client.post(f"/api/forms/{self.q_code}/publish", headers=self.admin)).status_code, 200)
        self.rules = [{"from": "field_1", "to": "lot_no_raw"}]

    async def link(self, headers=None, **changes):
        body = {"from_station_id": self.q, "to_station_id": str(self.p2), "flow_code": "default", "rules": self.rules, **changes}
        return await self.client.post("/api/form-links", headers=headers or self.admin, json=body)

    async def check(self, headers, lot, qty="1"):
        done = await self.client.post(f"/api/forms/{self.q_code}/upload", headers=headers,
                                      files={"file": ("q.csv", f"批號,數量\n{lot},{qty}\n".encode(), "text/csv")})
        self.assertEqual(done.status_code, 200, done.text)
        rows = (await self.client.get(f"/api/form-records/{self.q}", headers=self.admin, params={"limit": 500})).json()["records"]
        return next(row["id"] for row in rows if row["values"]["field_1"] == (lot or None) and row["values"]["field_2"] == int(qty))

    async def linked(self, headers, link_id, record_id, **params):
        return await self.client.get(f"/api/form-links/{link_id}/records/{record_id}", headers=headers, params=params)

    async def test_records_are_read_across_the_link_and_each_end_keeps_to_the_callers_scopes(self):
        created = await self.link()
        self.assertEqual(created.status_code, 201, created.text)
        link_id = created.json()["id"]
        await self.imported(self.alice, csv("L1,5,20261101,10,1", "L2,5,20261101,10,1"))
        await self.imported(self.bob, csv("L1,6,20261101,10,1"))
        mine = await self.check(self.alice, "L1")
        # Alice's check of lot L1: her unit's P2 record of that lot, every one of them, and not the other unit's.
        seen = await self.linked(self.alice, link_id, mine)
        self.assertEqual((seen.status_code, seen.json()["total"], [r["values"] for r in seen.json()["records"]]),
                         (200, 1, [{"lot_no_raw": "L1", "winder_number": 5}]), seen.text)
        self.assertNotIn(self.line_b, seen.text)
        # A caller not limited by scopes gets all matches, not the first one.
        everything = await self.linked(self.admin, link_id, mine)
        self.assertEqual(sorted(r["values"]["winder_number"] for r in everything.json()["records"]), [5, 6])
        self.assertEqual(everything.json()["total"], 2)
        # Bob cannot start from Alice's record: the same answer as for a record that does not exist.
        theirs, missing = await self.linked(self.bob, link_id, mine), await self.linked(self.bob, link_id, uuid.uuid4())
        self.assertEqual((theirs.status_code, missing.status_code, theirs.json()), (404, 404, missing.json()))
        # Backwards, from a P2 record to the checks of its lot; Bob's P2 record of L1 has no check in his unit.
        l1 = next(r["id"] for r in await self.p2_records(self.alice) if r["values"]["lot_no_raw"] == "L1")
        back = await self.linked(self.alice, link_id, l1, direction="backward")
        self.assertEqual([r["id"] for r in back.json()["records"]], [mine])
        bobs = (await self.p2_records(self.bob))[0]["id"]
        self.assertEqual((await self.linked(self.bob, link_id, bobs, direction="backward")).json()["total"], 0)
        # A record of the wrong end is not a record of this end.
        self.assertEqual((await self.linked(self.alice, link_id, l1)).status_code, 404)
        self.assertEqual((await self.linked(self.alice, uuid.uuid4(), mine)).status_code, 404)
        # Nothing of this used the older link table.
        self.assertEqual(await self.sql("select 1 from station_links where tenant_id = :t", t=self.tenant_id), [])

    async def test_an_empty_value_links_to_nothing_and_every_pair_must_hold(self):
        self.rules = [{"from": "field_1", "to": "lot_no_raw"}, {"from": "field_2", "to": "winder_number"}]
        link_id = (await self.link()).json()["id"]
        await self.imported(self.alice, csv("L1,5,20261101,10,1", "L1,6,20261101,10,1"))
        both = await self.check(self.alice, "L1", "6")
        self.assertEqual([r["values"]["winder_number"] for r in (await self.linked(self.alice, link_id, both)).json()["records"]], [6])
        other = await self.check(self.alice, "L1", "7")
        self.assertEqual((await self.linked(self.alice, link_id, other)).json()["total"], 0)
        empty = await self.check(self.alice, "", "5")
        self.assertEqual((await self.linked(self.alice, link_id, empty)).json(), {"total": 0, "limit": 50, "offset": 0, "records": []})

    async def test_a_rule_may_only_compare_record_fields_the_forms_define(self):
        for name, rules in (("an item field", [{"from": "field_1", "to": "trace_lot_no"}]),
                            ("a column outside the definition", [{"from": "field_1", "to": "extras"}]),
                            ("a field of the other form", [{"from": "lot_no_raw", "to": "lot_no_raw"}]),
                            ("fields of different types", [{"from": "field_1", "to": "winder_number"}]),
                            ("no pair", []), ("an expression", [{"from": "field_1", "to": "lot_no_raw", "op": "like"}])):
            with self.subTest(name):
                refused = await self.link(rules=rules)
                self.assertEqual(refused.status_code, 422, refused.text)
        itself = await self.link(to_station_id=self.q, rules=[{"from": "field_1", "to": "field_1"}])
        self.assertEqual(itself.status_code, 422, itself.text)                                # a form with itself
        self.assertEqual((await self.link(to_station_id=str(uuid.uuid4()))).status_code, 404)  # not a published form
        draft_id, _ = await self.draft([{"fieldKey": "lot", "type": "string"}])
        self.assertEqual((await self.link(to_station_id=str(draft_id))).status_code, 404)      # a form never published
        self.assertEqual(await self.sql("select 1 from form_links where tenant_id = :t", t=self.tenant_id), [])

    async def test_a_loop_in_a_flow_is_refused_and_two_forms_may_be_linked_more_than_once(self):
        self.assertEqual((await self.link()).status_code, 201)
        back = {"from_station_id": str(self.p2), "to_station_id": self.q, "rules": [{"from": "lot_no_raw", "to": "field_1"}]}
        self.assertEqual((await self.link(**back)).status_code, 409)                           # P2 -> Q would close the loop
        self.assertEqual((await self.link(**back, flow_code="rework")).status_code, 201)       # another flow is another graph
        self.assertEqual((await self.link()).status_code, 409)                                 # the same link twice
        second = await self.link(sort_order=1)
        self.assertEqual(second.status_code, 201, second.text)
        listed = await self.client.get("/api/form-links", headers=self.alice, params={"flow_code": "default"})
        self.assertEqual([(row["flow_code"], row["sort_order"], row["rules"]) for row in listed.json()],
                         [("default", 0, self.rules), ("default", 1, self.rules)])
        self.assertEqual(len((await self.client.get("/api/form-links", headers=self.alice)).json()), 3)
        gone = await self.client.delete(f"/api/form-links/{second.json()['id']}", headers=self.admin)
        self.assertEqual((gone.status_code, (await self.client.delete(f"/api/form-links/{second.json()['id']}", headers=self.admin)).status_code), (204, 404))

    async def test_the_list_says_which_links_the_delivery_brought_and_which_the_site_made(self):
        # Why (D256): an upgrade changes and removes the links the delivery brought and never the site's own. A person
        # deciding whether to remove a link here or in the Composer must be able to tell the two apart.
        made = await self.link()
        self.assertEqual((made.status_code, made.json()["created_by"]), (201, None))
        async with self.Session() as db:
            db.add(FormLink(id=uuid.uuid4(), tenant_id=self.tenant_id, from_station_id=uuid.UUID(self.q), to_station_id=self.p2,
                            flow_code="delivered", rules=self.rules, sort_order=0, created_by="composer-delivery"))
            await db.commit()
        listed = await self.client.get("/api/form-links", headers=self.alice)
        self.assertEqual({row["flow_code"]: row["created_by"] for row in listed.json()}, {"default": None, "delivered": "composer-delivery"})

    async def test_the_older_link_route_refuses_a_published_form_at_either_end(self):
        # Contract section 11, point 3: while station_links still exists, a form published into its own table is
        # linked through form_links only. Forms that are not published keep the older route as it was.
        plain = ["D" + secrets.token_hex(3), "D" + secrets.token_hex(3)]
        for code in plain:
            self.assertEqual((await self.client.post("/api/forms", headers=self.admin, json={"code": code, "name": code})).status_code, 201)
        body = {"flow_code": "default", "from_station_code": plain[0], "to_station_code": plain[1], "parent_column": "lot", "child_column": "lot"}
        self.assertEqual((await self.client.post("/api/dataflows/links", headers=self.admin, json=body)).status_code, 200)
        for method in ("POST", "PUT"):
            for ends in ({"from_station_code": self.q_code}, {"to_station_code": self.q_code}, {"from_station_code": self.q_code, "to_station_code": self.code}):
                with self.subTest(method=method, ends=ends):
                    refused = await self.client.request(method, "/api/dataflows/links", headers=self.admin, json={**body, "flow_code": "other", **ends})
                    self.assertEqual(refused.status_code, 409, refused.text)
                    self.assertEqual(refused.json()["detail"], "已發布的表單之間的關聯不在這裡設定，請洽管理者")
        links = await self.sql("select link_config from station_links where tenant_id = :t", t=self.tenant_id)
        self.assertEqual([row.link_config["flowCodes"] for row in links], [["default"]])

    async def test_setting_links_up_is_its_own_permission_and_links_stay_inside_the_tenant(self):
        self.assertEqual((await self.link(headers=self.alice)).status_code, 403)   # may read links, not set them
        link_id = (await self.link()).json()["id"]
        self.assertEqual((await self.client.delete(f"/api/form-links/{link_id}", headers=self.alice)).status_code, 403)
        no_grant = await self.headers(await self.role(self.line_a, grants=("forms.read",)))
        self.assertEqual((await self.client.get("/api/form-links", headers=no_grant)).status_code, 403)
        # Another tenant's form cannot be an end of a link here.
        other = await self.new_tenant()
        foreign, schema_id = await self.draft([{"fieldKey": "lot", "type": "string"}], tenant_id=other)
        await self.publish(schema_id, tenant_id=other)
        self.assertEqual((await self.link(to_station_id=str(foreign), rules=[{"from": "field_1", "to": "lot"}])).status_code, 404)
        # A link stored under another tenant does not exist here: not listed, not usable, not removable.
        async with self.Session() as db:
            theirs = FormLink(id=uuid.uuid4(), tenant_id=other, from_station_id=uuid.UUID(self.q), to_station_id=self.p2,
                              flow_code="default", rules=self.rules, sort_order=5)
            db.add(theirs)
            await db.commit()
        mine = await self.check(self.alice, "L1")
        self.assertEqual((await self.linked(self.alice, theirs.id, mine)).status_code, 404)
        self.assertEqual((await self.client.delete(f"/api/form-links/{theirs.id}", headers=self.admin)).status_code, 404)
        self.assertEqual([row["id"] for row in (await self.client.get("/api/form-links", headers=self.admin)).json()], [link_id])
