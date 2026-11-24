"""Synthetic accounts and data a page operation test needs, made on the machine that runs the stack (D219).

usage: python3 accounts.py <stack folder, e.g. ~/pt-base>

Through the proxy of that stack only (no database access):
- the administrator's first sign-in, with the password changed from the installation one;
- the data scopes line-a and line-b, and one active edit reason;
- pt_admin: the built-in admin role (every entry point, not limited by data scopes);
- pt_line_a: a role holding line-a only, granted every entry point that only reads plus uploading, running import jobs
  and editing records; not forms.design, so it cannot change a form's definition.
Both accounts have made their first password change, so a browser signs straight in.

Passwords are made here and written only to <stack>/private (0600): the administrator's to admin.json, the two accounts
to browser-accounts.json in the format {"<username>": {"password", "role", "all_scopes", "scopes"}}. Nothing secret is
printed. Python 3 standard library only.
"""
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

WRITES = ("forms.import", "import.job_run", "edit.record_edit")   # what pt_line_a may change besides reading


def main(stack):
    root = Path(stack).expanduser()
    private = root / "private"
    env = dict(line.split("=", 1) for line in (root / "pkg" / ".env").read_text(encoding="utf-8").splitlines() if "=" in line)
    base = "http://127.0.0.1:" + env.get("HTTP_PORT", "8080").strip("'")
    target = private / "browser-accounts.json"
    if target.exists():
        raise SystemExit("%s already exists; nothing done" % target)

    def call(method, path, token=None, body=None):
        headers = {"Content-Type": "application/json"} if body is not None else {}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = urllib.request.Request(base + path, method=method, headers=headers,
                                         data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.loads(response.read() or b"null")
        except urllib.error.HTTPError as error:
            text = error.read().decode("utf-8", "replace")
            try:
                return error.code, json.loads(text)
            except ValueError:
                return error.code, text

    def need(what, status, body, wanted=(200, 201)):
        if status not in wanted:
            raise SystemExit("%s: HTTP %s %s" % (what, status, str(body)[:300]))
        return body

    def sign_in(username, password):
        for _ in range(30):   # the sign-in throttle may hold an address for a while
            status, body = call("POST", "/api/auth/login", body={"username": username, "password": password})
            if status != 429:
                return need("sign-in of " + username, status, body)
            time.sleep(5)
        raise SystemExit("sign-in of %s stayed throttled" % username)

    def settle(username, initial):
        """Sign in with the first password and change it, as a person does once. Returns (token, new password)."""
        body = sign_in(username, initial)
        password = secrets.token_urlsafe(18)
        changed = need("password change of " + username, *call("POST", "/api/auth/change-password", body["access_token"],
                                                                 {"current_password": initial, "new_password": password}))
        return changed["access_token"], password

    def keep(path, data):
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(data, stream, indent=1, ensure_ascii=False)

    installation = json.loads((private / "install-input.json").read_text(encoding="utf-8"))["admin"]
    admin, admin_password = settle(installation["username"], installation["password"])
    keep(private / "admin.json", {installation["username"]: {"password": admin_password}})

    scopes = need("scope list", *call("GET", "/api/scopes", admin))
    for code, name in (("line-a", "A 線"), ("line-b", "B 線")):
        if not any(scope["code"] == code for scope in scopes):
            need("scope " + code, *call("POST", "/api/scopes", admin, {"code": code, "name": name}))
    reasons = need("edit reasons", *call("GET", "/api/edit/reasons", admin))
    if not any(reason.get("is_active") for reason in reasons):
        need("edit reason", *call("POST", "/api/edit/reasons", admin, {"code": "pt-correction", "label": "輸入錯誤"}))

    # The entry declaration document of the system: {"format", "version", "entryPoints": [{"key", "access", ...}], ...}.
    document = need("entry points", *call("GET", "/api/entry-points", admin))
    entries = document.get("entryPoints") if isinstance(document, dict) else None
    if not isinstance(entries, list):
        raise SystemExit("the entry points are not in the shape expected: %s" % str(document)[:200])
    grants = sorted(entry["key"] for entry in entries if entry.get("access") == "read" or entry.get("key") in WRITES)
    if not grants:
        raise SystemExit("no entry point to grant pt_line_a; the declaration has %d entry points" % len(entries))
    roles = {role["name"]: role for role in need("role list", *call("GET", "/api/roles", admin))}
    line_a = roles.get("pt_line_a") or need("role pt_line_a", *call("POST", "/api/roles", admin,
                                                                      {"name": "pt_line_a", "display_name": "頁面測試 A 線"}))
    need("grants of pt_line_a", *call("PUT", "/api/roles/%s/entry-points" % line_a["id"], admin, {"entries": {key: True for key in grants}}))
    need("scopes of pt_line_a", *call("PUT", "/api/roles/%s/scopes" % line_a["id"], admin, {"scopes": ["line-a"]}))

    made = {}
    for username, role in (("pt_admin", roles["admin"]), ("pt_line_a", line_a)):
        initial = secrets.token_urlsafe(18)
        need("user " + username, *call("POST", "/api/users", admin, {"username": username, "password": initial,
                                                                        "display_name": username, "role_id": role["id"]}), (201,))
        _, password = settle(username, initial)
        held = need("scopes of " + role["name"], *call("GET", "/api/roles/%s/scopes" % role["id"], admin))
        made[username] = {"password": password, "role": role["name"], "all_scopes": held["all_scopes"], "scopes": held["scopes"]}
    keep(target, made)

    for username, account in made.items():   # no password below
        token = sign_in(username, account["password"])["access_token"]
        allowed = need("entry points of " + username, *call("GET", "/api/entry-points/me", token))
        print("%s: role %s, all_scopes %s, scopes %s, signs in, %d entry points, forms.design %s"
              % (username, account["role"], account["all_scopes"], account["scopes"], len(allowed), "forms.design" in allowed))
        if ("forms.design" in allowed) != (username == "pt_admin") or not allowed:
            raise SystemExit("%s does not hold the entry points it should (see above)" % username)
    print("scopes line-a, line-b and an active edit reason are in place")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
