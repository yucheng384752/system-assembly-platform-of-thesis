"""Functional operations for one installed config. Sections run only when the matching routes exist in the running backend."""
import json
import sys
import uuid
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8080"
cfg = sys.argv[1]
OUT = f"/home/gslab/kv/out/{cfg}"
routes = json.load(open(f"{OUT}/routes.json"))
have = {p for _, p in routes}
results = []


def has(prefix):
    return any(p.startswith(prefix) for p in have)


def call(method, path, token=None, body=None, files=None, headers=None, form=None):
    h = dict(headers or {})
    data = None
    if files is not None:
        boundary = "kv" + uuid.uuid4().hex
        parts = []
        for name, value in (form or {}).items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
        for name, (fname, content, ctype) in files.items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{fname}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + content + b"\r\n")
        data = b"".join(parts) + f"--{boundary}--\r\n".encode()
        h["Content-Type"] = "multipart/form-data; boundary=" + boundary
    elif body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    if token:
        h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, method=method, headers=h, data=data)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            status = r.status
    except urllib.error.HTTPError as e:
        raw, status = e.read(), e.code
    except Exception as e:
        return -1, {"error": str(e)}
    try:
        return status, json.loads(raw)
    except Exception:
        return status, raw.decode("utf-8", "replace")


def check(name, ok, detail=""):
    results.append({"name": name, "ok": bool(ok), "detail": str(detail)[:300]})
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  :: " + str(detail)[:300]), flush=True)


def login(user, pw):
    s, j = call("POST", "/api/auth/login", body={"username": user, "password": pw})
    return j.get("access_token", "") if s == 200 and isinstance(j, dict) else ""


adm = login("admin", "changed-secret-123") or login("admin", "bootstrap-secret-1")
check("admin session", bool(adm))

# ---- users and roles (entry-permission-kit, always present) ----
s, roles = call("GET", "/api/roles", adm)
roles = {r["name"]: r for r in roles} if s == 200 else {}
check("roles admin/manager/operator/audit exist", {"admin", "manager", "operator", "audit"} <= set(roles), list(roles))
tok = {}
for name, role in (("mgr", "manager"), ("op", "operator"), ("aud", "audit")):
    s, j = call("POST", "/api/users", adm, {"username": name, "password": "initial-pass-123", "display_name": name, "role_id": roles[role]["id"]})
    if s == 409 or s == 400:
        pass  # rerun: user already exists
    else:
        check(f"admin creates {role}", s == 201, (s, j))
    t = login(name, "initial-pass-123")
    if t:
        call("POST", "/api/auth/change-password", t, {"current_password": "initial-pass-123", "new_password": "changed-secret-123"})
    tok[name] = login(name, "changed-secret-123")
    check(f"{role} can log in after the forced password change", bool(tok[name]))

run_marks = []   # what names this run's form in an audit or log entry: its code and, once published, its id
if has("/api/forms"):
    s, _ = call("GET", "/api/forms", tok["op"])
    check("operator reads forms", s == 200, s)
    s, _ = call("POST", "/api/forms", tok["op"], {})
    check("operator cannot design forms (403)", s == 403, s)
    s, _ = call("POST", "/api/upload", tok["aud"]) if "/api/upload" in have else (403, None)
    check("audit cannot upload (403)", s == 403, s)

    # ---- forms, schema, CSV import ----
    s, j = call("POST", "/api/edit/reasons", adm, {"code": "kv-" + uuid.uuid4().hex[:6], "label": "verification"})
    reason = j.get("id") if s in (200, 201) and isinstance(j, dict) else None
    check("admin creates an edit reason", bool(reason), (s, j))
    code, code2, code3 = "kv" + uuid.uuid4().hex[:6], "kw" + uuid.uuid4().hex[:6], "kx" + uuid.uuid4().hex[:6]
    for c_ in (code, code2, code3):
        s, j = call("POST", "/api/forms", adm, {"code": c_, "name": "KV " + c_, "sort_order": 0})
        check(f"admin creates form {c_}", s in (200, 201), (s, j))
    fields = [{"name": "lot_no", "type": "string", "required": True, "is_key": True}, {"name": "qty", "type": "integer"}, {"name": "note", "type": "string"}]
    s, j = call("PUT", f"/api/forms/{code}/schema", adm, {"fields": fields, "reason_id": reason})
    check("admin defines the field schema", s in (200, 201), (s, j))

    def csv_file(text):
        return {"file": ("rows.csv", text.encode("utf-8"), "text/csv")}

    # A saved definition is a draft and changes nothing until it is published (D209). A published form keeps its records
    # in a table of its own: they are written by the upload route, whole file or nothing (D220), read through
    # /api/form-records and changed through /api/edit/form-records; the older import and record routes refuse it.
    # Lot numbers of this run only: a published form and its records stay (they cannot be deleted), so a lot of an
    # earlier run against the same system would be found by the query below whether or not this run's upload worked.
    lot1, lot3, lot4 = ("K" + uuid.uuid4().hex[:8].upper() for _ in range(3))
    bad_file, good_file = f"lot_no,qty,note\n{lot1},10,a\nL2,abc,b\n{lot3},5,c\n", f"lot_no,qty,note\n{lot1},10,a\n{lot3},5,c\n"
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(good_file))
    check("a draft that is not published takes no upload (422)", s == 422, (s, j))
    s, j = call("POST", f"/api/forms/{code}/publish", adm)
    form_id = j.get("form_id") if s == 200 and isinstance(j, dict) else None
    check("admin publishes the draft as version 1", bool(form_id) and j.get("version") == 1, (s, j))
    run_marks += [code] + ([form_id] if form_id else [])
    s, j = call("GET", f"/api/forms/{code}/upload-scopes", adm)
    scopes = j.get("scopes", []) if s == 200 and isinstance(j, dict) else []
    check("the scopes the admin may upload into are listed", bool(scopes), (s, j))
    # Named every time: with more than one scope the upload refuses a file that names none.
    scope = {"scope_code": "default" if "default" in scopes else (scopes[0] if scopes else "")}

    def record_list():
        s_, j_ = call("GET", f"/api/form-records/{form_id}", adm)
        return s_, (j_.get("records", []) if isinstance(j_, dict) else []), j_

    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(bad_file), form={**scope, "dry_run": "true"})
    errors = j.get("detail", {}).get("errors", []) if isinstance(j, dict) and isinstance(j.get("detail"), dict) else []
    check("check before upload: the file with one bad row is refused (422) and that row is named", s == 422 and [e.get("row") for e in errors] == [2], (s, j))
    msg = json.dumps(errors, ensure_ascii=False)
    check("row error is in business language (整數), no English type name", "整數" in msg and "integer" not in msg, msg)
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(bad_file), form=scope)
    check("upload: a file with one bad row is refused whole (422)", s == 422, (s, j))
    s, items, j = record_list()
    check("nothing of the refused file was written", s == 200 and items == [], (s, str(j)[:200]))
    # The check before an upload must judge a file that would be accepted and still write nothing (D220): a refused
    # file writes nothing either way, so only a good file shows that the check itself does not write.
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(good_file), form={**scope, "dry_run": "true"})
    check("check before upload: a good file is answered as 2 records to import", s == 200 and isinstance(j, dict) and j.get("imported_records") == 2, (s, j))
    s, items, j = record_list()
    check("the check before upload wrote nothing", s == 200 and items == [], (s, str(j)[:200]))
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(good_file), form=scope)
    check("upload writes the 2 rows", s == 200 and isinstance(j, dict) and j.get("imported_records") == 2, (s, j))
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(f"lot_no,qty,note\n{lot1},10,a\n{lot4},7,d\n"), form=scope)
    check("upload: a file repeating a key is refused whole (409)", s == 409, (s, j))
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files={"file": ("x.exe", bytes([0x4d,0x5a,0x90,0,3,0,0xff,0xfe,0,0,4,0]) * 40, "application/octet-stream")}, form=scope)
    check("non-CSV file is rejected with 422, not 500", s == 422, (s, j))
    s, j = call("POST", f"/api/forms/{code}/upload", adm, files=csv_file(""), form=scope)
    check("empty file is rejected with 422", s == 422, (s, j))
    s, j = call("POST", f"/api/forms/{code}/import/preview", adm, files=csv_file(good_file))
    check("the older import route refuses a published form (409)", s == 409, (s, j))
    s, j = call("GET", f"/api/forms/{code}/records", adm)
    check("the older record list refuses a published form (409)", s == 409, (s, j))

    s, items, j = record_list()
    check("records list shows the 2 uploaded rows and not the refused ones", s == 200 and len(items) == 2, (s, str(j)[:200]))
    rid = items[0].get("id") if items else None

    if "/api/analytics/trend" in have:
        s, j = call("GET", f"/api/analytics/trend?code={code}&field=qty", adm)
        check("analytics: trend over a real form's numeric field answers (200)", s == 200, (s, str(j)[:200]))
        s, j = call("GET", f"/api/analytics/trend?code={code}&field=note", adm)
        check("analytics: trend on a text field is rejected (422)", s == 422, (s, str(j)[:200]))

    lot_path = next((p for p in have if p.endswith("/lot/{lot_no}")), None)
    trace_path = next((p for p in have if p.endswith("/trace/{lot_no}")), None)
    if lot_path:
        s, j = call("GET", lot_path.replace("{lot_no}", lot1), adm)
        found = [g for g in j if isinstance(g, dict) and g.get("station_code") == code] if s == 200 and isinstance(j, list) else []
        check("query: the lot uploaded in this run is found in this run's form (200)", len(found) == 1 and lot1 in json.dumps(found), (s, str(j)[:200]))
        s, j = call("GET", lot_path.replace("{lot_no}", "NO-SUCH-LOT"), adm)
        check("query: unknown lot answers an empty result without error (200/404, no 5xx)", s in (200, 404) and "NO-SUCH" not in json.dumps(j), (s, str(j)[:200]))
        s, j = call("GET", lot_path.replace("{lot_no}", lot1), tok["aud"])
        check("query: audit role may read (not 401/403)", s not in (401, 403), s)
    if trace_path:
        s, j = call("GET", trace_path.replace("{lot_no}", lot1), adm)
        check("trace: known lot answers without error (200/404, no 5xx)", s in (200, 404), (s, str(j)[:200]))
        s, j = call("GET", trace_path.replace("{lot_no}", "NO-SUCH-LOT"), adm)
        check("trace: unknown lot answers an empty graph without error (200/404, no 5xx)", s in (200, 404), (s, str(j)[:200]))

    if has("/api/edit/form-records") and rid:
        # A change names the field by its key, which the definition assigned when it was saved.
        s, j = call("GET", "/api/forms", adm)
        mine = next((f for f in j if f.get("code") == code), {}) if s == 200 and isinstance(j, list) else {}
        qty_key = next((f.get("fieldKey") for f in mine.get("fields") or [] if f.get("name") == "qty"), None)
        check("the published definition names the key of field qty", bool(qty_key), (s, str(mine)[:200]))
        s, j = call("PATCH", f"/api/edit/form-records/{form_id}/{rid}", adm, {"reason_id": reason, "changes": {qty_key: 99}})
        check("admin edits a record with a reason", s == 200, (s, j))
        s, j = call("GET", f"/api/form-records/{form_id}/{rid}", adm)
        check("edited value is visible in the record", s == 200 and isinstance(j, dict) and j.get("values", {}).get(qty_key) == 99, (s, str(j)[:200]))
        s, j = call("PATCH", f"/api/edit/form-records/{form_id}/{rid}", tok["op"], {"reason_id": reason, "changes": {qty_key: 1}})
        check("operator edit follows the entry permission (not 401)", s != 401, (s, j))
    if rid:
        s, j = call("DELETE", f"/api/forms/{code}/records/{rid}", adm)
        check("a record of a published form is not deleted through the older route (409)", s == 409, (s, j))

    if has("/api/dataflows"):
        # Links between published forms are not set on this page: the two forms linked here were never published.
        link = {"flow_code": "kv", "parent_column": "lot_no", "child_column": "lot_no"}
        s, j = call("POST", "/api/dataflows/links", adm, {**link, "from_station_code": code, "to_station_code": code2})
        check("a link from the published form is refused here (409)", s == 409, (s, j))
        s, j = call("POST", "/api/dataflows/links", adm, {**link, "from_station_code": code3, "to_station_code": code2})
        check("admin creates a dataflow link", s in (200, 201), (s, j))
        s, j = call("GET", "/api/dataflows/links?flow_code=kv", adm)
        check("link appears in the list", s == 200 and code2 in json.dumps(j), (s, str(j)[:200]))
        s, j = call("DELETE", f"/api/dataflows/links/{code3}/{code2}?flow_code=kv", adm)
        check("admin deletes the link", s in (200, 204), (s, j))

    # A published form keeps its records and cannot be deleted; the form that was never published can.
    s, j = call("DELETE", f"/api/forms/{code}", adm)
    check(f"deleting the published form {code} is refused (409)", s == 409, (s, j))
    for c_ in (code2, code3):
        s, j = call("DELETE", f"/api/forms/{c_}", adm)
        check(f"admin deletes the unpublished form {c_}", s in (200, 204), (s, j))

if has("/api/audit/events"):
    # The entry declaration and the endpoint now agree: only the system administrator reads audit events.
    s, _ = call("GET", "/api/audit/events", tok["aud"])
    check("audit role is refused audit events (403)", s == 403, s)
    s, j = call("GET", "/api/audit/events?limit=200", adm)
    events = j.get("items", j.get("events", [])) if isinstance(j, dict) else []
    # Only the events of this run's form: on a system that was tested before, the events of that run would otherwise
    # stand in for the ones this run must have written.
    actions = {e.get("action") for e in events if isinstance(e, dict) and any(mark in json.dumps(e) for mark in run_marks)}
    check("admin reads audit events (200)", s == 200, (s, str(j)[:200]))
    check("audit events record the form operations performed above", {"forms.create", "forms.schema.save", "forms.publish", "forms.upload"} <= actions, sorted(a for a in actions if a))
    if has("/api/edit/form-records"):
        check("audit events record the record edit", "records.edit" in actions, sorted(a for a in actions if a))

if has("/api/analytics"):
    s, j = call("GET", "/api/analytics/trend?code=no-such-form", adm)
    check("analytics: trend on an unknown form gives 404, not 500", s == 404, (s, str(j)[:200]))
    s, j = call("GET", "/api/analytics/upload-history", adm)
    check("analytics: upload history answers (200)", s == 200, (s, str(j)[:200]))
    s, j = call("GET", "/api/analytics/upload-history/export", adm)
    check("analytics: upload history export answers (200)", s == 200, (s, str(j)[:200]))
    s, _ = call("GET", "/api/analytics/trend", tok["op"])
    check("analytics: operator is denied (403)", s == 403, s)
    s, _ = call("GET", "/api/analytics/trend", tok["aud"])
    check("analytics: audit role may read", s not in (401, 403), s)

if has("/api/logs"):
    s, j = call("GET", "/api/logs/", adm)
    check("logs: list answers (200)", s == 200, (s, str(j)[:200]))
    s, j = call("GET", "/api/logs/?log_type=user_action&limit=200", adm)
    logged = {e.get("action") for e in (j.get("items", []) if isinstance(j, dict) else []) if any(mark in json.dumps(e) for mark in run_marks)}
    check("logs: form operations appear as user actions", {"forms.create", "forms.upload"} <= logged, sorted(a for a in logged if a))
    s, j = call("GET", "/api/logs/summary", adm)
    check("logs: summary answers (200)", s == 200, (s, str(j)[:200]))
    s, _ = call("GET", "/api/logs/", tok["op"])
    check("logs: operator is denied (403)", s == 403, s)
    s, _ = call("GET", "/api/logs/", tok["aud"])
    check("logs: audit role may read (200)", s == 200, s)

if "/api/mod/subscriptions/webhook" in have:
    hook = "/api/mod/subscriptions/webhook"
    body = {"external_subscription_id": "s1", "event": "subscription.updated"}
    s, j = call("POST", hook, body=body)
    check("mod: webhook without secret -> 401", s == 401, (s, j))
    s, j = call("POST", hook, body=body, headers={"X-Mod-Webhook-Secret": "wrong"})
    check("mod: webhook with a wrong secret -> 401", s == 401, (s, j))
    s, j = call("POST", hook, body={}, headers={"X-Mod-Webhook-Secret": "kv-webhook-secret-0123456789-0123"})
    check("mod: right secret reaches the handler (400/422, not 401)", s in (200, 400, 422), (s, j))
    s, j = call("GET", "/api/mod/subscriptions/no-such-id", adm)
    check("mod: unknown subscription gives 404, not 500", s == 404, (s, str(j)[:200]))
    s, j = call("GET", "/api/mod/subscriptions/no-such-id/entitlements", adm)
    check("mod: unknown entitlements give 404, not 500", s == 404, (s, str(j)[:200]))

json.dump({"cfg": cfg, "results": results}, open(f"{OUT}/func.json", "w"), ensure_ascii=False, indent=1)
fails = [r for r in results if not r["ok"]]
print(f"SUMMARY {cfg}: {len(results) - len(fails)}/{len(results)} passed")
sys.exit(1 if fails else 0)
