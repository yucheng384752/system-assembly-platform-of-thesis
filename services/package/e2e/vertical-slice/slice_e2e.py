"""Checkpoint four of the vertical slice (docs/form-table-data-contract.md section 5, D209): the packaged system on a
machine of its own, with nginx, the backend, PostgreSQL and the built frontend, used through the proxy over HTTP by
two accounts of two data scopes, then stopped and started again.

Why it matters: everything before this ran inside a test process. Here the claim is the one a site depends on: a
form's own table and its records are still there after the stack was taken down and brought up, each unit still sees
its own and nothing else, and work goes on (new records, a new version of a form).

Runs on the machine that hosts the stack, next to up.sh, with Python 3 and Docker and without root. Standard library
only. Everything is synthetic; passwords are made here, kept in <root>/private/accounts.json (mode 0600) and never
printed. Each run makes a form and lot numbers of its own, so it can be repeated against the same stack.

Usage: python3 slice_e2e.py [--lan http://<LAN address of this machine>:<port>]
--lan gives the second client address that the client-address check (section 8) needs; without it that section is
reported as not run and the script fails.
Sections are numbered as in the task list of the checkpoint; each line is PASS or FAIL, and the last lines count them.
"""
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(os.environ.get("SLICE4_ROOT", str(Path.home() / "slice4")))
PKG, PRIVATE, HERE = ROOT / "pkg", ROOT / "private", Path(__file__).resolve().parent
ENV = dict(line.split("=", 1) for line in (PKG / ".env").read_text(encoding="utf-8").splitlines() if "=" in line)
ENV = {name: value.strip("'") for name, value in ENV.items()}   # public values only; the secrets are not in this file
BASE = "http://127.0.0.1:" + ENV.get("HTTP_PORT", "8080")
COMPOSE = ["docker", "compose", "-p", "slice4", "--project-directory", str(PKG / "deployment"), "--env-file", str(PKG / ".env"),
           "-f", str(PKG / "deployment/docker-compose.yml")]
TAG = secrets.token_hex(2).upper()           # this run's form code and lot numbers
LOT = "L" + TAG                              # replaces L2611 of the files in data/
SETTINGS = json.loads((HERE / "attempt-settings.json").read_text(encoding="utf-8"))   # the ten sign-in settings, no secret
WINDOW = int(SETTINGS["ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS"])
WORK = ("forms.read","forms.import", "import.job_run", "import.job_read", "form_links.read", "edit.record_edit", "edit.reasons_read")
results = {}
section = "0"


def check(name, ok, detail=""):
    results.setdefault(section, []).append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + "[" + section + "] " + name + ("" if ok else "  :: " + str(detail)[:400]), flush=True)
    return bool(ok)


def call(method, path, token=None, body=None, files=None, fields=None, base=BASE):
    """One request through the proxy. Returns (status, parsed JSON or text)."""
    headers = {"Authorization": "Bearer " + token} if token else {}
    data = None
    if body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    elif files is not None or fields is not None:
        boundary = "slice" + secrets.token_hex(12)
        parts = []
        for name, value in (fields or {}).items():
            parts.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n" % (boundary, name, value)).encode())
        for name, (filename, content) in (files or {}).items():
            parts.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"; filename=\"%s\"\r\nContent-Type: text/csv\r\n\r\n"
                          % (boundary, name, filename)).encode() + content + b"\r\n")
        data, headers["Content-Type"] = b"".join(parts) + ("--%s--\r\n" % boundary).encode(), "multipart/form-data; boundary=" + boundary
    request = urllib.request.Request(base + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, raw = error.code, error.read()
    text = raw.decode("utf-8", errors="replace")
    try:
        return status, json.loads(text)
    except ValueError:
        return status, text


def psql(sql):
    done = subprocess.run(COMPOSE + ["exec", "-T", "postgres", "psql", "-U", ENV["POSTGRES_USER"], "-d", ENV["POSTGRES_DB"], "-AtF", "|", "-c", sql],
                          capture_output=True, text=True, encoding="utf-8")
    if done.returncode:
        raise RuntimeError("psql failed: " + done.stderr.strip()[:300])
    return [line.split("|") for line in done.stdout.splitlines() if line]


def compose(*args):
    return subprocess.run(COMPOSE + list(args), capture_output=True, text=True, encoding="utf-8")


def data_file(name):
    """A file of data/ with this run's lot numbers."""
    return (HERE / "data" / name).read_text(encoding="utf-8").replace("L2611", LOT).encode("utf-8")


# ── accounts ────────────────────────────────────────────────────────────────────────────────────────────────────────

def load_accounts():
    path = PRIVATE / "accounts.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_accounts(accounts):
    path = PRIVATE / "accounts.json"
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        json.dump(accounts, stream, indent=1)
    os.chmod(path, 0o600)


def sign_in(username, password, base=BASE):
    status, body = call("POST", "/api/auth/login", body={"username": username, "password": password}, base=base)
    return (body["access_token"], body["must_change_password"]) if status == 200 else (None, status)


def session(accounts, username, initial=None):
    """A token of an account that is past its forced password change. `initial` is the password it was created with."""
    if username in accounts:
        # An earlier run may have left this account throttled on this address; that runs out with the window.
        for _ in range(WINDOW // 5 + 2):
            token, status = sign_in(username, accounts[username])
            if token is not None or status != 429:
                break
            time.sleep(5)
        return token
    token, must_change = sign_in(username, initial)
    if token is None:
        return None
    password = secrets.token_urlsafe(18)
    status, body = call("POST", "/api/auth/change-password", token, body={"current_password": initial, "new_password": password})
    if status != 200:
        return None
    accounts[username] = password
    save_accounts(accounts)
    return body["access_token"]


def job_state(token, job_id, wanted, seconds=60):
    """The job once it has reached one of the wanted states (the work runs in the background)."""
    job = {}
    for _ in range(seconds * 2):
        status, job = call("GET", "/api/v2/import/jobs/" + job_id, token)
        if status != 200 or job.get("status") in wanted:
            return job if status == 200 else {"status": "HTTP %s" % status}
        time.sleep(0.5)
    return job


def job_import(token, filename, table_code="P2"):
    """Start a job, wait for its check, commit it, wait for the end. Returns the job as read at the end."""
    status, started = call("POST", "/api/v2/import/jobs", token, files={"files": (filename, data_file(filename))}, fields={"table_code": table_code})
    if status != 201:
        return {"status": "HTTP %s" % status, "detail": started}
    job = job_state(token, started["id"], ("READY", "FAILED"))
    if job.get("status") != "READY":
        return job
    status, body = call("POST", "/api/v2/import/jobs/%s/commit" % started["id"], token)
    if status != 200:
        return {"status": "HTTP %s" % status, "detail": body, "id": started["id"]}
    return job_state(token, started["id"], ("COMPLETED", "FAILED"))


def records(token, form_id, sort):
    status, body = call("GET", "/api/form-records/%s?limit=500&sort=%s" % (form_id, sort), token)
    return body["records"] if status == 200 else []


def items_of(token, form_id, record_id):
    """(status, body) of the route that reads the items of one record."""
    return call("GET", "/api/form-records/%s/%s/items" % (form_id, record_id), token)


def mine(rows, key):
    """Records of this run only: the P2 form is the same one for every run."""
    return [row for row in rows if str(row["values"].get(key, "")).startswith(LOT)]


def main(lan):
    global section
    accounts = load_accounts()

    # ── 1. after installation ───────────────────────────────────────────────────────────────────────────────────────
    section = "1"
    status, body = call("GET", "/healthz")
    check("the system answers through the proxy", status == 200, (status, body))
    status, body = call("GET", "/api/license/status")
    check("the license is valid for this machine", status == 200 and body.get("valid") is True and body["hardware"]["status"] == "match", body)
    status, body = call("GET", "/")
    check("the proxy serves the built frontend", status == 200 and "<script" in str(body).lower(), status)
    initial = json.loads((PRIVATE / "install-input.json").read_text(encoding="utf-8"))["admin"]["password"]
    admin = session(accounts, "admin", initial)
    if not check("the administrator signs in (and changes the installation password on the first run)", admin is not None):
        return
    p2 = psql("select s.id, t.record_table, t.item_table, v.status, v.version from stations s join form_tables t on t.station_id = s.id "
              "join station_schemas v on v.station_id = s.id and v.status = 'published' where s.code = 'P2'")
    check("the P2 form that ships with the package is published, with a table for records and one for items",
          len(p2) == 1 and p2[0][1].startswith("form_") and p2[0][2] == p2[0][1] + "_items", p2)
    p2_id, p2_table, p2_items = p2[0][0], p2[0][1], p2[0][2]
    there = psql("select to_regclass('public.%s') is not null, to_regclass('public.%s') is not null" % (p2_table, p2_items))
    check("both tables exist in the database", there == [["t", "t"]], there)
    status, forms = call("GET", "/api/forms", admin)
    listed = [form for form in forms if form["code"] == "P2"] if status == 200 else []
    check("the form list shows P2 as published", len(listed) == 1 and listed[0]["status"] == "published", (status, listed))
    status, scopes = call("GET", "/api/scopes", admin)
    check("the default data scope exists and is active", status == 200 and any(s["code"] == "default" and s["is_active"] for s in scopes), scopes)
    status, roles = call("GET", "/api/roles", admin)
    roles = {role["name"]: role for role in roles} if status == 200 else {}
    held = {name: call("GET", "/api/roles/%s/scopes" % roles[name]["id"], admin)[1] for name in ("admin", "manager", "operator", "audit") if name in roles}
    check("manager, operator and audit hold the default scope and are limited to their scopes",
          all(held.get(name, {}).get("scopes") == ["default"] and held[name]["all_scopes"] is False for name in ("manager", "operator", "audit")), held)
    check("the administrator is not limited by scopes", held.get("admin", {}).get("all_scopes") is True, held.get("admin"))

    # Two units, two accounts. Scopes, roles and users are made through the administrator's API and kept between runs.
    for code, name in (("line-a", "A 線"), ("line-b", "B 線")):
        if not any(s["code"] == code for s in scopes):
            call("POST", "/api/scopes", admin, body={"code": code, "name": name})
    tokens = {}
    for username, role_name, scope in (("slice_alice", "slice_line_a", "line-a"), ("slice_bob", "slice_line_b", "line-b"),
                                       ("slice_probe", "slice_line_a", "line-a")):
        if role_name not in roles:
            status, role = call("POST", "/api/roles", admin, body={"name": role_name, "display_name": role_name})
            roles[role_name] = role
            call("PUT", "/api/roles/%s/entry-points" % role["id"], admin, body={"entries": {key: True for key in WORK}})
            call("PUT", "/api/roles/%s/scopes" % role["id"], admin, body={"scopes": [scope]})
        first = None
        if username not in accounts:
            first = secrets.token_urlsafe(18)
            status, user = call("POST", "/api/users", admin, body={"username": username, "password": first, "display_name": username,
                                                                    "role_id": roles[role_name]["id"]})
            if status != 201:
                check("the administrator creates " + username, False, (status, user))
                return
        tokens[username] = session(accounts, username, first)
    alice, bob = tokens["slice_alice"], tokens["slice_bob"]
    check("two accounts of two data scopes sign in, and a third that the sign-in checks use up", None not in tokens.values())
    status, reason = call("POST", "/api/edit/reasons", admin, body={"code": "slice-" + TAG, "label": "輸入錯誤"})
    check("the administrator adds a reason for corrections", status == 201, (status, reason))
    reason_id = reason.get("id") if isinstance(reason, dict) else None

    # ── 2. group one: a form designed on the screen ─────────────────────────────────────────────────────────────────
    section = "2"
    code = "QC" + TAG
    status, form = call("POST", "/api/forms", admin, body={"code": code, "name": "品質抽查 " + TAG})
    check("a form that is not P1, P2 or P3 and has no items is created", status == 201, (status, form))
    form_id = form["id"]
    fields = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
              {"name": "qty", "type": "integer", "sourceName": "數量"}, {"name": "made", "type": "date", "sourceName": "日期"}]
    status, saved = call("PUT", "/api/forms/%s/schema" % code, admin, body={"fields": fields, "reason_id": reason_id})
    check("its fields are saved as a draft with keys the system gives",
          status == 200 and saved["status"] == "draft" and [f["fieldKey"] for f in saved["fields"]] == ["field_1", "field_2", "field_3"], (status, saved))
    early, told = call("POST", "/api/forms/%s/upload" % code, alice, files={"file": ("quality_line_a.csv", data_file("quality_line_a.csv"))})
    check("nothing can be uploaded or read before it is published", (early, call("GET", "/api/form-records/" + form_id, alice)[0]) == (422, 404), early)
    told = told.get("detail") if isinstance(told, dict) else told
    check("the refusal tells the person to publish first, in their words and without a route",
          isinstance(told, str) and "發布" in told and not any(word in told for word in ("/api", "PUT", "schema")), told)
    status, done = call("POST", "/api/forms/%s/publish" % code, admin)
    check("publishing answers with the fields it added", status == 200 and done.get("added_fields") == ["field_1", "field_2", "field_3"], (status, done))
    table = "form_" + uuid.UUID(form_id).hex[:12]
    check("publishing created the form's own table", psql("select to_regclass('public.%s') is not null" % table) == [["t"]])
    a = call("POST", "/api/forms/%s/upload" % code, alice, files={"file": ("quality_line_a.csv", data_file("quality_line_a.csv"))})
    b = call("POST", "/api/forms/%s/upload" % code, bob, files={"file": ("quality_line_b.csv", data_file("quality_line_b.csv"))})
    check("each unit uploads its file", (a[0], a[1].get("imported"), b[0], b[1].get("imported")) == (200, 2, 200, 2), (a, b))
    rows = records(alice, form_id, "field_1")
    check("an account reads back what its unit uploaded, with typed values",
          [row["values"] for row in rows] == [{"field_1": LOT + "A01", "field_2": 10, "field_3": "2026-11-01"},
                                              {"field_1": LOT + "A02", "field_2": 12, "field_3": "2026-11-02"}], rows)
    first = rows[0]["id"] if rows else str(uuid.uuid4())
    status, edited = call("PATCH", "/api/edit/form-records/%s/%s" % (form_id, first), alice, body={"reason_id": reason_id, "changes": {"field_2": "11"}})
    check("a record is corrected within its scope", status == 200 and edited.get("changes") == {"field_2": 11}, (status, edited))
    history = psql("select before_json, after_json from row_edits where record_id = '%s'" % first)
    check("the correction left one history entry with the value before and after",
          len(history) == 1 and json.loads(history[0][0]) == {"field_2": 10} and json.loads(history[0][1]) == {"field_2": 11}, history)
    taken = call("POST", "/api/forms/%s/upload" % code, bob, files={"file": ("quality_taken_key.csv", data_file("quality_taken_key.csv"))})
    check("a file with a key another unit holds is refused whole and names the row",
          taken[0] == 409 and [e["row"] for e in taken[1]["detail"]["errors"]] == [2] and "line-a" not in json.dumps(taken[1]), taken)
    check("nothing of the refused file was written", len(records(bob, form_id, "field_1")) == 2)
    keyed = [dict(field, fieldKey=known["fieldKey"]) for field, known in zip(fields, saved.get("fields", []))]
    status, second = call("PUT", "/api/forms/%s/schema" % code, admin,
                          body={"fields": keyed + [{"name": "note", "type": "string", "sourceName": "備註"}], "reason_id": reason_id})
    status2, done = call("POST", "/api/forms/%s/publish" % code, admin)
    check("a later version adds one field", (status, status2, done.get("added_fields") if isinstance(done, dict) else None) == (200, 200, ["field_4"]), (second, done))
    more = call("POST", "/api/forms/%s/upload" % code, alice, files={"file": ("quality_line_a_v2.csv", data_file("quality_line_a_v2.csv"))})
    rows = records(alice, form_id, "field_1")
    check("records written before the new version stay readable, the new field empty; the new record has it",
          more[0] == 200 and [row["values"].get("field_4") for row in rows] == [None, None, "複驗"], (more, rows))
    check("each record keeps the version it was written under", len({row["schema_version_id"] for row in rows}) == 2)

    # ── 3. group two: the P2 form, imported by job, and a link ──────────────────────────────────────────────────────
    section = "3"
    done = job_import(alice, "p2_line_a.csv")
    check("a job import of a P2 file ends as completed, in the scope of the account that started it",
          (done.get("status"), done.get("scope_code")) == ("COMPLETED", "line-a"), done)
    p2_rows = mine(records(alice, p2_id, "lot_no_raw,winder_number"), "lot_no_raw")
    keys = [(row["values"]["lot_no_raw"], row["values"]["winder_number"]) for row in p2_rows]
    check("four rows became three records", keys == [(LOT + "A01", 1), (LOT + "A01", 2), (LOT + "A09", 1)], keys)
    with_two = p2_rows[0]["id"] if p2_rows else str(uuid.uuid4())
    status, read = items_of(alice, p2_id, with_two)
    got = [(item["row_no"], item["values"].get("trace_lot_no"), item["values"].get("production_date_yyyymmdd"), item["values"].get("sheet_width"))
           for item in read["items"]] if status == 200 else read
    check("the items of that record are read over HTTP: two, in the order of the file, with typed values",
          got == [(1, "T-A01-1", 20261101, "120.5"), (2, "T-A01-2", 20261102, "120.4")], (status, got))
    items = psql("select i.row_no, i.f_trace_lot_no, i.scope_code from %s i join %s r on r.id = i.record_id "
                 "where r.f_lot_no_raw = '%sA01' and r.f_winder_number = 1 order by i.row_no" % (p2_items, p2_table, LOT))
    check("the database holds the same two items, in the record's scope",
          items == [["1", "T-A01-1", "line-a"], ["2", "T-A01-2", "line-a"]], items)
    done = job_import(bob, "p2_line_b.csv")
    check("the other unit imports its own file", done.get("status") == "COMPLETED", done)
    bobs = [row["values"]["lot_no_raw"] for row in mine(records(bob, p2_id, "lot_no_raw"), "lot_no_raw")]
    check("each unit sees only its own P2 records", bobs == [LOT + "B01"] and len(mine(records(alice, p2_id, "lot_no_raw"), "lot_no_raw")) == 3, bobs)
    refused = job_import(bob, "p2_taken_key.csv")
    summary = refused.get("error_summary") or {}
    check("a job with a key that is already held fails whole and lists the row",
          refused.get("status") == "FAILED" and summary.get("rows") == [{"rows": [2], "message": "鍵已存在，無法匯入"}]
          and "line-a" not in json.dumps(summary, ensure_ascii=False), refused)
    everyone = [row["values"]["lot_no_raw"] for row in mine(records(admin, p2_id, "lot_no_raw"), "lot_no_raw")]
    check("the rows of that file that were fine were not written either", LOT + "B50" not in everyone and LOT + "B51" not in everyone, everyone)
    # The upload page of the forms screen takes the same kind of file and turns it into records and items by the same rule.
    up = call("POST", "/api/forms/P2/upload", alice, files={"file": ("p2_screen_upload.csv", data_file("p2_screen_upload.csv"))})
    check("the upload page of the forms screen takes a P2 file of three rows", up[0] == 200 and up[1].get("imported") == 3, up)
    shown = [row for row in mine(records(alice, p2_id, "lot_no_raw,winder_number"), "lot_no_raw") if row["values"]["lot_no_raw"] in (LOT + "A30", LOT + "A31")]
    status, read = items_of(alice, p2_id, shown[0]["id"] if shown else uuid.uuid4())
    got = [(item["row_no"], item["values"].get("trace_lot_no")) for item in read["items"]] if status == 200 else read
    check("the three rows became two records, the first with its two items in the order of the file",
          [(row["values"]["lot_no_raw"], row["values"]["winder_number"], row["scope_code"]) for row in shown] == [(LOT + "A30", 1, "line-a"), (LOT + "A31", 1, "line-a")]
          and got == [(1, "T-A30-1"), (2, "T-A30-2")], (shown, status, got))
    bare = psql("select count(*) from %s r where r.f_lot_no_raw like '%s' and not exists (select 1 from %s i where i.record_id = r.id)" % (p2_table, LOT + "%", p2_items))
    check("no P2 record of this run is without items", bare == [["0"]], bare)
    refused = call("POST", "/api/forms/P2/upload", bob, files={"file": ("p2_taken_key.csv", data_file("p2_taken_key.csv"))})
    listed = refused[1].get("detail") if isinstance(refused[1], dict) else None
    everyone = [row["values"]["lot_no_raw"] for row in mine(records(admin, p2_id, "lot_no_raw"), "lot_no_raw")]
    check("the upload page refuses a file with a key that is already held whole, names the row and writes none of it",
          refused[0] == 409 and isinstance(listed, dict) and [e.get("row") for e in listed.get("errors", [])] == [2]
          and "line-a" not in json.dumps(listed, ensure_ascii=False) and LOT + "B50" not in everyone and LOT + "B51" not in everyone, (refused, everyone))
    status, link = call("POST", "/api/form-links", admin, body={"from_station_id": form_id, "to_station_id": p2_id, "flow_code": "slice-" + TAG,
                                                                "rules": [{"from": "field_1", "to": "lot_no_raw"}]})
    check("one link is set up: the lot of the screen-designed form equals the lot of P2", status == 201, (status, link))
    link_id = link.get("id") if isinstance(link, dict) else None
    status, across = call("GET", "/api/form-links/%s/records/%s" % (link_id, first), alice)
    check("reading across the link gives the linked records of the caller's unit",
          status == 200 and sorted(row["values"]["winder_number"] for row in across["records"]) == [1, 2]
          and {row["values"]["lot_no_raw"] for row in across["records"]} == {LOT + "A01"}, (status, across))
    bobs_rows = records(bob, form_id, "field_1")
    crossing = next((row["id"] for row in bobs_rows if row["values"]["field_1"] == LOT + "A09"), str(uuid.uuid4()))
    hidden, shown = call("GET", "/api/form-links/%s/records/%s" % (link_id, crossing), bob), call("GET", "/api/form-links/%s/records/%s" % (link_id, crossing), admin)
    check("a linked record of another unit does not appear, and is not counted",
          hidden[0] == 200 and hidden[1]["records"] == [] and hidden[1].get("total") == 0, hidden)
    check("the administrator, who is not limited by scopes, gets it", shown[0] == 200 and len(shown[1]["records"]) == 1, shown)
    back_from = mine(records(alice, p2_id, "lot_no_raw,winder_number"), "lot_no_raw")
    status, back = call("GET", "/api/form-links/%s/records/%s?direction=backward" % (link_id, back_from[0]["id"] if back_from else uuid.uuid4()), alice)
    check("the link is read in the other direction as well",
          status == 200 and [row["values"]["field_1"] for row in back["records"]] == [LOT + "A01"], (status, back))

    # ── 4. data scopes ──────────────────────────────────────────────────────────────────────────────────────────────
    section = "4"
    lots = {name: [row["values"]["field_1"] for row in records(token, form_id, "field_1")] for name, token in (("alice", alice), ("bob", bob), ("admin", admin))}
    check("the two accounts each list their own records and the administrator all of them",
          lots == {"alice": [LOT + "A01", LOT + "A02", LOT + "A03"], "bob": [LOT + "A09", LOT + "B01"],
                   "admin": [LOT + "A01", LOT + "A02", LOT + "A03", LOT + "A09", LOT + "B01"]}, lots)
    theirs, missing = call("GET", "/api/form-records/%s/%s" % (form_id, first), bob), call("GET", "/api/form-records/%s/%s" % (form_id, uuid.uuid4()), bob)
    check("a record of another unit answers 404, exactly like one that does not exist", (theirs[0], missing[0]) == (404, 404) and theirs[1] == missing[1], (theirs, missing))
    theirs = call("PATCH", "/api/edit/form-records/%s/%s" % (form_id, first), bob, body={"reason_id": reason_id, "changes": {"field_2": "99"}})
    missing = call("PATCH", "/api/edit/form-records/%s/%s" % (form_id, uuid.uuid4()), bob, body={"reason_id": reason_id, "changes": {"field_2": "99"}})
    check("correcting it answers 404 in the same way and changes nothing",
          (theirs[0], missing[0]) == (404, 404) and theirs[1] == missing[1] and records(alice, form_id, "field_1")[0]["values"]["field_2"] == 11, (theirs, missing))
    theirs, missing = call("GET", "/api/form-links/%s/records/%s" % (link_id, first), bob), call("GET", "/api/form-links/%s/records/%s" % (link_id, uuid.uuid4()), bob)
    check("starting from another unit's record to read across a link answers 404 in the same way", (theirs[0], missing[0]) == (404, 404) and theirs[1] == missing[1], (theirs, missing))
    theirs, missing, shown = items_of(bob, p2_id, with_two), items_of(bob, p2_id, uuid.uuid4()), items_of(admin, p2_id, with_two)
    check("the items of another unit's record answer 404 in the same way; the administrator reads them",
          (theirs[0], missing[0]) == (404, 404) and theirs[1] == missing[1] and shown[0] == 200 and len(shown[1]["items"]) == 2, (theirs, missing, shown))
    none = items_of(alice, form_id, first)
    check("a form without items answers 422 and says so", none[0] == 422 and "沒有明細" in str(none[1]), none)
    status, started = call("POST", "/api/v2/import/jobs", alice, files={"files": ("p2_after_restart.csv", data_file("p2_after_restart.csv"))}, fields={"table_code": "P2"})
    waiting = started.get("id") if status == 201 else str(uuid.uuid4())
    job_state(alice, waiting, ("READY", "FAILED"))
    absent = call("GET", "/api/v2/import/jobs/%s" % uuid.uuid4(), bob)
    answers = [call(method, "/api/v2/import/jobs/%s%s" % (waiting, path), bob) for method, path in (("GET", ""), ("GET", "/errors"), ("POST", "/commit"), ("POST", "/cancel"))]
    check("an import job of another unit does not exist for this one: reading it, its errors, committing and cancelling all answer 404",
          status == 201 and all(answer == (404, absent[1]) for answer in answers), (status, answers))
    check("the job is still there for the unit that started it", job_state(alice, waiting, ("READY",), seconds=5).get("status") == "READY")

    # ── 6. the two older routes ─────────────────────────────────────────────────────────────────────────────────────
    section = "6"
    status, body = call("POST", "/api/dataflows/links", admin, body={"flow_code": "default", "from_station_code": code, "to_station_code": "P2"})
    told = str(body.get("detail"))
    check("the older link route refuses a published form and sends the person to the administrator, in their words",
          status == 409 and "已發布" in told and "請洽管理者" in told and "/api" not in told, (status, body))
    check("no older link was stored", psql("select count(*) from station_links where from_station_id = '%s' or to_station_id = '%s'" % (form_id, p2_id)) == [["0"]])
    name = "P2_%s_01.csv" % (2600000 + int(TAG, 16))
    before = psql("select count(*) from records")
    call("POST", "/api/upload", admin, files={"file": (name, b"lot_no,winder_number\n%s,1\n" % name[3:13].encode())})
    job = psql("select process_id, status from upload_jobs where filename = '%s' order by created_at desc limit 1" % name)
    if check("a file named as a P2 file is taken in by the older upload route", len(job) == 1, job):
        status, body = call("POST", "/api/import", admin, body={"process_id": job[0][0]})
        told = str(body.get("detail"))
        check("the older P1/P2/P3 import refuses it, because P2 is published, and names the upload page and the job import",
              status == 409 and "已發布" in told and "「上傳資料」頁" in told and "匯入工作" in told and "/api" not in told, (status, body, job))
        check("the older record table was not written", psql("select count(*) from records") == before)

    # ── 7. the ten sign-in settings ─────────────────────────────────────────────────────────────────────────────────
    section = "7"
    wanted = SETTINGS
    check("the environment file the engine wrote names all ten with the values of the install input",
          len(wanted) == 10 and all(ENV.get(name) == value for name, value in wanted.items()), sorted(set(wanted) - set(ENV)))
    inside = compose("exec", "-T", "backend", "python", "-c",
                     "import json, os; print(json.dumps({k: v for k, v in os.environ.items() if k.startswith('ENTRY_PERMISSION_') and not k.endswith('_FILE')}))")
    check("the backend container has the same ten values", inside.returncode == 0 and json.loads(inside.stdout or "{}") == wanted, inside.stdout[:300])
    limit = int(wanted["ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES"])
    nobody = "nobody-" + secrets.token_hex(6)
    codes = [sign_in(nobody, "wrong-" + secrets.token_hex(6))[1] for _ in range(limit + 1)]
    check("the sign-in throttle works as set: %d failures answer 401, the next attempt 429" % limit, codes == [401] * limit + [429], codes)
    probe = tokens["slice_probe"]
    status, body = call("POST", "/api/auth/change-password", probe, body={"current_password": "wrong-" + secrets.token_hex(6), "new_password": secrets.token_urlsafe(18)})
    check("a wrong current password answers %s as set (400 when not set)" % wanted["ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS"],
          str(status) == wanted["ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS"], (status, body))
    codes = [sign_in("slice_probe", "wrong-" + secrets.token_hex(6))[1] for _ in range(limit)]
    after = sign_in("slice_probe", accounts["slice_probe"], base=lan)[0] if lan else None
    check("with the account lockout off, %d wrong passwords do not lock the account: it signs in from another address" % limit,
          codes == [401] * limit and after is not None, (codes, "no --lan" if not lan else "refused"))

    # ── 5. stop the whole stack, start it again ─────────────────────────────────────────────────────────────────────
    section = "5"

    def picture():
        """What must be the same after the restart: what each account sees, and what the database holds."""
        seen = {}
        for name, token in (("alice", alice), ("bob", bob), ("admin", admin)):
            seen[name] = {"form": [(row["id"], row["values"], row["scope_code"], row["schema_version_id"]) for row in records(token, form_id, "field_1")],
                          "p2": [(row["id"], row["values"], row["scope_code"]) for row in mine(records(token, p2_id, "lot_no_raw,winder_number"), "lot_no_raw")],
                          "items": [items_of(token, p2_id, row["id"]) for row in mine(records(token, p2_id, "lot_no_raw,winder_number"), "lot_no_raw")],
                          "items of the first record": items_of(token, p2_id, with_two)[0],
                          "link": call("GET", "/api/form-links/%s/records/%s" % (link_id, first), token),
                          "other": call("GET", "/api/form-records/%s/%s" % (form_id, crossing), token)[0],
                          "job": call("GET", "/api/v2/import/jobs/" + waiting, token)[0]}
        stored = {"form_tables": psql("select station_id, record_table, item_table, version from form_tables order by station_id"),
                  "tables": psql("select to_regclass('public.%s') is not null, to_regclass('public.%s') is not null, to_regclass('public.%s') is not null" % (table, p2_table, p2_items)),
                  "rows": psql("select (select count(*) from %s), (select count(*) from %s), (select count(*) from %s)" % (table, p2_table, p2_items)),
                  "items": psql("select record_id, row_no, f_trace_lot_no from %s order by record_id, row_no" % p2_items),
                  "links": psql("select id, from_station_id, to_station_id, flow_code, rules from form_links order by id"),
                  "history": psql("select count(*) from row_edits"),
                  "versions": psql("select station_id, version, status from station_schemas order by station_id, version")}
        return seen, stored

    seen_before, stored_before = picture()
    down = compose("down")
    left = subprocess.run(["docker", "ps", "-a", "--filter", "label=com.docker.compose.project=slice4", "--format", "{{.Names}}"], capture_output=True, text=True).stdout.split()
    volumes = subprocess.run(["docker", "volume", "ls", "--filter", "label=com.docker.compose.project=slice4", "--format", "{{.Name}}"], capture_output=True, text=True).stdout.split()
    check("the whole stack is stopped and its containers removed", down.returncode == 0 and left == [], (down.stderr[-300:], left))
    check("the system does not answer while it is down", _refused())
    check("the data volumes were kept", "slice4_database" in volumes and "slice4_files" in volumes, volumes)
    up = [compose("up", "-d", "--wait", "--wait-timeout", "180", service) for service in ("postgres", "guard", "backend", "proxy")]
    for _ in range(60):
        if call("GET", "/healthz")[0] == 200:
            break
        time.sleep(2)
    check("the stack starts again and answers through the proxy", all(step.returncode == 0 for step in up) and call("GET", "/healthz")[0] == 200,
          [step.stderr[-200:] for step in up if step.returncode])
    alice, bob, admin = (sign_in(name, accounts[name])[0] for name in ("slice_alice", "slice_bob", "admin"))
    check("the three accounts sign in again", None not in (alice, bob, admin))
    seen_after, stored_after = picture()
    for name, what in (("form_tables", "the registrations of the forms' tables"), ("tables", "the three tables themselves"), ("rows", "the number of records and items"),
                       ("items", "every item, with its record and its place"), ("links", "the link"), ("history", "the history of corrections"),
                       ("versions", "every version of every form, with its state")):
        check("after the restart, unchanged in the database: " + what, stored_after[name] == stored_before[name] and stored_before[name] != [],
              (stored_before[name], stored_after[name]))
    for name in ("alice", "bob", "admin"):
        check("after the restart %s sees exactly what it saw before: records, P2 records and their items, linked records, 404 or not, the waiting job" % name,
              seen_after[name] == seen_before[name], (seen_before[name], seen_after[name]))
    check("the two accounts still differ: each sees its own unit only",
          seen_after["alice"]["form"] != seen_after["bob"]["form"] and seen_after["bob"]["job"] == 404 and seen_after["alice"]["job"] == 200
          and {seen_after["alice"]["other"], seen_after["bob"]["other"]} == {404, 200}, (seen_after["alice"]["other"], seen_after["bob"]["other"]))
    more = call("POST", "/api/forms/%s/upload" % code, alice, files={"file": ("quality_after_restart.csv", data_file("quality_after_restart.csv"))})
    check("after the restart a new record is uploaded", more[0] == 200 and more[1].get("imported") == 1, more)
    status, body = call("POST", "/api/v2/import/jobs/%s/commit" % waiting, alice)
    done = job_state(alice, waiting, ("COMPLETED", "FAILED"))
    check("the import job that was waiting before the restart is committed after it", (status, done.get("status")) == (200, "COMPLETED"), (status, done))
    keyed = [dict(field, fieldKey="field_%d" % (n + 1)) for n, field in enumerate(fields + [{"name": "note", "type": "string", "sourceName": "備註"}])]
    status, third = call("PUT", "/api/forms/%s/schema" % code, admin,
                         body={"fields": keyed + [{"name": "verdict", "type": "boolean", "sourceName": "判定"}], "reason_id": reason_id})
    status2, done = call("POST", "/api/forms/%s/publish" % code, admin)
    check("after the restart the form gets another version with one more field",
          (status, status2, done.get("added_fields") if isinstance(done, dict) else None) == (200, 200, ["field_5"]), (third, done))
    rows = records(alice, form_id, "field_1")
    check("all earlier records stay readable under the newest version",
          [row["values"]["field_1"] for row in rows] == [LOT + "A01", LOT + "A02", LOT + "A03", LOT + "A21"]
          and all(row["values"].get("field_5", "absent") is None for row in rows), rows)

    # ── 8. the client address, on this stack ────────────────────────────────────────────────────────────────────────
    section = "8"
    if not lan:
        check("the client-address check was run (it needs --lan)", False, "not run")
        return
    time.sleep(WINDOW + 2)   # the failures of section 7 run out
    password_file = PRIVATE / "probe-password.txt"
    descriptor = os.open(password_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        stream.write(accounts["slice_probe"])
    gateway = ENV.get("EDGE_NETWORK_PREFIX", "10.255.77") + ".1"
    try:
        done = subprocess.run([sys.executable, str(HERE / "client_address_e2e.py"), BASE, lan, gateway, "slice_probe", str(password_file), str(limit)],
                              capture_output=True, text=True, encoding="utf-8")
    finally:
        password_file.unlink()
    for line in done.stdout.splitlines():
        if line.startswith(("PASS  ", "FAIL  ")):
            check(line[6:].split("  :: ")[0], line.startswith("PASS"), line)
    check("the client-address script ended without a failure", done.returncode == 0, done.stderr[-300:])


def _refused():
    try:
        urllib.request.urlopen(BASE + "/healthz", timeout=5)
    except urllib.error.HTTPError:
        return False
    except OSError:
        return True
    return False


if __name__ == "__main__":
    arguments = sys.argv[1:]
    if arguments and (len(arguments) != 2 or arguments[0] != "--lan"):
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    try:
        main(arguments[1].rstrip("/") if arguments else None)
    except Exception as error:   # a check that could not even be made is a failure, never a silent stop
        check("the script ran to its end", False, "%s: %s" % (type(error).__name__, error))
    print()
    for number in sorted(results):
        print("section %s: %d of %d passed" % (number, sum(results[number]), len(results[number])))
    total = [ok for group in results.values() for ok in group]
    print("TOTAL: %d of %d passed (run %s)" % (sum(total), len(total), TAG))
    sys.exit(0 if total and all(total) else 1)
