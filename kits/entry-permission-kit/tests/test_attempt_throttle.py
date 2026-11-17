"""Why this matters: guessing a password must stop being free once a site asks for a limit, and a site that asks for
nothing must keep exactly the protection it had.

The handlers are the real ones. The failed-attempt store is replaced by a list in memory that follows the same rule
(a failure counts while it is younger than the window), and password hashing by a plain comparison so the tests do
not spend seconds in bcrypt. The SQL of the real store is exercised by tests/e2e on PostgreSQL, not here.
"""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import HTTPException

from app.api import routes_ep_auth, routes_ep_users
from app.entry_permission.attempts import AttemptSettings, Throttle
from app.schemas.ep_auth import ChangePassword, Login, NewPassword

TENANT = "00000000-0000-0000-0000-000000000001"
SECRET = "throttle-test-only-secret-32-characters-min"
RIGHT, WRONG = "right-password-1", "wrong-password-1"
START = datetime(2026, 11, 16, 9, 0, tzinfo=timezone.utc)
# The values of the reproduction case: 5 failed logins and 10 failed password changes per 60 seconds.
CASE = AttemptSettings(login=Throttle(timedelta(seconds=60), 5), login_by_address=True,
                       login_counts_unknown_accounts=True, password=Throttle(timedelta(seconds=60), 10),
                       wrong_current_password_status=401, account_lockout=False)


class Store:
    def __init__(self):
        self.rows = []

    async def used_up(self, db, key, throttle, now):
        return sum(1 for _, k, _, at in self.rows if k == key and at > now - throttle.window) >= throttle.max_failures

    async def record_failure(self, db, kind, key, subject, throttle, now):
        self.rows.append((kind, key, subject, now))

    async def clear(self, db, key):
        self.rows = [row for row in self.rows if row[1] != key]

    async def clear_subjects(self, db, subjects):
        self.rows = [row for row in self.rows if row[2] not in subjects]


class Clock:
    def __init__(self):
        self.time = START

    def now(self, tz):
        return self.time


class ThrottleTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.user = SimpleNamespace(id=uuid4(), username="mia", display_name="Mia", employee_no=None, role_id=uuid4(),
                                    password_hash="hash:" + RIGHT, is_active=True, must_change_password=False,
                                    failed_login_count=0, locked_until=None, last_login_at=None,
                                    role=SimpleNamespace(name="operator", is_builtin=True, is_readonly=False))
        self.store, self.clock, self.checked = Store(), Clock(), []
        self.commits = AsyncMock()

        def verify(password, hashed):
            self.checked.append(password)
            return hashed == "hash:" + password

        for target, value in (("attempt_store", self.store), ("datetime", self.clock), ("verify_password", verify),
                              ("hash_password", lambda password: "hash:" + password), ("dummy_hash", lambda: "hash:none")):
            patcher = patch.object(routes_ep_auth, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def request(self, settings, address="10.0.0.1"):
        state = SimpleNamespace(ep_attempts=settings, ep_tenant_id=TENANT, ep_secret=SECRET)
        return SimpleNamespace(app=SimpleNamespace(state=state), client=SimpleNamespace(host=address))

    def db(self, user):
        found = MagicMock()
        found.scalar_one_or_none.return_value = found.scalar_one.return_value = user
        return SimpleNamespace(execute=AsyncMock(return_value=found), commit=self.commits)

    async def login(self, settings, password, username="mia", address="10.0.0.1"):
        user = self.user if username == self.user.username else None
        try:
            await routes_ep_auth.login(Login(username=username, password=password), self.request(settings, address), self.db(user))
            return 200
        except HTTPException as error:
            return error.status_code

    async def change(self, settings, current, new="brand-new-password-1"):
        try:
            await routes_ep_auth.change_password(ChangePassword(current_password=current, new_password=new),
                                                 self.request(settings), self.user, self.db(self.user))
            return 200
        except HTTPException as error:
            return error.status_code

    async def test_with_nothing_set_only_the_account_lockout_applies(self):
        self.assertEqual([await self.login(AttemptSettings(), WRONG) for _ in range(5)], [401] * 5)
        self.assertEqual(self.user.failed_login_count, 5)
        self.assertIsNotNone(self.user.locked_until)
        self.assertEqual(await self.login(AttemptSettings(), RIGHT), 401)
        self.assertEqual(self.store.rows, [])
        self.assertEqual(await self.change(AttemptSettings(), WRONG), 400)
        self.assertEqual(self.store.rows, [])

    async def test_once_the_failures_are_used_up_the_right_password_is_refused_unread(self):
        self.assertEqual([await self.login(CASE, WRONG) for _ in range(5)], [401] * 5)
        self.checked.clear()
        self.assertEqual(await self.login(CASE, RIGHT), 429)
        # Refused before the password was compared: the answer cannot tell a guesser whether the guess was right.
        self.assertEqual(self.checked, [])
        self.assertEqual(len(self.store.rows), 5)

    async def test_failures_expire_one_by_one_not_all_at_once(self):
        for second in (0, 10, 20, 30, 40):
            self.clock.time = START + timedelta(seconds=second)
            await self.login(CASE, WRONG)
        self.clock.time = START + timedelta(seconds=59)
        self.assertEqual(await self.login(CASE, RIGHT), 429)
        # The first failure is now 60 seconds old and no longer counts; the other four still do.
        self.clock.time = START + timedelta(seconds=60)
        self.assertEqual(await self.login(CASE, WRONG), 401)
        self.assertEqual(await self.login(CASE, RIGHT), 429)

    async def test_guessing_names_that_do_not_exist_is_limited_only_when_the_site_asks(self):
        self.assertEqual([await self.login(CASE, WRONG, username="ghost") for _ in range(6)], [401] * 5 + [429])
        self.store.rows.clear()
        quiet = AttemptSettings(login=CASE.login, login_by_address=True, login_counts_unknown_accounts=False, account_lockout=False)
        self.assertEqual([await self.login(quiet, WRONG, username="ghost") for _ in range(6)], [401] * 6)
        self.assertEqual(self.store.rows, [])

    async def test_another_address_has_its_own_count_only_when_the_address_is_part_of_the_key(self):
        for _ in range(5):
            await self.login(CASE, WRONG)
        self.assertEqual(await self.login(CASE, RIGHT), 429)
        self.assertEqual(await self.login(CASE, RIGHT, address="10.0.0.2"), 200)
        self.store.rows.clear()
        shared = AttemptSettings(login=CASE.login, login_by_address=False, login_counts_unknown_accounts=True, account_lockout=False)
        for _ in range(5):
            await self.login(shared, WRONG)
        self.assertEqual(await self.login(shared, RIGHT, address="10.0.0.2"), 429)

    async def test_a_successful_login_gives_the_failures_back(self):
        for _ in range(2):
            self.assertEqual([await self.login(CASE, WRONG) for _ in range(4)], [401] * 4)
            self.assertEqual(await self.login(CASE, RIGHT), 200)
            self.assertEqual(self.store.rows, [])

    async def test_with_the_lockout_switched_off_failures_never_lock_the_account(self):
        loose = AttemptSettings(account_lockout=False)
        self.assertEqual([await self.login(loose, WRONG) for _ in range(8)], [401] * 8)
        self.assertEqual((self.user.failed_login_count, self.user.locked_until), (0, None))
        self.assertEqual(await self.login(loose, RIGHT), 200)

    async def test_a_lock_set_earlier_is_ignored_once_the_lockout_is_switched_off(self):
        self.user.locked_until = START + timedelta(minutes=10)
        self.assertEqual(await self.login(AttemptSettings(), RIGHT), 401)
        self.assertEqual(await self.login(AttemptSettings(account_lockout=False), RIGHT), 200)

    async def test_an_account_and_a_name_that_does_not_exist_reach_429_on_the_same_attempt(self):
        # The case of the review: throttle and lockout both on, a limit above the lockout's five. Before the fix the
        # locked account answered 401 for ever and the unknown name 429, which told an outsider which names exist.
        both = AttemptSettings(login=Throttle(timedelta(seconds=60), 6), login_by_address=True,
                               login_counts_unknown_accounts=True, account_lockout=True)
        account = [await self.login(both, WRONG) for _ in range(7)]
        nobody = [await self.login(both, WRONG, username="ghost") for _ in range(7)]
        self.assertEqual(account, nobody)
        self.assertEqual(account, [401] * 6 + [429])
        self.assertIsNotNone(self.user.locked_until)  # the lockout still did its own work

    async def test_a_disabled_account_still_uses_up_failures(self):
        self.user.is_active = False
        self.assertEqual([await self.login(CASE, RIGHT) for _ in range(6)], [401] * 5 + [429])

    async def test_wrong_current_passwords_are_limited_and_answered_as_the_site_chose(self):
        self.assertEqual([await self.change(CASE, WRONG) for _ in range(10)], [401] * 10)
        self.checked.clear()
        self.assertEqual(await self.change(CASE, RIGHT), 429)
        self.assertEqual(self.checked, [])
        self.assertEqual(self.user.password_hash, "hash:" + RIGHT)

    async def test_the_status_of_a_wrong_current_password_is_separate_from_the_throttle(self):
        counted_400 = AttemptSettings(password=Throttle(timedelta(seconds=60), 2))
        self.assertEqual([await self.change(counted_400, WRONG) for _ in range(3)], [400, 400, 429])
        self.store.rows.clear()
        uncounted_401 = AttemptSettings(wrong_current_password_status=401)
        self.assertEqual([await self.change(uncounted_401, WRONG) for _ in range(3)], [401] * 3)
        self.assertEqual(self.store.rows, [])

    async def test_a_new_password_equal_to_the_current_one_is_not_a_failed_guess(self):
        self.assertEqual([await self.change(CASE, RIGHT, new=RIGHT) for _ in range(12)], [400] * 12)
        self.assertEqual(self.store.rows, [])
        self.assertEqual(await self.change(CASE, RIGHT), 200)

    async def test_a_successful_change_gives_the_failures_back(self):
        self.assertEqual([await self.change(CASE, WRONG) for _ in range(9)], [401] * 9)
        self.assertEqual(await self.change(CASE, RIGHT, new="second-password-2"), 200)
        self.assertEqual(self.store.rows, [])
        self.assertEqual(self.user.password_hash, "hash:second-password-2")

    async def test_login_and_password_failures_are_counted_apart(self):
        # The hardest case: someone logs in under a name that is exactly this user's identifier, with the address
        # left out of the key. Those login failures must still not eat into the user's password-change attempts.
        shared = AttemptSettings(login=Throttle(timedelta(seconds=60), 5), login_by_address=False,
                                 login_counts_unknown_accounts=True, password=Throttle(timedelta(seconds=60), 5),
                                 wrong_current_password_status=401, account_lockout=False)
        self.assertEqual([await self.login(shared, WRONG, username=str(self.user.id)) for _ in range(5)], [401] * 5)
        self.assertEqual(await self.change(shared, WRONG), 401)
        self.assertEqual(sorted({kind for kind, _, _, _ in self.store.rows}), ["login", "password"])
        self.assertEqual(len({key for _, key, _, _ in self.store.rows}), 2)

    async def reset(self, new="reset-password-1"):
        administrator = SimpleNamespace(id=uuid4(), role=SimpleNamespace(name="admin", is_builtin=True))
        with patch.object(routes_ep_users, "attempt_store", self.store),              patch.object(routes_ep_users, "hash_password", lambda password: "hash:" + password):
            await routes_ep_users.reset_password(self.user.id, NewPassword(new_password=new), self.request(CASE),
                                                 administrator, self.db(self.user))
        return new

    async def test_a_reset_by_a_user_manager_gives_every_failure_back(self):
        # The user has used up both limits, the login one from two addresses.
        for address in ("10.0.0.1", "10.0.0.2"):
            self.assertEqual([await self.login(CASE, WRONG, address=address) for _ in range(6)], [401] * 5 + [429])
        self.assertEqual([await self.change(CASE, WRONG) for _ in range(11)], [401] * 10 + [429])
        new = await self.reset()
        self.assertEqual(self.store.rows, [])
        # The reset forces a password change at the next sign-in. Both steps must work at once, not a window later.
        self.assertEqual(await self.login(CASE, new, address="10.0.0.2"), 200)
        self.assertEqual(await self.change(CASE, new, new="chosen-by-the-user-1"), 200)

    async def test_a_reset_leaves_other_accounts_failures_alone(self):
        self.assertEqual([await self.login(CASE, WRONG, username="ghost") for _ in range(3)], [401] * 3)
        await self.login(CASE, WRONG)
        await self.reset()
        self.assertEqual(len(self.store.rows), 3)
        self.assertEqual([await self.login(CASE, WRONG, username="ghost") for _ in range(3)], [401, 401, 429])


if __name__ == "__main__":
    unittest.main()
