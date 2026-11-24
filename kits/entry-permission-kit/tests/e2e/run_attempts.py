"""Second part of the end-to-end check, run after run_e2e.py against a server restarted with the reproduction-case
settings (login 5 failures per 60 s by address, unknown accounts counted; password change 10 per 60 s answering 401;
account lockout off).

Two kinds of output, kept apart on purpose:
- PASS/FAIL lines assert what this Kit is meant to do. They decide the exit code.
- The table at the end sets each inventory row T1..T10 beside the status codes the source system gave in the frozen
  baseline (docs/thesis-source-inventory.md 3.5, docs/thesis-case/s4-baseline-source.json). A row that differs is
  listed as different; it is never adjusted. T6 differs by design: this Kit keeps the count in the database.

Usage: run_attempts.py main | after-restart. All data is synthetic; passwords are test values only.
"""
import asyncio
import json
import os
import re
import socket
import sys
import time

import asyncpg
import httpx

BASE = "http://127.0.0.1:8000"
STATE = "/tmp/attempts_state.json"
ADMIN_PW = "changed-secret-123"  # left by run_e2e.py
INITIAL, FINAL, WRONG = "initial-pass-123", "final-secret-123", "S4-definitely-wrong-password"
results, rows, notes = [], [], []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  :: " + str(detail)[:300]), flush=True)


def compare(row, what, source, observed):
    rows.append({"row": row, "what": what, "source": source, "observed": observed})


def login(c, user, pw):
    return c.post("/api/auth/login", json={"username": user, "password": pw})


def auth(token):
    return {"Authorization": "Bearer " + token}


def change(c, headers, current, new):
    return c.post("/api/auth/change-password", headers=headers, json={"current_password": current, "new_password": new})


async def sql(query):
    conn = await asyncpg.connect(os.environ["PG_DSN"])
    try:
        return await conn.fetch(query)
    finally:
        await conn.close()


def provision(c, adm, role_id, name):
    """A user past the forced first password change, as the harness provisions them. Returns (user, headers)."""
    user = c.post("/api/users", headers=adm, json={"username": name, "password": INITIAL, "display_name": name, "role_id": role_id})
    assert user.status_code == 201, (name, user.status_code, user.text)
    first = login(c, name, INITIAL).json()["access_token"]
    changed = change(c, auth(first), INITIAL, FINAL)
    assert changed.status_code == 200, (name, changed.status_code, changed.text)
    return user.json(), auth(changed.json()["access_token"])


def main_phase():
    c = httpx.Client(base_url=BASE, timeout=20)
    own = socket.gethostbyname(socket.gethostname())
    alt = httpx.Client(base_url="http://" + own + ":8000", timeout=20)
    r = login(c, "admin", ADMIN_PW)
    check("administrator logs in under the case settings", r.status_code == 200, r.text)
    adm = auth(r.json()["access_token"])
    roles = {x["name"]: x for x in c.get("/api/roles", headers=adm).json()}
    operator = roles["operator"]["id"]

    # T1, and the start of T2 (the wait is finished further down)
    provision(c, adm, operator, "s4_t1")
    fails = [login(c, "s4_t1", WRONG).status_code for _ in range(5)]
    sixth = login(c, "s4_t1", FINAL)
    t1_last_failure = time.monotonic()
    compare("T1", "five failed logins, then the correct password", {"failures": [401] * 5, "sixth": 429},
            {"failures": fails, "sixth": sixth.status_code})
    check("T1: after five failed logins the correct password is refused with 429", fails == [401] * 5 and sixth.status_code == 429,
          (fails, sixth.status_code, sixth.text))
    stored = asyncio.run(sql("select kind, attempt_key from ep_failed_attempts"))
    check("failures are stored under a hashed key: no user name in the table",
          len(stored) == 5 and all(x["kind"] == "login" and re.fullmatch(r"[0-9a-f]{64}", x["attempt_key"]) for x in stored)
          and len({x["attempt_key"] for x in stored}) == 1, [dict(x) for x in stored])
    check("the lockout is off: the account row carries no lock and no count",
          [tuple(x) for x in asyncio.run(sql("select failed_login_count, locked_until from ep_users where username = 's4_t1'"))] == [(0, None)])

    # T3
    ghost = [login(c, "s4_t3_ghost", WRONG).status_code for _ in range(6)]
    compare("T3", "an account that does not exist is counted too", {"failures": [401] * 5, "sixth": 429},
            {"failures": ghost[:5], "sixth": ghost[5]})
    check("T3: a name that does not exist is limited like any other", ghost == [401] * 5 + [429], ghost)

    # T4
    provision(c, adm, operator, "s4_t4")
    fails = [login(c, "s4_t4", WRONG).status_code for _ in range(5)]
    same, other = login(c, "s4_t4", FINAL).status_code, login(alt, "s4_t4", FINAL).status_code
    compare("T4", "another source address has its own count", {"failures": [401] * 5, "sameAddress": 429, "otherAddress": 200},
            {"failures": fails, "sameAddress": same, "otherAddress": other})
    check("T4: the same address is refused, another address (" + own + ") still gets in", (fails, same, other) == ([401] * 5, 429, 200),
          (fails, same, other))

    # T5
    provision(c, adm, operator, "s4_t5")
    seen = {}
    for part in ("first", "second"):
        seen[part + "Failures"] = [login(c, "s4_t5", WRONG).status_code for _ in range(4)]
        seen[part + "Success"] = login(c, "s4_t5", FINAL).status_code
    expected = {"firstFailures": [401] * 4, "firstSuccess": 200, "secondFailures": [401] * 4, "secondSuccess": 200}
    compare("T5", "a successful login clears the count", expected, seen)
    check("T5: four failures, a success, four more failures and a success", seen == expected, seen)

    # T7, T8
    _, t8 = provision(c, adm, operator, "s4_t8")
    fails = [change(c, t8, WRONG, "another-new-pass-%02d" % i).status_code for i in range(10)]
    eleventh = change(c, t8, FINAL, "another-new-pass-99").status_code
    compare("T7", "a wrong current password answers 401 and is counted", {"each": 401}, {"each": sorted(set(fails))[0] if len(set(fails)) == 1 else fails})
    compare("T8", "ten failed password changes, then the correct current password", {"failures": [401] * 10, "eleventh": 429},
            {"failures": fails, "eleventh": eleventh})
    check("T7/T8: ten wrong current passwords answer 401, the eleventh attempt is refused with 429 although correct",
          fails == [401] * 10 and eleventh == 429, (fails, eleventh))
    check("the refused change left the password as it was", login(c, "s4_t8", FINAL).status_code == 200)

    # T9, T10
    _, t9 = provision(c, adm, operator, "s4_t9")
    before = asyncio.run(sql("select count(*) as n from ep_failed_attempts where kind = 'password'"))[0]["n"]
    same_as_old, too_short = change(c, t9, FINAL, FINAL).status_code, change(c, t9, FINAL, "short").status_code
    after = asyncio.run(sql("select count(*) as n from ep_failed_attempts where kind = 'password'"))[0]["n"]
    still = change(c, t9, FINAL, "after-rejections-1").status_code
    compare("T9", "new password equal to the current one", {"status": 400}, {"status": same_as_old})
    compare("T10", "new password too short", {"status": 422}, {"status": too_short})
    check("T9/T10: both rejections answer 400 and 422 and neither is counted as a failure",
          (same_as_old, too_short, after) == (400, 422, before), (same_as_old, too_short, before, after))
    check("a normal change still works afterwards", still == 200, still)
    # The harness scenario T9-T10 ends with this step, so that scenario as a whole will be reported as different.
    compare("L5", "the normal password change that ends scenario T9-T10 (accepted difference: this Kit returns a new token)",
            {"stillAllowed": 204}, {"stillAllowed": still})

    # A manager's reset after the user has used up the password-change limit (review finding 3)
    stuck, t_reset = provision(c, adm, operator, "s4_reset")
    used = [change(c, t_reset, WRONG, "yet-another-pass-%02d" % i).status_code for i in range(11)]
    reset = c.post("/api/users/" + stuck["id"] + "/reset-password", headers=adm, json={"new_password": "reset-by-admin-1"})
    again = login(c, "s4_reset", "reset-by-admin-1")
    forced = change(c, auth(again.json().get("access_token", "")), "reset-by-admin-1", "chosen-after-reset-1")
    check("after a reset the user can sign in and make the forced password change at once",
          (used, reset.status_code, again.status_code, forced.status_code) == ([401] * 10 + [429], 200, 200, 200),
          (used, reset.status_code, again.status_code, forced.status_code, forced.text[:120]))

    roles_part(c, adm, roles)

    # T2: the failures of T1 are now at least 61 seconds old
    wait = 61 - (time.monotonic() - t1_last_failure)
    if wait > 0:
        print("INFO  waiting %.0f s for the T1 failures to leave the window" % wait, flush=True)
        time.sleep(wait)
    after61 = login(c, "s4_t1", FINAL).status_code
    compare("T2", "61 seconds later the correct password works again", {"after61Seconds": 200}, {"after61Seconds": after61})
    check("T2: failures stop counting once they are older than the window", after61 == 200, after61)
    left = asyncio.run(sql("select count(*) as n from ep_failed_attempts where kind = 'login' and failed_at <= now() - interval '60 seconds'"))[0]["n"]
    login(c, "s4_t2_sweep", WRONG)
    swept = asyncio.run(sql("select count(*) as n from ep_failed_attempts where kind = 'login' and failed_at <= now() - interval '60 seconds'"))[0]["n"]
    check("expired failures are deleted when the next failure is recorded", left > 0 and swept == 0, (left, swept))

    # T6, first half: must be the last thing before the restart
    ghost = [login(c, "s4_t6_ghost", WRONG).status_code for _ in range(6)]
    check("T6 before the restart: the count is used up", ghost == [401] * 5 + [429], ghost)
    with open(STATE, "w", encoding="utf-8") as handle:
        json.dump({"lockedAt": time.time(), "before": ghost, "rows": rows, "notes": notes, "results": results}, handle)
    print("\n" + str(sum(results)) + "/" + str(len(results)) + " passed (before the restart)", flush=True)
    return 0 if all(results) else 1


def roles_part(c, adm, roles):
    """The two roles of the reproduction case, built with the existing role API: no Kit code is specific to them."""
    keys = [entry["key"] for entry in c.get("/api/entry-points", headers=adm).json()["entryPoints"]]
    made = {}
    for name, label, grants in (("system_admin", "系統管理者", {key: True for key in keys}),
                                ("account_admin", "帳號管理者", {"entry_permission.user_manage": True})):
        r = c.post("/api/roles", headers=adm, json={"name": name, "display_name": label})
        g = c.put("/api/roles/" + r.json().get("id", "") + "/entry-points", headers=adm, json={"entries": grants})
        check("administrator creates the role " + name + " and its entry grants", r.status_code == 201 and g.status_code == 200,
              (r.status_code, r.text, g.status_code, g.text))
        made[name] = r.json()["id"]
    _, system = provision(c, adm, made["system_admin"], "s4_sysadm")
    _, account = provision(c, adm, made["account_admin"], "s4_acctadm")

    check("account administrator opens user management and nothing else",
          c.get("/api/entry-points/me", headers=account).json() == ["entry_permission.user_manage"])
    listed = c.get("/api/users", headers=account).status_code
    peer = c.post("/api/users", headers=account, json={"username": "s4_by_acct", "password": INITIAL, "display_name": "x",
                                                      "role_id": made["account_admin"]})
    reset = c.post("/api/users/" + peer.json().get("id", "") + "/reset-password", headers=account, json={"new_password": "reset-secret-123"})
    check("account administrator lists users, and creates and resets an account that opens no more than its own",
          (listed, peer.status_code, reset.status_code) == (200, 201, 200), (listed, peer.status_code, reset.status_code))
    # A rule of this Kit: a user manager never hands out an account that opens an entry point they cannot open themselves.
    # The operator role reads forms and this role does not, so the role cannot create the ordinary users of the system.
    wider = c.post("/api/users", headers=account, json={"username": "s4_op_by_acct", "password": INITIAL, "display_name": "x",
                                                       "role_id": roles["operator"]["id"]}).status_code
    check("account administrator cannot create an operator, whose role opens more than its own", wider == 403, wider)
    notes.append("M2 by 只有金鑰: the source lets it create Manager and User accounts; this Kit answers %d when account_admin "
                 "creates an operator, because the operator role opens entry points that account_admin does not" % wider)
    check("account administrator sees their own identity", c.get("/api/auth/me", headers=account).status_code == 200)
    check("account administrator is refused outside user management",
          (c.get("/api/forms", headers=account).status_code, c.post("/api/forms", headers=account, json={}).status_code) == (403, 403))

    check("system administrator opens every entry point", sorted(c.get("/api/entry-points/me", headers=system).json()) == sorted(keys))
    written = c.post("/api/forms", headers=system, json={"code": "S4SYS", "name": "created by the system administrator"})
    listed = [form["code"] for form in c.get("/api/forms", headers=system).json()] if written.status_code == 201 else []
    check("system administrator creates a form and reads it back", written.status_code == 201 and "S4SYS" in listed,
          (written.status_code, written.text[:200], listed))
    check("system administrator lists users", c.get("/api/users", headers=system).status_code == 200)

    # Rules of this Kit that the source does not have. They are checked so a change is noticed, and reported as differences.
    manager = next(u for u in c.get("/api/users", headers=adm).json() if u["username"] == "mgr")
    touch = {name: c.patch("/api/users/" + manager["id"], headers=headers, json={"display_name": "renamed"}).status_code
             for name, headers in (("system_admin", system), ("account_admin", account))}
    check("a custom role cannot change a manager account, whatever its grants", touch == {"system_admin": 403, "account_admin": 403}, touch)
    role_admin = c.get("/api/roles", headers=system).status_code
    check("role management stays with the built-in administrator", role_admin == 403, role_admin)
    notes.append("M3/M4 on a Manager account: the source allows 金鑰+帳號 and 只有金鑰 (and a Manager, unless it is the last one); "
                 "this Kit answers 403 to both custom roles (%s) and has no last-manager rule" % touch)
    notes.append("role management (/api/roles) is open only to the built-in administrator; system_admin gets %d" % role_admin)


def after_restart():
    with open(STATE, encoding="utf-8") as handle:
        state = json.load(handle)
    rows.extend(state["rows"])
    notes.extend(state["notes"])
    results.extend(state["results"])
    elapsed = time.time() - state["lockedAt"]
    c = httpx.Client(base_url=BASE, timeout=20)
    observed = login(c, "s4_t6_ghost", WRONG).status_code
    check("T6 was asked within 55 s of the last failure (%.0f s), so expiry cannot explain the answer" % elapsed, elapsed < 55, elapsed)
    check("T6: the count survives a restart, because it is kept in the database", observed == 429, observed)
    compare("T6", "one more failed login right after a restart", {"before": [401] * 5 + [429], "afterRestart": 401},
            {"before": state["before"], "afterRestart": observed})

    print("\nInventory rows beside the source baseline (status codes only):", flush=True)
    different = []
    for item in sorted(rows, key=lambda x: (not x["row"].startswith("T"), int(x["row"][1:]))):
        same = item["source"] == item["observed"]
        if not same:
            different.append(item["row"])
        print("%-4s %-9s %s\n       source   %s\n       observed %s" % (item["row"], "same" if same else "DIFFERENT", item["what"],
              json.dumps(item["source"]), json.dumps(item["observed"])), flush=True)
    t_rows = [item for item in rows if item["row"].startswith("T")]
    t_different = [row for row in different if row.startswith("T")]
    print("\nInventory rows T1..T10, by the fields each row states: %d/%d the same; different: %s"
          % (len(t_rows) - len(t_different), len(t_rows), ", ".join(t_different) or "none"), flush=True)
    print("Compared steps in all: %d/%d the same; different: %s. Scenario T9-T10 of the harness contains step L5, so the"
          " harness will report that scenario as different although rows T9 and T10 themselves match."
          % (len(rows) - len(different), len(rows), ", ".join(different) or "none"), flush=True)
    print("Other differences from the source seen in this run:", flush=True)
    for note in notes:
        print("  - " + note, flush=True)
    print("\n" + str(sum(results)) + "/" + str(len(results)) + " passed (both phases)", flush=True)
    return 0 if all(results) else 1


if len(sys.argv) != 2 or sys.argv[1] not in ("main", "after-restart"):
    sys.exit("usage: run_attempts.py main | after-restart")
sys.exit(main_phase() if sys.argv[1] == "main" else after_restart())
