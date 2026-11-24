"""Vertical slice, group 1 (contract section 5, D209): a form that is not P1, P2 or P3 and has no items, designed and
published on the screen, records uploaded on the screen by two units, edited with an entry in the edit history, and a
later version that adds a field while older records stay readable.

Everything goes over HTTP through the real entry middleware and the real generic-forms and edit routers, on PostgreSQL.
Why it matters: this is the first path where a person's records reach a table of their own, and every step of it must
keep each unit to its own records and never write half a file.
"""
import asyncio
import secrets
import uuid
from unittest import mock

from sqlalchemy import text

from app.api import deps, routes_edit, routes_generic_forms
from app.form_data import entry
from app.models.core.edit_reason import EditReason
from app.models.core.tenant import Tenant

from test_scopes import HttpCase

FIELDS = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
          {"name": "qty", "type": "integer", "sourceName": "數量"},
          {"name": "made", "type": "date", "sourceName": "日期"}]


def csv(*rows, header="批號,數量,日期"):
    return ("\n".join([header, *rows]) + "\n").encode("utf-8")


class GroupOneTests(HttpCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
        self.app.include_router(routes_edit.router, prefix="/api/edit")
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
        work = ("forms.read", "forms.import", "edit.record_edit", "edit.reasons_read")
        self.alice = await self.headers(await self.role(self.line_a, grants=work))
        self.bob = await self.headers(await self.role(self.line_b, grants=work))
        self.code = "Q" + secrets.token_hex(3)
        created = await self.client.post("/api/forms", headers=self.admin, json={"code": self.code, "name": "品質抽查"})
        self.assertEqual(created.status_code, 201, created.text)
        self.form_id = created.json()["id"]

    async def save(self, fields):
        return await self.client.put(f"/api/forms/{self.code}/schema", headers=self.admin, json={"fields": fields, "reason_id": self.reason})

    async def publish_latest(self):
        return await self.client.post(f"/api/forms/{self.code}/publish", headers=self.admin)

    async def upload(self, headers, content, **data):
        return await self.client.post(f"/api/forms/{self.code}/upload", headers=headers,
                                      files={"file": ("records.csv", content, "text/csv")}, data=data)

    async def records(self, headers):
        response = await self.client.get(f"/api/form-records/{self.form_id}", headers=headers, params={"sort": "field_1"})
        self.assertEqual(response.status_code, 200, response.text)
        return [row["values"] for row in response.json()["records"]]

    async def listed(self):
        return next(row for row in (await self.client.get("/api/forms", headers=self.admin)).json() if row["code"] == self.code)

    async def published(self):
        saved = await self.save(FIELDS)
        self.assertEqual(saved.status_code, 200, saved.text)
        done = await self.publish_latest()
        self.assertEqual(done.status_code, 200, done.text)
        return saved.json()

    async def test_designing_saves_a_draft_with_system_keys_and_publishing_creates_the_table(self):
        saved = await self.save(FIELDS)
        body = saved.json()
        self.assertEqual((saved.status_code, body["status"], body["schema_version"], body["published_version"]), (200, "draft", 1, None))
        self.assertEqual([(f["fieldKey"], f["name"], f["sourceName"]) for f in body["fields"]],
                         [("field_1", "lot", "批號"), ("field_2", "qty", "數量"), ("field_3", "made", "日期")])
        # Nothing can be written before publishing: the draft has no table.
        early = await self.upload(self.alice, csv("L1,1,2026-11-01"))
        self.assertEqual(early.status_code, 422, early.text)
        # The person on the upload page reads this: it says what to do in their words, and names no route.
        told = early.json()["detail"]
        self.assertIn("發布", told)
        self.assertFalse(any(word in told for word in ("/api", "PUT", "schema")), told)
        self.assertEqual((await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).status_code, 404)
        done = await self.publish_latest()
        self.assertEqual((done.status_code, done.json()["version"], done.json()["added_fields"]),
                         (200, 1, ["field_1", "field_2", "field_3"]), done.text)
        table = "form_" + uuid.UUID(self.form_id).hex[:12]
        self.assertTrue(await self.table_exists(table))
        self.assertEqual(((await self.listed())["status"], (await self.listed())["published_version"]), ("published", 1))
        self.assertEqual((await self.publish_latest()).status_code, 409)  # nothing left to publish

    async def test_each_unit_uploads_into_its_own_scope_and_sees_only_its_own(self):
        await self.published()
        a = await self.upload(self.alice, csv("A1,1,2026-11-01", "A2,2,2026-11-02"))
        b = await self.upload(self.bob, csv("B1,3,2026-11-03"))
        self.assertEqual((a.status_code, a.json()["imported"], b.status_code, b.json()["imported"]), (200, 2, 200, 1), (a.text, b.text))
        # Without items a row is a record: the record count is imported, and no item rows.
        self.assertEqual([(r.json()["imported_records"], r.json()["imported_items"]) for r in (a, b)], [(2, 0), (1, 0)])
        self.assertEqual([r["field_1"] for r in await self.records(self.alice)], ["A1", "A2"])
        self.assertEqual(await self.records(self.bob), [{"field_1": "B1", "field_2": 3, "field_3": "2026-11-03"}])
        self.assertEqual([r["field_1"] for r in await self.records(self.admin)], ["A1", "A2", "B1"])

    async def test_a_file_with_a_taken_key_or_a_bad_value_is_refused_whole_and_names_the_rows(self):
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        # The key A1 belongs to another unit: refused in the same words as any taken key, nothing of the file written.
        taken = await self.upload(self.bob, csv("B1,1,2026-11-01", "A1,2,2026-11-02", "B2,3,2026-11-03"))
        self.assertEqual(taken.status_code, 409, taken.text)
        self.assertEqual([e["row"] for e in taken.json()["detail"]["errors"]], [2])
        self.assertNotIn("line", taken.text)
        twice = await self.upload(self.bob, csv("B1,1,2026-11-01", "B1,2,2026-11-02"))
        self.assertEqual((twice.status_code, [e["row"] for e in twice.json()["detail"]["errors"]]), (409, [2]))
        bad = await self.upload(self.bob, csv("B1,many,2026-11-01", "B2,2,someday", "B3,3,2026-11-03"))
        self.assertEqual((bad.status_code, [e["row"] for e in bad.json()["detail"]["errors"]]), (422, [1, 2]))
        missing = await self.upload(self.bob, csv(",1,2026-11-01"))
        self.assertEqual(missing.status_code, 422, missing.text)
        no_key_column = await self.upload(self.bob, csv("1,2026-11-01", header="數量,日期"))
        self.assertEqual(no_key_column.status_code, 422, no_key_column.text)
        self.assertEqual(await self.records(self.bob), [])
        self.assertEqual((await self.upload(self.bob, csv("B9,1,2026-11-01"), allow_duplicate="true")).status_code, 422)

    async def test_columns_the_form_does_not_define_are_kept_and_the_scope_can_be_named(self):
        await self.published()
        both = await self.headers(await self.role(self.line_a, self.line_b, grants=("forms.read", "forms.import")))
        self.assertEqual((await self.upload(both, csv("X1,1,2026-11-01"))).status_code, 422)  # two scopes, none named
        response = await self.upload(both, csv("X1,1,2026-11-01,紅", header="批號,數量,日期,顏色"), scope_code=self.line_b)
        self.assertEqual(response.status_code, 200, response.text)
        row = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.bob)).json()["records"][0]
        self.assertEqual((row["scope_code"], row["extras"]), (self.line_b, {"顏色": "紅"}))
        elsewhere = await self.upload(self.alice, csv("X2,1,2026-11-01"), scope_code=self.line_b)
        self.assertEqual(elsewhere.status_code, 422, elsewhere.text)

    async def test_a_record_is_edited_within_its_scope_and_the_change_is_in_the_history(self):
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        record = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"][0]
        path = f"/api/edit/form-records/{self.form_id}/{record['id']}"
        done = await self.client.patch(path, headers=self.alice, json={"reason_id": self.reason, "changes": {"field_2": "5", "field_3": "2026-11-01"}})
        self.assertEqual((done.status_code, done.json()["changes"]), (200, {"field_2": 5}), done.text)
        history = await self.sql("select table_code, before_json, after_json, reason_id from row_edits where record_id = :id", id=uuid.UUID(record["id"]))
        self.assertEqual([(h.table_code, h.before_json, h.after_json, str(h.reason_id)) for h in history],
                         [(self.form_id, {"field_2": 1}, {"field_2": 5}, self.reason)])
        # Another unit: the same answer as a record that does not exist, and nothing written anywhere.
        theirs = await self.client.patch(path, headers=self.bob, json={"reason_id": self.reason, "changes": {"field_2": "9"}})
        missing = await self.client.patch(f"/api/edit/form-records/{self.form_id}/{uuid.uuid4()}", headers=self.bob,
                                          json={"reason_id": self.reason, "changes": {"field_2": "9"}})
        self.assertEqual((theirs.status_code, missing.status_code, theirs.json()), (404, 404, missing.json()))
        for changes in ({"scope_code": self.line_b}, {"unknown": 1}, {"field_2": "many"}):
            with self.subTest(changes=changes):
                refused = await self.client.patch(path, headers=self.alice, json={"reason_id": self.reason, "changes": changes})
                self.assertEqual(refused.status_code, 422, refused.text)
        inactive = await self.client.patch(path, headers=self.alice, json={"reason_id": str(uuid.uuid4()), "changes": {"field_2": "6"}})
        self.assertEqual(inactive.status_code, 422)
        self.assertEqual((await self.records(self.alice))[0]["field_2"], 5)
        self.assertEqual(len(await self.sql("select 1 from row_edits where record_id = :id", id=uuid.UUID(record["id"]))), 1)

    async def test_an_edit_that_changes_nothing_leaves_no_history(self):
        # Why: the history is what an auditor reads. An entry with nothing in it says a change was made when none was.
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        record = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"][0]
        same = await self.client.patch(f"/api/edit/form-records/{self.form_id}/{record['id']}", headers=self.alice,
                                       json={"reason_id": self.reason, "changes": {"field_2": "1", "field_3": "2026-11-01"}})
        self.assertEqual((same.status_code, same.json()["unchanged"], same.json()["changes"]), (200, True, {}), same.text)
        self.assertEqual(same.json()["values"]["field_2"], 1)   # the fields the screen reads are all still there
        self.assertEqual(await self.sql("select 1 from row_edits where record_id = :id", id=uuid.UUID(record["id"])), [])
        after = (await self.client.get(f"/api/form-records/{self.form_id}/{record['id']}", headers=self.alice)).json()
        self.assertEqual(after["updated_at"], record["updated_at"])   # not even the time of the last change moves

    async def test_two_people_changing_one_record_at_once_each_get_the_value_they_replaced(self):
        # Why: each history entry must hold the value its change really replaced. Without the lock both requests read
        # the same old value, and the history shows two changes from 1 although the second one replaced 2.
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        record = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"][0]
        path = f"/api/edit/form-records/{self.form_id}/{record['id']}"
        update = routes_edit.entry.update_record

        async def slow(*args, **kwargs):   # widens the gap between reading the old value and writing the new one
            await asyncio.sleep(0.5)
            return await update(*args, **kwargs)
        with mock.patch.object(routes_edit.entry, "update_record", slow):
            done = await asyncio.gather(*(self.client.patch(path, headers=self.alice, json={"reason_id": self.reason, "changes": {"field_2": value}})
                                          for value in ("2", "3")))
        self.assertEqual([r.status_code for r in done], [200, 200], [r.text for r in done])
        history = await self.sql("select before_json, after_json from row_edits where record_id = :id", id=uuid.UUID(record["id"]))
        # created_at is when each transaction began, not when it committed, so the chain is put in order by its values.
        steps = sorted(((h.before_json["field_2"], h.after_json["field_2"]) for h in history), key=lambda step: step[0] != 1)
        self.assertIn(steps, ([(1, 2), (2, 3)], [(1, 3), (3, 2)]), steps)
        self.assertEqual((await self.records(self.alice))[0]["field_2"], steps[-1][1])

    async def test_a_taken_key_cannot_be_edited_in_either(self):
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01", "A2,2,2026-11-02"))
        second = [r for r in (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"]
                  if r["values"]["field_1"] == "A2"][0]
        clash = await self.client.patch(f"/api/edit/form-records/{self.form_id}/{second['id']}", headers=self.alice,
                                        json={"reason_id": self.reason, "changes": {"field_1": "A1"}})
        self.assertEqual(clash.status_code, 409, clash.text)
        self.assertEqual(await self.sql("select 1 from row_edits where record_id = :id", id=uuid.UUID(second["id"])), [])

    async def test_a_later_version_adds_a_field_and_older_records_stay_readable(self):
        first = await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        # The screen sends back the keys it knows; the new field gets the next free key.
        fields = [{**f, "fieldKey": known["fieldKey"]} for f, known in zip(FIELDS, first["fields"])]
        fields.append({"name": "note", "type": "string", "sourceName": "備註"})
        saved = await self.save(fields)
        self.assertEqual([f["fieldKey"] for f in saved.json()["fields"]], ["field_1", "field_2", "field_3", "field_4"])
        # Until the new version is published, records still go to version 1 and the draft column does not exist.
        self.assertEqual(((await self.listed())["status"], (await self.listed())["published_version"]), ("draft", 1))
        done = await self.publish_latest()
        self.assertEqual((done.status_code, done.json()["added_fields"]), (200, ["field_4"]), done.text)
        await self.upload(self.alice, csv("A2,2,2026-11-02,新", header="批號,數量,日期,備註"))
        self.assertEqual(await self.records(self.alice), [
            {"field_1": "A1", "field_2": 1, "field_3": "2026-11-01", "field_4": None},
            {"field_1": "A2", "field_2": 2, "field_3": "2026-11-02", "field_4": "新"}])
        versions = [row["schema_version_id"] for row in (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice,
                                                                                  params={"sort": "field_1"})).json()["records"]]
        self.assertEqual(len(set(versions)), 2)  # each record keeps the version it was written under

    async def test_a_field_cannot_be_dropped_or_retyped_after_publishing_and_the_form_stays_as_it_was(self):
        first = await self.published()
        keyed = [{**f, "fieldKey": known["fieldKey"]} for f, known in zip(FIELDS, first["fields"])]
        for name, fields in (("dropped", keyed[:2]), ("retyped", [keyed[0], {**keyed[1], "type": "decimal"}, keyed[2]])):
            with self.subTest(name):
                self.assertEqual((await self.save(fields)).status_code, 200)
                refused = await self.publish_latest()
                self.assertEqual(refused.status_code, 422, refused.text)
                self.assertEqual((await self.listed())["published_version"], 1)
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        self.assertEqual(len(await self.records(self.alice)), 1)

    async def test_a_draft_can_be_deleted_and_a_published_form_cannot(self):
        # Why: a published form's records live in a table of its own. Deleting the form alone would leave that table
        # and every unit's records in it with nothing pointing at them, so the delete is refused and nothing moves.
        await self.save(FIELDS)
        draft_code = "D" + secrets.token_hex(3)
        self.assertEqual((await self.client.post("/api/forms", headers=self.admin, json={"code": draft_code, "name": "草稿"})).status_code, 201)
        self.assertEqual((await self.client.delete(f"/api/forms/{draft_code}", headers=self.admin)).status_code, 204)
        self.assertNotIn(draft_code, [row["code"] for row in (await self.client.get("/api/forms", headers=self.admin)).json()])
        await self.publish_latest()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        await self.upload(self.bob, csv("B1,2,2026-11-02"))
        table = "form_" + uuid.UUID(self.form_id).hex[:12]
        refused = await self.client.delete(f"/api/forms/{self.code}", headers=self.admin)
        self.assertEqual((refused.status_code, refused.json()), (409, {"detail": "這張表單已發布，紀錄都保存在系統中，不能刪除"}))
        self.assertEqual((await self.listed())["published_version"], 1)
        self.assertEqual((await self.sql(f'select count(*) as n from "{table}"'))[0].n, 2)
        self.assertEqual((await self.sql("select count(*) as n from form_tables where station_id = :s", s=self.form_id))[0].n, 1)
        self.assertEqual([r["field_1"] for r in await self.records(self.alice)], ["A1"])

    async def test_the_old_routes_leave_a_published_form_alone(self):
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        record = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"][0]
        for method, path, extra in (
                ("GET", f"/api/forms/{self.code}/records", {}),
                ("DELETE", f"/api/forms/{self.code}/records/{record['id']}", {}),
                ("POST", f"/api/forms/{self.code}/import/preview", {"files": {"file": ("x.csv", csv("A9,1,2026-11-01"), "text/csv")}}),
                ("POST", f"/api/forms/{self.code}/import/commit", {"files": {"file": ("x.csv", csv("A9,1,2026-11-01"), "text/csv")}}),
                ("PATCH", f"/api/edit/records/{self.code}/{record['id']}", {"json": {"reason_id": self.reason, "changes": {"lot": "Z"}}})):
            with self.subTest(path=path):
                response = await self.client.request(method, path, headers=self.admin, **extra)
                self.assertEqual(response.status_code, 409, response.text)
                # The forms screen shows this text: it names the pages to use, not routes.
                self.assertIn("此表單已發布", response.json()["detail"])
                self.assertNotIn("/api", response.json()["detail"])
        self.assertEqual([r["field_1"] for r in await self.records(self.alice)], ["A1"])

    async def test_keys_given_back_must_belong_to_the_form(self):
        await self.published()
        foreign = await self.save([{**FIELDS[0], "fieldKey": "field_99"}])
        self.assertEqual(foreign.status_code, 422, foreign.text)
        same_name = await self.save([FIELDS[0], {**FIELDS[1], "name": "lot"}])
        self.assertEqual(same_name.status_code, 422, same_name.text)
        uppercase_type = await self.save([{**FIELDS[0], "type": "json"}])
        self.assertEqual(uppercase_type.status_code, 422, uppercase_type.text)

    async def test_sending_the_same_file_again_stores_nothing_twice(self):
        # Why: a person who did not see the answer (a timeout, a closed tab) sends the file again. The file is either
        # all in already or not at all, so the second time must be refused whole, naming every row, and store nothing.
        await self.published()
        first = await self.upload(self.alice, csv("A1,1,2026-11-01", "A2,2,2026-11-02"))
        self.assertEqual(first.status_code, 200, first.text)
        again = await self.upload(self.alice, csv("A1,1,2026-11-01", "A2,2,2026-11-02"))
        self.assertEqual((again.status_code, [e["row"] for e in again.json()["detail"]["errors"]]), (409, [1, 2]))
        self.assertEqual([r["field_1"] for r in await self.records(self.alice)], ["A1", "A2"])

    async def test_two_uploads_at_once_with_a_key_in_common_leave_no_half_file(self):
        # Why: the upload checks its keys and then writes; another upload can store one of them in between. The rows
        # cannot be named then (D216), but the person must be told in their words that nothing was written.
        await self.published()
        access = entry.Access(self.tenant_id, frozenset({self.line_a}))
        async with self.Session() as other:
            await entry.insert_record(other, access, uuid.UUID(self.form_id), {"field_1": "C2"})
            racing = asyncio.create_task(self.upload(self.bob, csv("C1,1,2026-11-01", "C2,2,2026-11-02", "C3,3,2026-11-03")))
            for _ in range(100):
                waiting = await self.sql("select count(*) as n from pg_stat_activity where wait_event_type = 'Lock'")
                if waiting[0].n:
                    break
                await asyncio.sleep(0.1)
            self.assertTrue(waiting[0].n, "the upload never waited on the key")
            await other.commit()
        lost = await racing
        self.assertEqual(lost.status_code, 409, lost.text)
        told = lost.json()["detail"]
        self.assertIsInstance(told, str)  # shown as it is by the upload page
        self.assertIn("整個檔案都沒有寫入", told)
        self.assertFalse(any(word in told for word in ("/api", "form_", "insert", "Integrity")), told)
        self.assertEqual(await self.records(self.bob), [])
        self.assertEqual([r["field_1"] for r in await self.records(self.admin)], ["C2"])

    async def test_an_upload_is_recorded_once_and_only_when_it_is_written(self):
        # Why: the operations log and the audit events tell an auditor what was imported. The batch write (D216) must
        # leave what is recorded for an upload exactly as it was: one entry per stored file, none for a refused one.
        await self.published()
        with mock.patch.object(routes_generic_forms, "_record_activity", new=mock.AsyncMock()) as recorded:
            done = await self.upload(self.alice, csv("A1,1,2026-11-01", "A2,2,2026-11-02"))
            self.assertEqual(done.status_code, 200, done.text)
            refused = await self.upload(self.alice, csv("A3,1,2026-11-01", "A1,2,2026-11-02"))
            self.assertEqual(refused.status_code, 409, refused.text)
        self.assertEqual(recorded.await_count, 1)
        _, tenant_id, action, describe = recorded.await_args.args
        self.assertEqual((tenant_id, action, describe), (self.tenant_id, "forms.upload", f"form={self.code} imported=2"))
        self.assertEqual(recorded.await_args.kwargs, {"form_code": self.code, "imported": 2, "skipped": 0, "error_count": 0})

    async def test_a_dry_run_answers_as_the_upload_would_and_writes_and_records_nothing(self):
        # Why: the upload page shows this answer and asks the person to confirm (D220). If the check and the upload
        # could disagree, a person would confirm one thing and get another; if the check wrote or was recorded, looking
        # would change the data or the audit trail.
        await self.published()
        await self.upload(self.alice, csv("A1,1,2026-11-01"))
        with mock.patch.object(routes_generic_forms, "_record_activity", new=mock.AsyncMock()) as recorded:
            good = await self.upload(self.alice, csv("A2,2,2026-11-02", "A3,3,2026-11-03"), dry_run="true")
            self.assertEqual((good.status_code, good.json()["total"], good.json()["imported"], good.json()["imported_records"]),
                             (200, 2, 0, 2), good.text)
            # Refused for the same rows, with the same status, as the upload itself refuses them.
            for content in (csv("A4,1,2026-11-01", "A1,2,2026-11-02"), csv("A4,many,2026-11-01", "A5,2,2026-11-02")):
                checked = await self.upload(self.alice, content, dry_run="true")
                real = await self.upload(self.alice, content)
                self.assertEqual((checked.status_code, checked.json()), (real.status_code, real.json()))
                self.assertIn(checked.status_code, (409, 422))
        self.assertEqual(recorded.await_count, 0)
        self.assertEqual([row["field_1"] for row in await self.records(self.alice)], ["A1"])
        # The file that was only checked can still be uploaded: the check took none of its keys.
        done = await self.upload(self.alice, csv("A2,2,2026-11-02", "A3,3,2026-11-03"))
        self.assertEqual((done.status_code, done.json()["imported"]), (200, 2), done.text)

    async def test_a_dry_run_of_a_form_on_the_older_records_is_refused_and_writes_nothing(self):
        # Why: that upload skips rows instead of refusing the file; taking dry_run for an upload would write the rows.
        await self.save(FIELDS)
        async with self.engine.begin() as connection:
            await connection.execute(text("update station_schemas set is_active = true where station_id = :id"),
                                     {"id": uuid.UUID(self.form_id)})
        checked = await self.upload(self.admin, csv("A1,1,2026-11-01"), dry_run="true")
        self.assertEqual(checked.status_code, 422, checked.text)
        self.assertEqual(await self.sql("select id from generic_records where station_id = :id", id=uuid.UUID(self.form_id)), [])

    # A client changes the published form (D214, contract 13.3, 13.4). Files made before the change keep arriving:
    # nothing of them may vanish without a word, and a missing column must say why it is missing.

    async def changed(self, change):
        """Publish the next version of the form, with change(fields) applied to the current definition."""
        fields = [dict(field) for field in (await self.listed())["fields"]]
        change({field["name"]: field for field in fields})
        _, schema_id = await self.draft(fields, unique=[f["fieldKey"] for f in fields if f.get("is_key")],
                                        station_id=uuid.UUID(self.form_id))
        await self.publish(schema_id)

    async def extras(self):
        table = "form_" + uuid.UUID(self.form_id).hex[:12]
        return [row.extras for row in await self.sql(f'select extras from "{table}" order by f_field_1')]

    async def test_the_column_of_a_field_switched_off_is_kept_and_the_answer_says_so(self):
        await self.published()
        await self.changed(lambda fields: fields["qty"].update(disabled=True))
        done = await self.upload(self.alice, csv("D1,3,2026-11-01"))
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(done.json()["stored_only"], [{"column": "數量", "message": "「qty」已停用，這一欄只保存、不能查詢"}])
        self.assertEqual([(r["field_1"], r["field_2"]) for r in await self.records(self.alice)], [("D1", None)])
        self.assertEqual(await self.extras(), [{"數量": "3"}])
        # A file without the column says nothing more.
        plain = await self.upload(self.alice, csv("D2,,2026-11-01", header="批號,其他,日期"))
        self.assertEqual((plain.status_code, plain.json()["stored_only"]), (200, []), plain.text)

    async def test_a_renamed_column_under_its_old_name_is_listed_or_refused_with_the_reason(self):
        await self.published()
        await self.changed(lambda fields: fields["qty"].update(sourceName="件數"))
        done = await self.upload(self.alice, csv("R1,3,2026-11-01"))
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(done.json()["stored_only"], [
            {"column": "數量", "message": "這一欄是「qty」以前的匯入欄名，現在的欄名是「件數」；這一欄只保存、不能查詢"}])
        self.assertEqual(await self.extras(), [{"數量": "3"}])
        # The new name is read into the field.
        await self.upload(self.alice, csv("R2,4,2026-11-01", header="批號,件數,日期"))
        self.assertEqual([(r["field_1"], r["field_2"]) for r in await self.records(self.alice)], [("R1", None), ("R2", 4)])
        # A required column under its old name refuses the file and says it was renamed.
        await self.changed(lambda fields: fields["lot"].update(sourceName="批次"))
        refused = await self.upload(self.alice, csv("R3,5,2026-11-01", header="批號,件數,日期"))
        self.assertEqual((refused.status_code, refused.json()["detail"]), (422,
            "檔案缺少必填欄位：批次（這個欄位的匯入欄名已由「批號」改為「批次」，檔案中還是舊欄名）"), refused.text)

    # The screen changes the published form by tier (D214, contract 13.4, 13.5), through the real routes.

    def screen_fields(self, **changes):
        """FIELDS as the screen sends them back after the first save: with their keys, and these changes by name."""
        return [{**field, "fieldKey": "field_%d" % number, **changes.get(field["name"], {})}
                for number, field in enumerate(FIELDS, start=1)]

    async def test_the_screen_saves_limits_options_and_a_switch_and_refuses_what_cannot_be_held(self):
        await self.published()
        saved = await self.save(self.screen_fields(qty={"min": "1", "max": ""}, lot={"label": "批號"}))
        self.assertEqual(saved.status_code, 200, saved.text)
        qty = next(field for field in saved.json()["fields"] if field["name"] == "qty")
        self.assertEqual((qty.get("min"), "max" in qty, qty.get("disabled")), ("1", False, None))  # an empty box is no limit
        for wrong, said in (({"qty": {"min": 0.1}}, "「qty」的下限須以文字寫成十進位數字"),
                            ({"made": {"min": "1"}}, "「made」不是數字欄位"),
                            ({"lot": {"disabled": True}}, "識別鍵，不能停用")):
            refused = await self.save(self.screen_fields(**wrong))
            with self.subTest(wrong=wrong):
                self.assertEqual(refused.status_code, 422, refused.text)
                self.assertIn(said, refused.json()["detail"])

    async def test_a_tightening_change_is_checked_confirmed_and_published_with_the_counts_of_that_moment(self):
        await self.published()
        await self.upload(self.alice, csv("T1,5,2026-11-01", "T2,50,2026-11-01"))
        self.assertEqual((await self.save(self.screen_fields(qty={"max": "10"}))).status_code, 200)
        checked = await self.client.get(f"/api/forms/{self.code}/publish-check", headers=self.admin)
        self.assertEqual(checked.status_code, 200, checked.text)
        check = checked.json()
        self.assertEqual((check["tier"], [(c["kind"], c["records"], c["text"]) for c in check["changes"]]),
                         (2, [("max_tighten", 1, "「qty」降低上限：（無） → 10")]))
        held = await self.publish_latest()
        self.assertEqual(held.status_code, 409, held.text)
        self.assertEqual(held.json()["detail"]["check"]["fingerprint"], check["fingerprint"])
        await self.upload(self.alice, csv("T3,60,2026-11-01"))   # still written: the draft is not published yet
        with mock.patch.object(routes_generic_forms, "_record_activity", new=mock.AsyncMock()) as recorded:
            done = await self.client.post(f"/api/forms/{self.code}/publish", headers=self.admin, json={"confirm": check["fingerprint"]})
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(done.json()["check"]["changes"][0]["records"], 2)
        self.assertEqual(recorded.await_args.kwargs["tier"], 2)
        self.assertEqual(recorded.await_args.kwargs["changes"], [{"field": "field_2", "kind": "max_tighten", "tier": 2, "records": 2}])
        refused = await self.upload(self.alice, csv("T4,11,2026-11-01"))
        self.assertEqual(refused.status_code, 422, refused.text)
        self.assertIn("「qty」的值不能大於 10", str(refused.json()["detail"]))

    async def test_a_change_of_the_table_is_refused_as_an_engineer_s_and_checking_is_the_designers_to_do(self):
        await self.published()
        self.assertEqual((await self.save(self.screen_fields(qty={"type": "decimal"}))).status_code, 200)
        refused = await self.publish_latest()
        self.assertEqual(refused.status_code, 422, refused.text)
        self.assertIn("需要工程師處理", refused.json()["detail"])
        self.assertIn("「qty」改型別：整數 → 小數", refused.json()["detail"])
        self.assertNotIn("integer", refused.json()["detail"])
        # Looking at the impact is part of designing a form (the entry that saves and publishes), not of entering records.
        designer = await self.headers(await self.role(self.line_a, grants=("forms.design",)))
        self.assertEqual((await self.client.get(f"/api/forms/{self.code}/publish-check", headers=designer)).status_code, 200)
        self.assertEqual((await self.client.get(f"/api/forms/{self.code}/publish-check", headers=self.alice)).status_code, 403)

    async def test_the_form_names_the_fields_of_each_version_its_records_were_written_under(self):
        # An older record keeps the definition it was written with (D214, thread section 7): the screen needs, for the
        # version a record carries, the fields that version had, since the record itself comes back with every field.
        first = await self.published()
        await self.upload(self.alice, csv("V1,1,2026-11-01"))
        self.assertEqual((await self.save([*self.screen_fields(), {"name": "note", "type": "string"}])).status_code, 200)
        self.assertEqual((await self.publish_latest()).status_code, 200)
        listed = await self.listed()
        versions = {key: sorted(fields) for key, fields in listed["version_fields"].items()}
        (record,) = (await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice)).json()["records"]
        self.assertEqual(versions[record["schema_version_id"]], ["field_1", "field_2", "field_3"])
        self.assertIn("field_4", record["values"])   # still every field of the current definition, as before
        self.assertEqual(sorted(len(fields) for fields in versions.values()), [3, 4])
        self.assertEqual(first["version_fields"], {})   # saved before the first publish: no version records can carry yet
        # A draft is no version records can carry.
        await self.save(self.screen_fields())
        self.assertEqual(len((await self.listed())["version_fields"]), 2)

    async def test_a_draft_is_never_what_the_upload_page_and_the_records_are_shown_with(self):
        # Seen on a deployed system (thread section 12): a draft turned 數量 into text, the upload page said text, the
        # server checked the published integer. The list names the version records go to apart from the latest (D218).
        saved = await self.save(FIELDS)
        self.assertIsNone(saved.json()["in_use"])          # drafts only: nothing can be uploaded, so no fields to map
        self.assertIsNone((await self.listed())["in_use"])
        await self.publish_latest()
        draft = self.screen_fields(qty={"label": "數量（草稿）", "disabled": True})
        saved = await self.save([*draft, {"name": "note", "type": "string"}])
        listed = await self.listed()
        self.assertEqual(listed["status"], "draft")
        in_use = {field["fieldKey"]: field for field in listed["in_use"]["fields"]}
        self.assertEqual(sorted(in_use), ["field_1", "field_2", "field_3"])                 # not the draft's new field
        self.assertEqual((in_use["field_2"]["label"], in_use["field_2"].get("disabled")), ("qty", None))
        self.assertEqual(listed["in_use"]["unique_key_fields"], ["field_1"])
        self.assertEqual(len(listed["fields"]), 4)                                           # the editor still edits the draft
        self.assertEqual(saved.json()["in_use"], listed["in_use"])  # the save's answer replaces the form on the screen
        # And it is the version the server checks: the draft switched qty off, the upload still writes it.
        self.assertEqual((await self.upload(self.alice, csv("D1,5,2026-11-01"))).status_code, 200)
        self.assertEqual((await self.records(self.alice))[0]["field_2"], 5)

    async def test_a_form_still_on_the_older_records_is_shown_with_the_version_its_upload_reads(self):
        # Seeded by another Kit (query-traceability-kit): active the old way, no table of its own, status left draft.
        # The older upload reads that active version, so the screen must show it, not "never published".
        await self.save(FIELDS)
        async with self.engine.begin() as connection:
            await connection.execute(text("update station_schemas set is_active = true where station_id = :id"),
                                     {"id": uuid.UUID(self.form_id)})
        await self.save([*self.screen_fields(), {"name": "note", "type": "string"}])
        listed = await self.listed()
        self.assertEqual((listed["published_version"], listed["schema_version"]), (None, 2))
        self.assertEqual([field["name"] for field in listed["in_use"]["fields"]], ["lot", "qty", "made"])

    async def test_records_written_together_are_listed_in_one_order_by_key_and_paged_without_repeats(self):
        # One upload is one transaction, so its records share created_at (seen on a deployed system: "同一秒寫入的紀錄
        # 順序不固定"). The screen sorts them by the key after the time; whatever the order, a page must never repeat a
        # record of another page or skip one (D214, thread section 9).
        await self.published()
        lots = ["K%02d" % n for n in (7, 3, 11, 1, 9, 5, 2)]
        self.assertEqual((await self.upload(self.alice, csv(*(f"{lot},1,2026-11-01" for lot in lots)))).status_code, 200)

        async def page(offset):
            got = await self.client.get(f"/api/form-records/{self.form_id}", headers=self.alice,
                                        params={"sort": "-created_at,field_1", "limit": 3, "offset": offset})
            self.assertEqual(got.status_code, 200, got.text)
            return [row["values"]["field_1"] for row in got.json()["records"]]
        first = [lot for offset in (0, 3, 6) for lot in await page(offset)]
        self.assertEqual(first, sorted(lots))
        self.assertEqual([lot for offset in (0, 3, 6) for lot in await page(offset)], first)

    async def test_the_display_name_set_on_the_screen_names_the_field_in_what_an_upload_is_told(self):
        # One display name everywhere a person reads (D214, thread section 9): set on the editing screen, a first-tier
        # change, and used by the message about a value that does not fit, with the type in business words.
        await self.published()
        self.assertEqual((await self.save(self.screen_fields(qty={"label": "數量"}))).status_code, 200)
        check = (await self.client.get(f"/api/forms/{self.code}/publish-check", headers=self.admin)).json()
        self.assertEqual([(c["kind"], c["tier"], c["text"]) for c in check["changes"]], [("label", 1, "「數量」改顯示名稱：qty → 數量")])
        self.assertEqual((await self.publish_latest()).status_code, 200)
        refused = await self.upload(self.alice, csv("M1,three,2026-11-01"))
        self.assertEqual(refused.status_code, 422, refused.text)
        told = str(refused.json()["detail"])
        self.assertIn("「數量」的值「three」不是整數", told)
        self.assertNotIn("field_2", told)
        self.assertNotIn("integer", told)
