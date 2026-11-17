"""Standard-library unittest only. Execution and results: 由 Claude 執行."""
import copy
import io
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "backend"))

from app.entry_permission import policy
from app.entry_permission.attempts import AttemptSettings, Throttle, attempt_key, load_attempt_settings, lock_id
from app.entry_permission.create_admin import read_input
from app.entry_permission.directory import Directory
from app.entry_permission.lockout import failed_attempt, is_locked
from app.entry_permission.passwords import validate_password
from app.entry_permission.security import load_secret


def document():
    return {"format": "composer-entry-points", "version": 1,
            "publicPaths": ["/healthz", "/api/auth/login"],
            "entryPoints": [{"key": "records.edit", "label": "Edit", "access": "write",
                             "defaultRoles": ["manager"], "kitId": "example-kit",
                             "routes": [{"capability": "records.edit", "method": "PATCH",
                                         "path": "/api/records/{id}"}]}]}


def actor(name="operator", readonly=False, active=True, builtin=True):
    return SimpleNamespace(is_active=active, role=SimpleNamespace(name=name, is_readonly=readonly, is_builtin=builtin))


class PolicyTests(unittest.TestCase):
    def decision(self, **changes):
        args = dict(active=True, readonly=False, role_name="operator", access="write",
                    default_roles=["operator"], override=None, role_grant=None)
        args.update(changes)
        return policy.allows(**args)

    def test_inactive_before_every_allow(self):
        self.assertFalse(self.decision(active=False, override=True, role_grant=True))

    def test_readonly_before_every_allow(self):
        for override in (None, False, True):
            for grant in (None, False, True):
                with self.subTest(override=override, grant=grant):
                    self.assertFalse(self.decision(readonly=True, override=override, role_grant=grant))
        self.assertTrue(self.decision(readonly=True, access="read"))

    def test_bidirectional_override_precedence(self):
        self.assertTrue(self.decision(override=True, role_grant=False, default_roles=[]))
        self.assertFalse(self.decision(override=False, role_grant=True))

    def test_role_grant_precedence_and_fallback(self):
        self.assertTrue(self.decision(role_grant=True, default_roles=[]))
        self.assertFalse(self.decision(role_grant=False))
        self.assertTrue(self.decision())
        self.assertFalse(self.decision(default_roles=[]))

    def test_admin_is_not_an_override_bypass(self):
        self.assertFalse(self.decision(role_name="admin", default_roles=["admin"], override=False))
        self.assertFalse(policy.builtin_admin("admin", False))
        self.assertTrue(policy.builtin_admin("admin", True))

    def test_override_assignment_cannot_elevate(self):
        for is_admin, readonly, expected in ((False, False, False), (False, True, False),
                                             (True, True, False), (True, False, True)):
            self.assertEqual(policy.may_set_overrides(actor_admin=is_admin, target_readonly=readonly), expected)

    def test_manager_cannot_manage_or_assign_privileged_roles(self):
        for role in ("admin", "manager"):
            self.assertFalse(policy.may_manage_role(actor_admin=False, target_role=role))
            self.assertTrue(policy.may_manage_role(actor_admin=True, target_role=role))
        self.assertTrue(policy.may_manage_role(actor_admin=False, target_role="custom"))

    def test_data_scopes_bound_what_a_user_manager_may_hand_out(self):
        rule = dict(actor_admin=False, target_role="clerk", target_reach=set(), actor_reach=set())
        self.assertTrue(policy.may_manage_role(**rule, target_scopes={"a"}, actor_scopes={"a", "b"}))
        self.assertTrue(policy.may_manage_role(**rule, target_scopes=set(), actor_scopes=set()))
        self.assertFalse(policy.may_manage_role(**rule, target_scopes={"a", "c"}, actor_scopes={"a", "b"}))
        self.assertFalse(policy.may_manage_role(**rule, target_all_scopes=True, actor_scopes={"a", "b"}))
        self.assertTrue(policy.may_manage_role(**rule, target_all_scopes=True, actor_all_scopes=True))
        self.assertTrue(policy.may_manage_role(**rule, target_scopes={"z"}, actor_all_scopes=True))
        # Scopes never make up for a role name or an entry point the manager may not hand out.
        self.assertFalse(policy.may_manage_role(**{**rule, "target_role": "manager"}, actor_all_scopes=True))
        self.assertFalse(policy.may_manage_role(**{**rule, "target_reach": {"x"}}, actor_all_scopes=True))
        self.assertTrue(policy.may_manage_role(actor_admin=True, target_role="admin", target_all_scopes=True))

    def test_a_role_name_does_not_make_a_role_harmless(self):
        # A custom role can be granted more than manager has. Handing it out, or resetting the password of someone
        # who holds it, would give a manager access the administrator never gave them.
        mine = {"forms.read", "users.manage"}
        self.assertTrue(policy.may_manage_role(actor_admin=False, target_role="custom", target_reach={"forms.read"}, actor_reach=mine))
        self.assertTrue(policy.may_manage_role(actor_admin=False, target_role="custom", target_reach=mine, actor_reach=mine))
        self.assertFalse(policy.may_manage_role(actor_admin=False, target_role="custom",
                                                target_reach={"forms.read", "audit.events_read"}, actor_reach=mine))
        self.assertTrue(policy.may_manage_role(actor_admin=True, target_role="custom", target_reach={"audit.events_read"}, actor_reach=set()))
        self.assertFalse(policy.may_manage_role(actor_admin=False, target_role="manager", target_reach=set(), actor_reach=mine))


class DirectoryTests(unittest.TestCase):
    def test_method_path_and_segment_matching(self):
        directory = Directory(document())
        self.assertEqual(set(directory.matching("PATCH", "/api/records/abc")), {"records.edit"})
        for method, path in (("GET", "/api/records/abc"), ("PATCH", "/api/records/abc/extra"),
                             ("PATCH", "/api/records/"), ("PATCH", "/api/records/abc/"),
                             ("PATCH", "/api/recordsX/abc")):
            self.assertEqual(directory.matching(method, path), {})

    def test_default_deny_only_builtin_active_admin_passes(self):
        directory = Directory(document())
        for who, expected in ((actor(), False), (actor("manager"), False),
                              (actor("admin"), True), (actor("admin", builtin=False), False),
                              (actor("admin", active=False), False)):
            self.assertEqual(directory.request_allowed("GET", "/api/unknown", who, {}, {}), expected)

    def test_visibility_and_request_share_policy(self):
        directory = Directory(document())
        entry = directory.entries["records.edit"]
        for who in (actor(), actor("manager"), actor("audit", readonly=True)):
            for overrides in ({}, {"records.edit": True}, {"records.edit": False}):
                self.assertEqual(directory.entry_allowed(entry, who, {}, overrides),
                                 directory.request_allowed("PATCH", "/api/records/7", who, {}, overrides))

    def test_duplicate_entry_key_rejected(self):
        data = document()
        data["entryPoints"].append(copy.deepcopy(data["entryPoints"][0]))
        with self.assertRaises(ValueError):
            Directory(data)

    def test_duplicate_json_member_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "entry_points.json"
            path.write_text('{"format":"composer-entry-points","format":"evil"}', encoding="utf-8")
            with self.assertRaises(ValueError):
                Directory.load(path)
            path.write_text(json.dumps(document()), encoding="utf-8")
            self.assertIn("records.edit", Directory.load(path).entries)

    def test_public_exceptions_exact_method_and_path(self):
        directory = Directory(document())
        self.assertTrue(directory.is_public("POST", "/api/auth/login"))
        self.assertFalse(directory.is_public("GET", "/api/auth/login"))
        self.assertFalse(directory.is_public("POST", "/api/auth/login/extra"))
        data = document()
        data["publicPaths"].append("/api/users")
        with self.assertRaises(ValueError):
            Directory(data)

    def test_mod_webhook_is_public_only_when_listed_and_for_post(self):
        # D128: external MOD callback carries no user token; it must be opted in by the directory, never implied.
        webhook = "/api/mod/subscriptions/webhook"
        self.assertFalse(Directory(document()).is_public("POST", webhook))
        data = document()
        data["publicPaths"].append(webhook)
        directory = Directory(data)
        self.assertTrue(directory.is_public("POST", webhook))
        self.assertFalse(directory.is_public("GET", webhook))
        self.assertFalse(directory.is_public("POST", webhook + "/x"))

    def test_invalid_directory_fails_closed(self):
        mutations = [lambda d: d.update(version=True), lambda d: d.update(unexpected=True),
                     lambda d: d["entryPoints"][0].update(access="anything"),
                     lambda d: d["entryPoints"][0].update(defaultRoles=["manager", "manager"]),
                     lambda d: d["entryPoints"][0]["routes"][0].update(method="OPTIONS"),
                     lambda d: d["entryPoints"][0]["routes"][0].update(path="/api/{broken")]
        for mutation in mutations:
            data = document()
            mutation(data)
            with self.assertRaises(ValueError):
                Directory(data)

    def test_overlapping_route_cannot_weaken_readonly(self):
        data = document()
        other = copy.deepcopy(data["entryPoints"][0])
        other.update(key="records.read", access="read", defaultRoles=["audit"])
        data["entryPoints"].append(other)
        directory = Directory(data)
        self.assertFalse(directory.request_allowed("PATCH", "/api/records/7", actor("audit", readonly=True), {}, {}))


class PasswordTests(unittest.TestCase):
    def test_character_minimum(self):
        with self.assertRaises(ValueError):
            validate_password("12345678")
        self.assertEqual(validate_password("123456789"), b"123456789")

    def test_byte_boundary(self):
        for text in ("a" * 72, "密" * 24):
            self.assertEqual(len(validate_password(text)), 72)
        for text in ("a" * 73, "密" * 24 + "a", "密" * 25, "\ud800" * 9):
            with self.assertRaises(ValueError):
                validate_password(text)

    def test_no_added_complexity_policy(self):
        self.assertEqual(validate_password("a" * 9), b"a" * 9)


class LockoutTests(unittest.TestCase):
    def test_fifth_failure_locks_and_exact_expiry_unlocks(self):
        now = datetime(2026, 10, 22, tzinfo=timezone.utc)
        count, until = 0, None
        for expected in range(1, 6):
            count, until = failed_attempt(count, until, now)
            self.assertEqual(count, expected)
            self.assertEqual(is_locked(until, now), expected == 5)
        self.assertEqual(until, now + timedelta(minutes=15))
        self.assertTrue(is_locked(until, until - timedelta(microseconds=1)))
        self.assertFalse(is_locked(until, until))
        self.assertEqual(failed_attempt(count, until, now + timedelta(minutes=1)), (5, until))
        self.assertEqual(failed_attempt(count, until, until), (1, None))


class AttemptSettingsTests(unittest.TestCase):
    """A site that sets nothing must keep the protection it had; a site that asks for a limit must get exactly that
    limit or a refusal to start, never a silently different one."""
    CASE = {"ENTRY_PERMISSION_LOGIN_THROTTLE": "on", "ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS": "60",
            "ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES": "5", "ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS": "on",
            "ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS": "on", "ENTRY_PERMISSION_PASSWORD_THROTTLE": "on",
            "ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS": "60",
            "ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES": "10",
            "ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS": "401", "ENTRY_PERMISSION_ACCOUNT_LOCKOUT": "off"}

    def test_nothing_set_keeps_the_behaviour_before_the_settings_existed(self):
        unchanged = AttemptSettings(login=None, login_by_address=False, login_counts_unknown_accounts=False,
                                    password=None, wrong_current_password_status=400, account_lockout=True)
        self.assertEqual(load_attempt_settings({}), unchanged)
        # The deployment passes every name, empty when the site gave no value.
        self.assertEqual(load_attempt_settings({name: "" for name in self.CASE}), unchanged)

    def test_every_setting_is_read_as_given(self):
        self.assertEqual(load_attempt_settings(self.CASE), AttemptSettings(
            login=Throttle(timedelta(seconds=60), 5), login_by_address=True, login_counts_unknown_accounts=True,
            password=Throttle(timedelta(seconds=60), 10), wrong_current_password_status=401, account_lockout=False))

    def test_a_throttle_switched_on_without_its_limits_stops_startup(self):
        for name in ("ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS", "ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES",
                     "ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS", "ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS",
                     "ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS",
                     "ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES"):
            with self.subTest(missing=name), self.assertRaisesRegex(ValueError, name + " "):
                load_attempt_settings({key: value for key, value in self.CASE.items() if key != name})

    def test_a_value_that_cannot_be_read_stops_startup_and_names_the_setting(self):
        for name, value in (("ENTRY_PERMISSION_LOGIN_THROTTLE", "yes"), ("ENTRY_PERMISSION_LOGIN_THROTTLE", "ON"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS", "0"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS", "86401"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES", "1001"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES", "-5"),
                            ("ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES", "5.0"),
                            ("ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES", " 5"),
                            ("ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS", "\u0665"),
                            ("ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS", "403"),
                            ("ENTRY_PERMISSION_ACCOUNT_LOCKOUT", "false")):
            with self.subTest(name=name, value=value), self.assertRaisesRegex(ValueError, name + " "):
                load_attempt_settings({**self.CASE, name: value})

    def test_a_value_given_for_a_throttle_that_is_off_is_still_checked(self):
        # Otherwise a mistake sits unseen until the day someone switches the throttle on, and startup fails then.
        for name, value in (("ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS", "0"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES", "1001"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS", "yes"),
                            ("ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS", "1"),
                            ("ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS", "x"),
                            ("ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES", "0")):
            for switches in ({}, {"ENTRY_PERMISSION_LOGIN_THROTTLE": "off", "ENTRY_PERMISSION_PASSWORD_THROTTLE": "off"}):
                with self.subTest(name=name, switches=bool(switches)), self.assertRaisesRegex(ValueError, name + " "):
                    load_attempt_settings({**switches, name: value})
        # Valid values for a throttle that is off are accepted and change nothing.
        off = {**self.CASE, "ENTRY_PERMISSION_LOGIN_THROTTLE": "off", "ENTRY_PERMISSION_PASSWORD_THROTTLE": "off",
               "ENTRY_PERMISSION_ACCOUNT_LOCKOUT": "on"}
        self.assertEqual(load_attempt_settings(off), AttemptSettings(wrong_current_password_status=401, account_lockout=True))

    def test_the_lockout_may_be_switched_off_only_where_the_login_throttle_takes_its_place(self):
        # With neither, guessing a password would be unlimited (user decision 2026-11-17).
        for throttle in ({"ENTRY_PERMISSION_LOGIN_THROTTLE": "off"}, {}):
            with self.subTest(throttle=throttle), self.assertRaisesRegex(ValueError, "ENTRY_PERMISSION_ACCOUNT_LOCKOUT "):
                load_attempt_settings({**throttle, "ENTRY_PERMISSION_ACCOUNT_LOCKOUT": "off"})
        self.assertFalse(load_attempt_settings(self.CASE).account_lockout)  # the reproduction case: lockout off, throttle on
        self.assertTrue(load_attempt_settings({"ENTRY_PERMISSION_LOGIN_THROTTLE": "off"}).account_lockout)

    def test_the_boundaries_of_the_limits_are_accepted(self):
        low = load_attempt_settings({**self.CASE, "ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS": "1",
                                     "ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES": "1"})
        self.assertEqual(low.login, Throttle(timedelta(seconds=1), 1))
        high = load_attempt_settings({**self.CASE, "ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS": "86400",
                                      "ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES": "1000"})
        self.assertEqual(high.login, Throttle(timedelta(days=1), 1000))

    def test_keys_separate_what_must_be_counted_separately(self):
        base = attempt_key("login", "tenant-a", "mia", "10.0.0.1")
        self.assertEqual(base, attempt_key("login", "tenant-a", "mia", "10.0.0.1"))
        for other in (attempt_key("password", "tenant-a", "mia", "10.0.0.1"), attempt_key("login", "tenant-b", "mia", "10.0.0.1"),
                      attempt_key("login", "tenant-a", "Mia", "10.0.0.1"), attempt_key("login", "tenant-a", "mia", "10.0.0.2"),
                      attempt_key("login", "tenant-a", "mia")):
            self.assertNotEqual(base, other)
        # A user name is free text: it must not be able to imitate another name plus an address.
        for separator in ('", "', "\x00", "|", ",", ":", "/", " ", "\n", "\t", ""):
            with self.subTest(separator=separator):
                self.assertNotEqual(attempt_key("login", "t", "mia" + separator + "10", "0.0.1"),
                                    attempt_key("login", "t", "mia", "10" + separator + "0.0.1"))
        self.assertRegex(base, r"^[0-9a-f]{64}$")
        self.assertTrue(-2 ** 63 <= lock_id(base) < 2 ** 63)
        self.assertEqual(lock_id("ff" * 32), -1)


class ConfigurationTests(unittest.TestCase):
    def test_secret_missing_short_exact_boundary(self):
        for env in ({}, {"ENTRY_PERMISSION_JWT_SECRET": ""}, {"ENTRY_PERMISSION_JWT_SECRET": "x" * 31}):
            with self.assertRaises(ValueError):
                load_secret(env)
        self.assertEqual(load_secret({"ENTRY_PERMISSION_JWT_SECRET": "x" * 32}), "x" * 32)

    def test_fixed_tenant_header_rule(self):
        tenant = "00000000-0000-0000-0000-000000000001"
        self.assertTrue(policy.tenant_header_allowed([], tenant))
        self.assertTrue(policy.tenant_header_allowed([tenant], tenant))
        for values in ([""], ["other"], [tenant + " "], [tenant, tenant], [tenant, "other"], [tenant + ",other"]):
            self.assertFalse(policy.tenant_header_allowed(values, tenant))

    def test_bootstrap_only_strict_json(self):
        data = {"username": "admin", "password": "ninechars", "display_name": "Administrator"}
        self.assertEqual(read_input(io.StringIO(json.dumps(data))), data)
        for raw in ('{"username":"one","username":"two"}', '[]', '"secret"',
                    json.dumps({**data, "extra": True}), json.dumps({**data, "password": "short"})):
            with self.assertRaises(ValueError):
                read_input(io.StringIO(raw))


if __name__ == "__main__":
    unittest.main()
