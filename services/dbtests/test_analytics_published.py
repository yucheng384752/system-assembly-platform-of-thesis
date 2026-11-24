"""The trend of analytics-kit over forms published into tables of their own (D222).

Why it matters: the trend is where a manager sees how much was brought in. It counted the older record table only,
so a form made on the screen always showed nothing; counted without the caller's scopes it would tell one unit how
much another brought in. Over HTTP, through the real entry middleware, on PostgreSQL.

Needs a system assembled with analytics-kit; skipped, and reported as skipped, without it.
"""
import importlib.util
import secrets
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone

from app.api import deps, routes_generic_forms
from app.form_data import entry
from app.models.core.edit_reason import EditReason
from app.models.core.tenant import Tenant

from test_scopes import HttpCase

# Skipped only when the Kit is not in the assembled system; when it is, a failure to import it fails this file.
if importlib.util.find_spec("app.api.routes_analytics") is None:
    routes_analytics = None
else:
    from app.api import routes_analytics

FIELDS = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
          {"name": "qty", "type": "integer", "sourceName": "數量"}]


def csv(*rows):
    return ("\n".join(["批號,數量", *rows]) + "\n").encode("utf-8")


@unittest.skipIf(routes_analytics is None, "the assembled system has no analytics-kit")
class AnalyticsPublishedTests(HttpCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app.include_router(routes_generic_forms.router, prefix="/api")
        self.app.include_router(routes_analytics.router)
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
        work = ("forms.read", "forms.import", "analytics.read")
        self.alice = await self.headers(await self.role(self.line_a, grants=work))
        self.bob = await self.headers(await self.role(self.line_b, grants=work))
        self.code = "N" + secrets.token_hex(3)
        created = await self.client.post("/api/forms", headers=self.admin, json={"code": self.code, "name": "分析"})
        self.assertEqual(created.status_code, 201, created.text)
        self.form_id = uuid.UUID(created.json()["id"])

    async def publish_form(self):
        saved = await self.client.put(f"/api/forms/{self.code}/schema", headers=self.admin, json={"fields": FIELDS, "reason_id": self.reason})
        self.assertEqual(saved.status_code, 200, saved.text)
        done = await self.client.post(f"/api/forms/{self.code}/publish", headers=self.admin)
        self.assertEqual(done.status_code, 200, done.text)

    async def upload(self, headers, content):
        done = await self.client.post(f"/api/forms/{self.code}/upload", headers=headers, files={"file": ("records.csv", content, "text/csv")})
        self.assertEqual(done.status_code, 200, done.text)

    async def trend(self, headers, **params):
        return await self.client.get("/api/analytics/trend", headers=headers, params={"code": self.code, **params})

    async def test_the_trend_of_a_published_form_counts_the_callers_records_by_the_day_they_were_written(self):
        await self.publish_form()
        await self.upload(self.alice, csv("A1,1", "A2,2"))
        await self.upload(self.bob, csv("B1,3"))
        today = datetime.now(timezone.utc).date()
        for headers, expected in ((self.alice, 2), (self.bob, 1), (self.admin, 3)):
            answered = await self.trend(headers)
            self.assertEqual(answered.status_code, 200, answered.text)
            # The uploads may fall on either side of midnight (UTC): one day or two, never another, and all are counted.
            buckets = answered.json()["buckets"]
            self.assertEqual(sum(b["count"] for b in buckets), expected, buckets)
            self.assertTrue({b["bucket_start"] for b in buckets} <= {today.isoformat(), (today - timedelta(days=1)).isoformat()}, buckets)
        # A range before anything was written has nothing, and a week holds what its days hold.
        past = await self.trend(self.alice, date_from="2026-01-01", date_to="2026-01-31")
        self.assertEqual((past.status_code, past.json()["buckets"]), (200, []))
        week = await self.trend(self.admin, granularity="week")
        self.assertEqual(sum(b["count"] for b in week.json()["buckets"]), 3)

    async def test_the_days_counted_are_exactly_those_in_the_range_both_ends_included(self):
        await self.publish_form()
        await self.upload(self.alice, csv("A0,0", "A1,1", "A2,2", "A3,3"))
        table = "form_" + self.form_id.hex[:12]
        async with self.engine.begin() as connection:
            from sqlalchemy import text
            # The moment before the first day, the first moment of it, the last moment of the last day, the moment after.
            for lot, moment in (("A0", "2026-02-28 23:59:59+00"), ("A1", "2026-03-01 00:00:00+00"),
                                ("A2", "2026-03-02 23:59:59+00"), ("A3", "2026-03-03 00:00:00+00")):
                changed = await connection.execute(text(f'update "{table}" set created_at = :at where f_field_1 = :lot'),
                                                   {"at": datetime.fromisoformat(moment), "lot": lot})
                self.assertEqual(changed.rowcount, 1, lot)
        async with self.Session() as db:
            access = entry.Access(self.tenant_id, frozenset({self.line_a}))
            counted = await entry.count_by_day(db, access, self.form_id, date_from=date(2026, 3, 1), date_to=date(2026, 3, 2))
            other = await entry.count_by_day(db, entry.Access(self.tenant_id, frozenset({self.line_b})), self.form_id,
                                             date_from=date(2026, 3, 1), date_to=date(2026, 3, 3))
        self.assertEqual(counted, [(date(2026, 3, 1), 1), (date(2026, 3, 2), 1)])
        self.assertEqual(other, [])

    async def test_a_sum_over_a_published_form_is_refused_rather_than_answered_as_empty(self):
        await self.publish_form()
        await self.upload(self.alice, csv("A1,1"))
        asked = await self.trend(self.alice, field="field_2")
        self.assertEqual(asked.status_code, 422, asked.text)
        self.assertIn("已發布", asked.json()["detail"])

    async def test_a_form_that_was_never_published_is_counted_from_the_older_records_as_before(self):
        answered = await self.trend(self.alice)
        self.assertEqual((answered.status_code, answered.json()["buckets"]), (200, []))
