"""The failed-attempt store of entry-permission-kit (D211), on a real PostgreSQL.

Why it matters: the Kit's own tests replace this store with a list in memory, so the SQL that decides when a failure
stops counting, and the lock that keeps simultaneous guesses from slipping in under the limit, are only proved here.
A boundary off by one grants an extra guess per window; a missing lock grants as many as an attacker sends at once.

Each test uses a kind of its own, because recording a failure deletes the expired failures of its whole kind.
"""
import asyncio
import datetime
import secrets

from sqlalchemy import text

from app.entry_permission import attempt_store
from app.entry_permission.attempts import Throttle, attempt_key

from support import DbCase

MINUTE = datetime.timedelta(seconds=60)
MICRO = datetime.timedelta(microseconds=1)
T0 = datetime.datetime(2026, 11, 17, 9, 0, tzinfo=datetime.timezone.utc)


class AttemptStoreTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.kind = "k" + secrets.token_hex(6)
        self.subject = attempt_key(self.kind, self.tenant_id, "mia")
        self.key = attempt_key(self.kind, self.tenant_id, "mia", "10.0.0.1")

    async def used_up(self, throttle, now, key=None):
        async with self.Session() as db:
            return await attempt_store.used_up(db, key or self.key, throttle, now)

    async def record(self, throttle, now, key=None, subject=None):
        async with self.Session() as db:
            await attempt_store.record_failure(db, self.kind, key or self.key, subject or self.subject, throttle, now)
            await db.commit()

    async def stored(self):
        return [row.failed_at for row in await self.sql(
            "select failed_at from ep_failed_attempts where kind = :kind order by failed_at", kind=self.kind)]

    async def test_a_failure_counts_until_it_is_exactly_as_old_as_the_window(self):
        one = Throttle(MINUTE, 1)
        await self.record(one, T0)
        self.assertTrue(await self.used_up(one, T0))
        self.assertTrue(await self.used_up(one, T0 + MINUTE - MICRO))
        self.assertFalse(await self.used_up(one, T0 + MINUTE))  # sixty seconds old: no longer counts
        self.assertFalse(await self.used_up(one, T0 + MINUTE + MICRO))

    async def test_the_limit_is_the_number_of_failures_allowed_not_one_more(self):
        three = Throttle(MINUTE, 3)
        for second in range(3):
            self.assertFalse(await self.used_up(three, T0 + datetime.timedelta(seconds=second)))
            await self.record(three, T0 + datetime.timedelta(seconds=second))
        self.assertTrue(await self.used_up(three, T0 + datetime.timedelta(seconds=3)))
        # They leave the window one at a time: when the first is sixty seconds old there is room for exactly one.
        self.assertFalse(await self.used_up(three, T0 + MINUTE))
        await self.record(three, T0 + MINUTE)
        self.assertTrue(await self.used_up(three, T0 + MINUTE))

    async def test_recording_deletes_the_expired_failures_of_its_kind_and_no_others(self):
        window = Throttle(MINUTE, 5)
        other_kind = "k" + secrets.token_hex(6)
        async with self.Session() as db:
            await attempt_store.record_failure(db, other_kind, attempt_key(other_kind, self.tenant_id, "mia"),
                                               attempt_key(other_kind, self.tenant_id, "mia"), window, T0)
            await db.commit()
        await self.record(window, T0)
        await self.record(window, T0 + MICRO)
        await self.record(window, T0 + MINUTE)  # the first is now exactly as old as the window, the second is not
        self.assertEqual(await self.stored(), [T0 + MICRO, T0 + MINUTE])
        kept = await self.sql("select count(*) as n from ep_failed_attempts where kind = :kind", kind=other_kind)
        self.assertEqual(kept[0].n, 1)

    async def test_attempts_made_at_the_same_moment_cannot_exceed_the_limit(self):
        three = Throttle(MINUTE, 3)

        async def attempt():
            async with self.Session() as db:
                if await attempt_store.used_up(db, self.key, three, T0):
                    return "refused"
                await asyncio.sleep(0.05)  # the time a password check takes, during which the others arrive
                await attempt_store.record_failure(db, self.kind, self.key, self.subject, three, T0)
                await db.commit()
                return "failed"

        outcomes = await asyncio.gather(*(attempt() for _ in range(12)))
        self.assertEqual((outcomes.count("failed"), outcomes.count("refused")), (3, 9))
        self.assertEqual(len(await self.stored()), 3)

    async def test_another_key_is_not_held_up_or_counted(self):
        one = Throttle(MINUTE, 1)
        elsewhere = attempt_key(self.kind, self.tenant_id, "mia", "10.0.0.2")
        await self.record(one, T0)
        self.assertTrue(await self.used_up(one, T0))
        self.assertFalse(await self.used_up(one, T0, key=elsewhere))

    async def test_clearing_a_key_gives_that_address_its_failures_back(self):
        one = Throttle(MINUTE, 1)
        elsewhere = attempt_key(self.kind, self.tenant_id, "mia", "10.0.0.2")
        await self.record(one, T0)
        await self.record(one, T0, key=elsewhere)
        async with self.Session() as db:
            await attempt_store.clear(db, self.key)
            await db.commit()
        self.assertFalse(await self.used_up(one, T0))
        self.assertTrue(await self.used_up(one, T0, key=elsewhere))

    async def test_clearing_an_account_gives_back_its_failures_from_every_address_and_no_one_elses(self):
        one = Throttle(MINUTE, 1)
        elsewhere = attempt_key(self.kind, self.tenant_id, "mia", "10.0.0.2")
        someone = attempt_key(self.kind, self.tenant_id, "noor")
        await self.record(one, T0)
        await self.record(one, T0, key=elsewhere)
        await self.record(one, T0, key=someone, subject=someone)
        async with self.Session() as db:
            await attempt_store.clear_subjects(db, [self.subject])
            await db.commit()
        self.assertFalse(await self.used_up(one, T0))
        self.assertFalse(await self.used_up(one, T0, key=elsewhere))
        self.assertTrue(await self.used_up(one, T0, key=someone))

    async def test_only_hashes_are_stored(self):
        await self.record(Throttle(MINUTE, 1), T0)
        rows = await self.sql("select attempt_key, subject_key from ep_failed_attempts where kind = :kind", kind=self.kind)
        for row in rows:
            self.assertRegex(row.attempt_key, r"^[0-9a-f]{64}$")
            self.assertRegex(row.subject_key, r"^[0-9a-f]{64}$")
            self.assertNotEqual(row.attempt_key, row.subject_key)  # the address makes the difference
        stored = await self.sql("select count(*) as n from ep_failed_attempts where attempt_key like '%mia%' or subject_key like '%10.0.0%'")
        self.assertEqual(stored[0].n, 0)
