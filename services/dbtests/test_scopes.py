"""Data scopes (contract 3.4; D209 decisions 1 to 3), on a real PostgreSQL, through the real entry middleware.

Why it matters: the scope decides which unit's records a person sees. The rule is "your scopes, nothing else": two
accounts of different units each see their own; outside one's scopes a record answers 404 exactly like a missing one;
a scope that is switched off, a role without scopes, an unknown caller and a machine key without scopes see nothing.

The HTTP part runs the real entry-permission middleware with the assembled system's real entry directory and the
real routers, against this database. Tokens are issued directly; signing in is tested elsewhere.
"""
import json
import os
import secrets
import uuid
from types import SimpleNamespace

import httpx
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from app.api import routes_ep_roles, routes_ep_scopes, routes_ep_users, routes_form_records
from app.core import database
from app.entry_permission.attempts import AttemptSettings
from app.entry_permission.create_admin import seed_builtins
from app.entry_permission.directory import Directory
from app.entry_permission.middleware import entry_permission_middleware
from app.entry_permission.scopes import DEFAULT_SCOPE, access_for, role_access
from app.entry_permission.security import issue_token
from app.form_data import entry
from app.form_data.access import NoAccess, request_access
from app.models.core.tenant_api_key import TenantApiKey
from app.models.ep_role import EpRole
from app.models.ep_role_entry_point import EpRoleEntryPoint
from app.models.ep_scope import EpRoleScope, EpScope, TenantApiKeyScope
from app.models.ep_user import EpUser

from support import DbCase, F

SECRET = "dbtests-only-signing-secret-0123456789abcdef"


class ScopeCase(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.tag = secrets.token_hex(4)
        async with self.Session() as db:
            self.builtin = {name: role.id for name, role in (await seed_builtins(db)).items()}
            await db.commit()

    async def scope(self, code=None, active=True):
        code = code or "s-" + secrets.token_hex(4)
        async with self.Session() as db:
            db.add(EpScope(code=code, name=code, is_active=active))
            await db.commit()
        return code

    async def role(self, *scopes, all_scopes=False, grants=("forms.read",)):
        async with self.Session() as db:
            role = EpRole(id=uuid.uuid4(), name="r_" + secrets.token_hex(5), display_name="role", is_builtin=False,
                          is_readonly=False, all_scopes=all_scopes)
            db.add(role)
            await db.flush()
            db.add_all(EpRoleScope(role_id=role.id, scope_code=code) for code in scopes)
            db.add_all(EpRoleEntryPoint(role_id=role.id, entry_point=key, allowed=True) for key in grants)
            await db.commit()
            return role.id

    async def user(self, role_id):
        async with self.Session() as db:
            user = EpUser(id=uuid.uuid4(), username="u_" + secrets.token_hex(6), display_name="user",
                          password_hash="$2b$12$not-used-tokens-are-issued-directly", role_id=role_id,
                          must_change_password=False, is_active=True)
            db.add(user)
            await db.commit()
            return user

    async def resolve(self, state):
        async with self.Session() as db:
            request = SimpleNamespace(state=SimpleNamespace(**state), app=SimpleNamespace(state=SimpleNamespace(form_access=access_for)))
            return await request_access(request, db)

    async def as_user(self, role_id):
        async with self.Session() as db:
            user = await db.get(EpUser, (await self.user(role_id)).id)
            return await self.resolve({"auth_tenant_id": str(self.tenant_id), "ep_actor": user, "is_admin": False})


class ResolverTests(ScopeCase):
    async def test_a_role_gets_its_own_active_scopes(self):
        a, b, off = await self.scope(), await self.scope(), await self.scope(active=False)
        access = await self.as_user(await self.role(a, off))
        self.assertEqual((access.tenant_id, access.scopes, access.all_scopes), (self.tenant_id, frozenset({a}), False))
        self.assertNotIn(b, access.scopes)

    async def test_a_role_with_all_scopes_holds_every_active_scope_and_reads_without_limit(self):
        a, off = await self.scope(), await self.scope(active=False)
        access = await self.as_user(await self.role(all_scopes=True))
        self.assertTrue(access.all_scopes)
        self.assertIn(a, access.scopes)
        self.assertIn(DEFAULT_SCOPE, access.scopes)
        self.assertNotIn(off, access.scopes)

    async def test_a_role_without_scopes_resolves_to_none_and_sees_nothing(self):
        form_id = await self.form([F("lot")])
        a = await self.scope()
        await self.do(entry.insert_record, self.access(a), form_id, {"lot": "x"})
        access = await self.as_user(await self.role())
        self.assertEqual(access.scopes, frozenset())
        self.assertEqual(await self.do(entry.list_records, access, form_id), [])

    async def test_a_machine_key_works_within_its_scopes_and_a_key_without_any_is_refused(self):
        a = await self.scope()
        async with self.Session() as db:
            with_scope = TenantApiKey(id=uuid.uuid4(), tenant_id=self.tenant_id, key_hash=secrets.token_hex(32), label="with", is_active=True)
            without = TenantApiKey(id=uuid.uuid4(), tenant_id=self.tenant_id, key_hash=secrets.token_hex(32), label="without", is_active=True)
            db.add_all([with_scope, without])
            await db.flush()
            db.add(TenantApiKeyScope(api_key_id=with_scope.id, scope_code=a))
            await db.commit()
        machine = {"auth_tenant_id": str(self.tenant_id), "ep_actor": None, "is_admin": True}
        access = await self.resolve({**machine, "api_key_id": with_scope.id})
        self.assertEqual((access.scopes, access.all_scopes), (frozenset({a}), False))
        with self.assertRaises(NoAccess):
            await self.resolve({**machine, "api_key_id": without.id})
        with self.assertRaises(NoAccess):  # the generated system's machine gate names no key at all
            await self.resolve(machine)

    async def test_without_a_known_caller_there_is_no_access(self):
        for state in ({}, {"auth_tenant_id": str(self.tenant_id)}, {"auth_tenant_id": str(self.tenant_id), "is_admin": False}):
            with self.subTest(state=state), self.assertRaises(NoAccess):
                await self.resolve(state)
        async with self.Session() as db:
            with self.assertRaises(NoAccess):  # no Kit installed a resolver
                await request_access(SimpleNamespace(state=SimpleNamespace(), app=SimpleNamespace(state=SimpleNamespace())), db)


class SeedTests(ScopeCase):
    async def test_the_built_in_roles_and_the_default_scope_are_set_up_as_decided(self):
        rows = {row.name: (row.all_scopes, row.is_readonly) for row in await self.sql(
            "select name, all_scopes, is_readonly from ep_roles where is_builtin")}
        self.assertEqual(rows, {"admin": (True, False), "audit": (False, True), "manager": (False, False), "operator": (False, False)})
        held = {row.name for row in await self.sql(
            "select r.name from ep_role_scopes s join ep_roles r on r.id = s.role_id where s.scope_code = 'default' and r.is_builtin")}
        self.assertEqual(held, {"audit", "manager", "operator"})
        self.assertEqual([tuple(row) for row in await self.sql("select code, is_active from ep_scopes where code = 'default'")], [("default", True)])
        async with self.Session() as db:  # running it again changes nothing
            await seed_builtins(db)
            await db.commit()
        self.assertEqual(len(await self.sql("select 1 from ep_role_scopes where scope_code = 'default'")), 3)

    async def test_a_single_unit_site_needs_no_scope_anywhere(self):
        # The operator holds only the default scope, so a new record lands there without naming it.
        form_id = await self.form([F("lot")])
        async with self.Session() as db:
            operator = await db.get(EpRole, self.builtin["operator"])
            access = await role_access(db, self.tenant_id, operator)
        row = await self.do(entry.insert_record, access, form_id, {"lot": "only"})
        self.assertEqual(row["scope_code"], DEFAULT_SCOPE)

    async def test_the_database_keeps_the_administrator_unlimited_and_scope_codes_plain(self):
        with self.assertRaises(IntegrityError):
            async with self.engine.begin() as connection:
                await connection.execute(text("update ep_roles set all_scopes = false where name = 'admin'"))
        for code in ("Line A", "", "-a", "a" * 51, "線一"):
            with self.subTest(code=code), self.assertRaises(DBAPIError):
                async with self.engine.begin() as connection:
                    await connection.execute(text("insert into ep_scopes (code, name) values (:code, 'x')"), {"code": code})


class HttpCase(ScopeCase):
    """The real entry middleware and routers on this database, with a form holding records of two scopes."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        # The real middleware and the routers read the database through these module globals.
        self.saved = (database.engine, database.async_session_factory)
        database.engine, database.async_session_factory = self.engine, self.Session
        self.addCleanup(lambda: setattr(database, "engine", self.saved[0]) or setattr(database, "async_session_factory", self.saved[1]))
        app = FastAPI()
        app.state.ep_secret = SECRET
        app.state.ep_attempts = AttemptSettings()
        app.state.ep_tenant_id = str(self.tenant_id)
        app.state.ep_directory = Directory.load(os.environ["ENTRY_POINTS_FILE"])
        app.state.ep_machine_auth = None
        app.state.ep_machine_header = "X-Admin-API-Key"
        app.state.form_access = access_for
        app.middleware("http")(entry_permission_middleware)
        for module in (routes_form_records, routes_ep_scopes, routes_ep_roles, routes_ep_users):
            app.include_router(module.router)
        self.app = app
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.line_a, self.line_b = await self.scope(), await self.scope()
        self.form_id = await self.form([F("lot"), F("qty", "integer")], unique=["lot"])
        self.a1 = await self.do(entry.insert_record, self.access(self.line_a), self.form_id, {"lot": "A1", "qty": 1})
        self.a2 = await self.do(entry.insert_record, self.access(self.line_a), self.form_id, {"lot": "A2", "qty": 2})
        self.b1 = await self.do(entry.insert_record, self.access(self.line_b), self.form_id, {"lot": "B1", "qty": 3})

    async def headers(self, role_id):
        user = await self.user(role_id)
        return {"Authorization": "Bearer " + issue_token(user.id, SECRET, user.password_hash)}

    async def lots(self, headers, **params):
        response = await self.client.get(f"/api/form-records/{self.form_id}", headers=headers, params=params)
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        return body["total"], [row["values"]["lot"] for row in body["records"]]



class TwoAccountsOverHttpTests(HttpCase):
    """The checkpoint's acceptance: two accounts of two units, each sees its own, and nothing else answers but 404."""

    async def test_two_accounts_of_two_units_each_see_their_own(self):
        alice, bob = await self.headers(await self.role(self.line_a)), await self.headers(await self.role(self.line_b))
        self.assertEqual(await self.lots(alice, sort="lot"), (2, ["A1", "A2"]))
        self.assertEqual(await self.lots(bob, sort="lot"), (1, ["B1"]))
        self.assertEqual(await self.lots(alice, sort="-lot", limit=1), (2, ["A2"]))
        own = await self.client.get(f"/api/form-records/{self.form_id}/{self.a1['id']}", headers=alice)
        self.assertEqual((own.status_code, own.json()["values"], own.json()["scope_code"]), (200, {"lot": "A1", "qty": 1}, self.line_a))

    async def test_a_record_of_another_unit_answers_exactly_like_a_missing_one(self):
        bob = await self.headers(await self.role(self.line_b))
        theirs = await self.client.get(f"/api/form-records/{self.form_id}/{self.a1['id']}", headers=bob)
        missing = await self.client.get(f"/api/form-records/{self.form_id}/{uuid.uuid4()}", headers=bob)
        self.assertEqual((theirs.status_code, missing.status_code), (404, 404))
        self.assertEqual(theirs.json(), missing.json())
        self.assertNotIn("A1", theirs.text)

    async def test_the_administrator_sees_every_unit_and_a_role_without_scope_sees_none(self):
        admin = await self.headers(self.builtin["admin"])
        self.assertEqual(await self.lots(admin, sort="lot"), (3, ["A1", "A2", "B1"]))
        # A role may read forms yet hold no scope: it sees an empty list, not an error and not everything.
        self.assertEqual(await self.lots(await self.headers(await self.role())), (0, []))

    async def test_the_built_in_audit_role_reads_the_default_scope_and_no_other_unit(self):
        # Contract section 10: audit holds the default scope like manager and operator, and is not unlimited, so
        # on a site with several units it sees another unit's records only once the administrator assigns them.
        audit = await self.headers(self.builtin["audit"])
        self.assertEqual(await self.lots(audit), (0, []))
        await self.do(entry.insert_record, self.access(DEFAULT_SCOPE), self.form_id, {"lot": "D1", "qty": 4})
        self.assertEqual(await self.lots(audit), (1, ["D1"]))
        hidden = await self.client.get(f"/api/form-records/{self.form_id}/{self.a1['id']}", headers=audit)
        self.assertEqual(hidden.status_code, 404)

    async def test_switching_a_scope_off_takes_its_records_away_at_once(self):
        alice = await self.headers(await self.role(self.line_a))
        admin = await self.headers(self.builtin["admin"])
        off = await self.client.patch(f"/api/scopes/{self.line_a}", headers=admin, json={"is_active": False})
        self.assertEqual(off.status_code, 200, off.text)
        self.assertEqual(await self.lots(alice), (0, []))
        self.assertEqual((await self.client.get(f"/api/form-records/{self.form_id}/{self.a1['id']}", headers=alice)).status_code, 404)
        await self.client.patch(f"/api/scopes/{self.line_a}", headers=admin, json={"is_active": True})
        self.assertEqual((await self.lots(alice))[0], 2)

    async def test_the_administrator_creates_scopes_and_assigns_them_through_the_api(self):
        admin = await self.headers(self.builtin["admin"])
        code = "line-" + self.tag
        created = await self.client.post("/api/scopes", headers=admin, json={"code": code, "name": "第三線"})
        self.assertEqual((created.status_code, created.json()), (201, {"code": code, "name": "第三線", "is_active": True}))
        self.assertEqual((await self.client.post("/api/scopes", headers=admin, json={"code": code, "name": "x"})).status_code, 409)
        for bad in ({"code": "Line A", "name": "x"}, {"code": "", "name": "x"}, {"code": "ok-" + self.tag, "name": ""}, {"code": "z", "name": "x", "extra": 1}):
            with self.subTest(bad=bad):
                self.assertEqual((await self.client.post("/api/scopes", headers=admin, json=bad)).status_code, 422)
        role_id = await self.role()
        put = await self.client.put(f"/api/roles/{role_id}/scopes", headers=admin, json={"scopes": [self.line_b, code]})
        self.assertEqual((put.status_code, put.json()["scopes"], put.json()["all_scopes"]), (200, sorted([self.line_b, code]), False))
        self.assertEqual(await self.lots(await self.headers(role_id)), (1, ["B1"]))
        for bad in ({"scopes": ["nowhere-" + self.tag]}, {"scopes": [code, code]}, {"scopes": "x"}):
            with self.subTest(bad=bad):
                self.assertEqual((await self.client.put(f"/api/roles/{role_id}/scopes", headers=admin, json=bad)).status_code, 422)
        self.assertEqual((await self.client.put(f"/api/roles/{uuid.uuid4()}/scopes", headers=admin, json={"scopes": []})).status_code, 404)
        cleared = await self.client.put(f"/api/roles/{role_id}/scopes", headers=admin, json={"scopes": []})
        self.assertEqual(cleared.json()["scopes"], [])
        self.assertEqual(await self.lots(await self.headers(role_id)), (0, []))
        listed = await self.client.get("/api/scopes", headers=admin)
        self.assertIn(code, [row["code"] for row in listed.json()])

    async def test_only_the_administrator_manages_scopes_and_the_unlimited_flag(self):
        manager = await self.headers(self.builtin["manager"])
        for method, path, body in (("GET", "/api/scopes", None), ("POST", "/api/scopes", {"code": "m-" + self.tag, "name": "x"}),
                                   ("PATCH", f"/api/scopes/{self.line_a}", {"is_active": False}),
                                   ("PUT", f"/api/roles/{self.builtin['manager']}/scopes", {"scopes": [self.line_a, self.line_b]})):
            with self.subTest(path=path):
                self.assertEqual((await self.client.request(method, path, headers=manager, json=body)).status_code, 403)
        admin = await self.headers(self.builtin["admin"])
        refused = await self.client.patch(f"/api/roles/{self.builtin['admin']}", headers=admin, json={"all_scopes": False})
        self.assertEqual(refused.status_code, 403)
        unlimited = await self.role()
        made = await self.client.patch(f"/api/roles/{unlimited}", headers=admin, json={"all_scopes": True})
        self.assertEqual((made.status_code, made.json()["all_scopes"]), (200, True))
        self.assertEqual((await self.lots(await self.headers(unlimited)))[0], 3)

    async def test_the_entry_layer_still_decides_the_kind_of_operation(self):
        # Holding the scope is not enough: a role not granted forms.read is stopped before any record is looked at.
        no_grant = await self.headers(await self.role(self.line_a, grants=()))
        self.assertEqual((await self.client.get(f"/api/form-records/{self.form_id}", headers=no_grant)).status_code, 403)
        self.assertEqual((await self.client.get(f"/api/form-records/{self.form_id}")).status_code, 401)

    async def test_bad_paging_or_sorting_is_a_clear_refusal(self):
        alice = await self.headers(await self.role(self.line_a))
        for params in ({"limit": 0}, {"limit": 501}, {"offset": -1}, {"sort": "extras"}, {"sort": "scope_code"}):
            with self.subTest(params=params):
                response = await self.client.get(f"/api/form-records/{self.form_id}", headers=alice, params=params)
                self.assertEqual(response.status_code, 422, response.text)
        unknown = await self.client.get(f"/api/form-records/{uuid.uuid4()}", headers=alice)
        self.assertEqual(unknown.status_code, 404)


class ItemsOverHttpTests(HttpCase):
    """The items of a record are read under the rules of the record itself: whoever cannot read it learns nothing."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.with_items = await self.form([F("lot")], items=[F("width", "decimal"), F("note")], unique=["lot"])

        def item(width, note, **extras):
            return {"values": {"width": width, "note": note}, "extras": extras}
        self.a = await self.do(entry.insert_record, self.access(self.line_a), self.with_items, {"lot": "A1"},
                               items=[item("10.5", "first"), item("9", None, 備註="rework"), item("11", "third")])
        self.b = await self.do(entry.insert_record, self.access(self.line_b), self.with_items, {"lot": "B1"}, items=[item("1", "theirs")])
        self.bare = await self.do(entry.insert_record, self.access(self.line_a), self.with_items, {"lot": "A2"})
        self.alice, self.bob = await self.headers(await self.role(self.line_a)), await self.headers(await self.role(self.line_b))

    async def items(self, headers, record_id, form_id=None):
        return await self.client.get(f"/api/form-records/{form_id or self.with_items}/{record_id}/items", headers=headers)

    async def test_the_items_of_a_record_come_in_the_order_of_the_file_with_typed_values_and_extras(self):
        # The place in the file is the stored number, not the order of writing: move the last item to the front.
        table = "form_" + uuid.UUID(str(self.with_items)).hex[:12] + "_items"
        async with self.engine.begin() as connection:
            await connection.execute(text(f'update "{table}" set row_no = 0 where record_id = :r and row_no = 3'), {"r": self.a["id"]})
        response = await self.items(self.alice, self.a["id"])
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(list(body), ["items"])
        self.assertEqual([(i["row_no"], i["values"], i["extras"]) for i in body["items"]], [
            (0, {"width": "11", "note": "third"}, {}), (1, {"width": "10.5", "note": "first"}, {}),
            (2, {"width": "9", "note": None}, {"備註": "rework"})])
        self.assertEqual([set(i) for i in body["items"]], [{"id", "row_no", "values", "extras"}] * 3)
        self.assertEqual(len({uuid.UUID(i["id"]) for i in body["items"]}), 3)

    async def test_a_record_without_items_answers_an_empty_list(self):
        response = await self.items(self.alice, self.bare["id"])
        self.assertEqual((response.status_code, response.json()), (200, {"items": []}))

    async def test_the_items_of_another_units_record_answer_exactly_like_a_missing_record(self):
        theirs = await self.items(self.bob, self.a["id"])
        missing = await self.items(self.bob, uuid.uuid4())
        plain = await self.client.get(f"/api/form-records/{self.with_items}/{uuid.uuid4()}", headers=self.bob)
        self.assertEqual((theirs.status_code, missing.status_code), (404, 404))
        self.assertEqual(theirs.json(), missing.json())
        self.assertEqual(theirs.json(), plain.json())   # and like the record route itself
        self.assertNotIn("first", theirs.text)
        own = await self.items(self.bob, self.b["id"])
        self.assertEqual([i["values"]["note"] for i in own.json()["items"]], ["theirs"])
        # A role that reads forms but holds no scope sees no record, so no items; the administrator sees every unit's.
        self.assertEqual((await self.items(await self.headers(await self.role()), self.a["id"])).status_code, 404)
        admin = await self.headers(self.builtin["admin"])
        self.assertEqual([len((await self.items(admin, row["id"])).json()["items"]) for row in (self.a, self.b)], [3, 1])

    async def test_a_form_without_items_says_so_whatever_the_record(self):
        # The common data entry refuses before it looks for the record, so the answer cannot tell whose record it is.
        own, theirs, missing = [await self.items(self.bob, record_id, self.form_id) for record_id in (self.b1["id"], self.a1["id"], uuid.uuid4())]
        self.assertEqual((own.status_code, theirs.status_code, missing.status_code), (422, 422, 422))
        self.assertEqual((own.json(), own.json()), (theirs.json(), missing.json()))
        self.assertIn("沒有明細", own.json()["detail"])

    async def test_items_are_behind_the_same_entry_point_and_need_a_caller_whose_scopes_are_known(self):
        path = f"/api/form-records/{self.with_items}/{self.a['id']}/items"
        self.assertEqual((await self.client.get(path)).status_code, 401)
        no_grant = await self.headers(await self.role(self.line_a, grants=()))
        self.assertEqual((await self.client.get(path, headers=no_grant)).status_code, 403)
        self.assertEqual((await self.items(self.alice, self.a["id"], uuid.uuid4())).status_code, 404)   # no such form
        self.assertEqual((await self.items(self.alice, "not-an-id")).status_code, 422)
        # Without the Kit that knows the caller's scopes nothing is readable, a record of one's own included.
        self.app.state.form_access = None
        refused = await self.client.get(path, headers=self.alice)
        self.assertEqual(refused.status_code, 403)
        self.assertNotIn("first", refused.text)


class UserManagerScopeTests(HttpCase):
    """A user manager who is not the built-in administrator hands out and takes over only accounts whose data scopes
    are within the manager's own (review of checkpoint two). Otherwise the manager could create an account of another
    unit, or an unlimited one, set its password, sign in with it and read what the manager may not read.

    The roles here open the same entry points, so the only thing that can refuse is the scope rule.
    """

    async def asyncSetUp(self):
        await super().asyncSetUp()
        grants = ("entry_permission.user_manage", "forms.read")
        self.manager_role = await self.role(self.line_a, grants=grants)
        self.manager = await self.headers(self.manager_role)
        self.same = await self.role(self.line_a)             # the manager's own scope
        self.none = await self.role()                         # no scope at all
        self.other = await self.role(self.line_b)             # another unit
        self.wider = await self.role(self.line_a, self.line_b)
        self.unlimited = await self.role(all_scopes=True)

    async def create(self, role_id):
        return await self.client.post("/api/users", headers=self.manager, json={
            "username": "n_" + secrets.token_hex(5), "password": "initial-pass-123", "display_name": "new", "role_id": str(role_id)})

    async def test_the_manager_can_still_hand_out_accounts_within_its_own_scopes(self):
        for role_id in (self.same, self.none):
            with self.subTest(role=str(role_id)):
                response = await self.create(role_id)
                self.assertEqual(response.status_code, 201, response.text)

    async def test_an_account_of_another_unit_or_an_unlimited_one_cannot_be_created(self):
        for name, role_id in (("another unit", self.other), ("a wider role", self.wider), ("an unlimited role", self.unlimited)):
            with self.subTest(name):
                before = await self.sql("select count(*) as n from ep_users where role_id = :id", id=role_id)
                response = await self.create(role_id)
                self.assertEqual(response.status_code, 403, response.text)
                self.assertEqual(await self.sql("select count(*) as n from ep_users where role_id = :id", id=role_id), before)

    async def test_an_account_cannot_be_moved_into_a_role_beyond_the_managers_scopes(self):
        mine = await self.user(self.same)
        for role_id in (self.other, self.unlimited):
            with self.subTest(role=str(role_id)):
                response = await self.client.patch(f"/api/users/{mine.id}", headers=self.manager, json={"role_id": str(role_id)})
                self.assertEqual(response.status_code, 403, response.text)
        still = await self.sql("select role_id from ep_users where id = :id", id=mine.id)
        self.assertEqual(still[0].role_id, self.same)

    async def test_an_account_beyond_the_managers_scopes_cannot_be_taken_over(self):
        for role_id in (self.other, self.unlimited):
            theirs = await self.user(role_id)
            with self.subTest(role=str(role_id)):
                reset = await self.client.post(f"/api/users/{theirs.id}/reset-password", headers=self.manager,
                                               json={"new_password": "taken-over-123"})
                renamed = await self.client.patch(f"/api/users/{theirs.id}", headers=self.manager, json={"display_name": "mine now"})
                self.assertEqual((reset.status_code, renamed.status_code), (403, 403), (reset.text, renamed.text))
                kept = await self.sql("select password_hash, display_name from ep_users where id = :id", id=theirs.id)
                self.assertEqual((kept[0].password_hash, kept[0].display_name), (theirs.password_hash, theirs.display_name))

    async def test_a_scope_that_is_switched_off_still_counts_against_the_manager(self):
        # Otherwise switching the scope back on would hand the manager an account of another unit.
        dormant = await self.scope(active=False)
        response = await self.create(await self.role(self.line_a, dormant))
        self.assertEqual(response.status_code, 403, response.text)

    async def test_the_built_in_administrator_is_not_limited_by_this(self):
        admin = await self.headers(self.builtin["admin"])
        response = await self.client.post("/api/users", headers=admin, json={
            "username": "n_" + secrets.token_hex(5), "password": "initial-pass-123", "display_name": "new", "role_id": str(self.unlimited)})
        self.assertEqual(response.status_code, 201, response.text)

