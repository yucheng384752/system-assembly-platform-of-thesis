"""What an upgrade must keep and what it must bring, read from a system installed by the engine (D213).

Runs on the machine that hosts the system, with Python 3 and passwordless sudo (the engine's state, the install
directory's environment file and Docker are root's). Standard library only; all data is synthetic.

usage: python3 upgrade_e2e.py seed                 once after the installation: a form, records, items, a link
       python3 upgrade_e2e.py snapshot <file>      everything that must not change, as JSON
       python3 upgrade_e2e.py same <a> <b>         PASS/FAIL per part; the parts named in ALLOWED_TO_DIFFER are skipped
       python3 upgrade_e2e.py new                  what only the next version has
       python3 upgrade_e2e.py old                  that the next version's additions are NOT there
       python3 upgrade_e2e.py watch <file>         one line per half second: time and whether /healthz answered 200
"""
import hashlib
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

U = Path.home() / "upg"
ID = "upg"
PORT = os.environ.get("UPG_PORT", "18090")
BASE = "http://127.0.0.1:" + PORT
ADMIN = U / "out/admin-now.json"
REPUBLISHED = ("form_tables", "schema_versions", "station_schemas")
failed = []


def check(name, ok, detail=""):
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  :: " + str(detail)[:500]), flush=True)
    if not ok:
        failed.append(name)
    return bool(ok)


def call(method, path, token=None, body=None, files=None):
    headers = {"Authorization": "Bearer " + token} if token else {}
    data = None
    if body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    elif files is not None:
        boundary = "upg" + secrets.token_hex(12)
        parts = [("--%s\r\nContent-Disposition: form-data; name=\"%s\"; filename=\"%s\"\r\nContent-Type: text/csv\r\n\r\n" % (boundary, name, filename)).encode()
                 + content + b"\r\n" for name, (filename, content) in files.items()]
        data, headers["Content-Type"] = b"".join(parts) + ("--%s--\r\n" % boundary).encode(), "multipart/form-data; boundary=" + boundary
    request = urllib.request.Request(BASE + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, raw = error.code, error.read()
    except (urllib.error.URLError, OSError) as error:
        return -1, str(error)
    text = raw.decode("utf-8", errors="replace")
    try:
        return status, json.loads(text)
    except ValueError:
        return status, text


def sudo(*args, data=None):
    return subprocess.run(["sudo", "-n", *args], input=data, capture_output=True, check=False)


def state():
    return json.loads(sudo("cat", "/var/lib/%s/install/state.json" % ID).stdout)


def project():
    return ID + "-" + state()["installId"]


def sql(statement):
    container = project() + "-postgres-1"
    result = sudo("docker", "exec", container, "sh", "-c", 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -AtF "|" -c "$0"', statement)
    if result.returncode:
        raise SystemExit("psql failed: " + result.stderr.decode()[:300])
    return result.stdout.decode().splitlines()


def admin_token():
    account = json.loads(ADMIN.read_text())
    status, body = call("POST", "/api/auth/login", body={"username": account["username"], "password": account["password"]})
    if status != 200:
        raise SystemExit("the administrator cannot sign in: %s %s" % (status, str(body)[:200]))
    return body["access_token"]


def seed():
    first = json.loads((U / "out/admin.json").read_text())
    status, body = call("POST", "/api/auth/login", body={"username": first["username"], "password": first["password"]})
    check("the administrator signs in and must change the password", status == 200 and body.get("must_change_password") is True, (status, body))
    password = secrets.token_urlsafe(18)
    status, changed = call("POST", "/api/auth/change-password", body["access_token"],
                           body={"current_password": first["password"], "new_password": password})
    check("the password is changed", status == 200, (status, changed))
    fd = os.open(ADMIN, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as stream:
        json.dump({"username": first["username"], "password": password}, stream)
    token = admin_token()
    status, reason = call("POST", "/api/edit/reasons", token, body={"code": "upg-check", "label": "輸入錯誤"})
    check("an edit reason exists", status in (200, 201), (status, reason))
    status, form = call("POST", "/api/forms", token, body={"code": "UPGQC", "name": "升級檢查"})
    check("a form is created", status == 201, (status, form))
    fields = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
              {"name": "qty", "type": "integer", "sourceName": "數量"}]
    status, saved = call("PUT", "/api/forms/UPGQC/schema", token, body={"fields": fields, "reason_id": reason.get("id")})
    check("its fields are saved", status == 200, (status, saved))
    status, done = call("POST", "/api/forms/UPGQC/publish", token)
    check("it is published", status == 200, (status, done))
    rows = "批號,數量\n" + "".join("UPG-%03d,%d\n" % (n, n * 3) for n in range(1, 41))
    status, up = call("POST", "/api/forms/UPGQC/upload", token, files={"file": ("quality.csv", rows.encode("utf-8"))})
    check("forty records are uploaded", status == 200 and up.get("imported") == 40, (status, up))
    p2 = ("lot_no,winder_number,production_date,trace_lot_no,sheet_width,thickness1,thickness2,appearance,rough_edge,slitting_result\n"
          "UPG-001,1,20261107,T-1-1,120.1,0.31,0.32,1,0,1\nUPG-002,1,20261107,T-2-1,119.8,0.30,0.31,1,0,1\nUPG-001,1,20261108,T-1-2,120.2,0.30,0.33,1,0,1\n")
    status, up = call("POST", "/api/forms/P2/upload", token, files={"file": ("p2.csv", p2.encode("utf-8"))})
    check("the form the Kit ships takes three rows as two records with items", status == 200 and up.get("imported") == 3, (status, up))
    forms = {f["code"]: f for f in call("GET", "/api/forms", token)[1]}
    status, link = call("POST", "/api/form-links", token, body={"from_station_id": forms["UPGQC"]["id"], "to_station_id": forms["P2"]["id"],
                                                                "flow_code": "upg-check", "rules": [{"from": "field_1", "to": "lot_no_raw"}]})
    check("a link between the two forms is set up", status == 201, (status, link))
    records = call("GET", "/api/form-records/%s?limit=500&sort=field_1" % forms["UPGQC"]["id"], token)[1]["records"]
    status, edited = call("PATCH", "/api/edit/form-records/%s/%s" % (forms["UPGQC"]["id"], records[0]["id"]), token,
                          body={"reason_id": reason.get("id"), "changes": {"field_2": "999"}})
    check("a record is edited, which leaves a history entry", status == 200, (status, edited))


def snapshot(path):
    token = admin_token()
    forms = sorted(call("GET", "/api/forms", token)[1], key=lambda f: f["code"])
    by_code = {f["code"]: f for f in forms}
    api = {"forms": [(f["code"], f["id"]) for f in forms], "records": {}, "items": {}}
    for code in ("UPGQC", "P2"):
        status, body = call("GET", "/api/form-records/%s?limit=500" % by_code[code]["id"], token)
        records = sorted(body["records"], key=lambda r: r["id"])
        # Read through the API as a client would; a record's values are what must survive.
        api["records"][code] = [(r["id"], r["scope_code"], r["schema_version_id"], r["values"], r["extras"], r["created_at"]) for r in records]
        if by_code[code].get("has_items"):
            api["items"][code] = {r["id"]: [(i["row_no"], {k: v for k, v in i["values"].items() if k != "upgrade_note"}, i["extras"])
                                           for i in call("GET", "/api/form-records/%s/%s/items" % (by_code[code]["id"], r["id"]), token)[1]["items"]]
                                  for r in records}
    links = call("GET", "/api/form-links", token)[1]
    api["links"] = sorted((l["id"], l["from_station_id"], l["to_station_id"], l["flow_code"], json.dumps(l["rules"], sort_keys=True)) for l in links)
    first = api["records"]["UPGQC"][0][0]
    api["across"] = sorted(r["id"] for r in call("GET", "/api/form-links/%s/records/%s" % (links[0]["id"], first), token)[1]["records"]) if links else None
    tables = sorted(sql("select tablename from pg_tables where schemaname = 'public'"))
    rows = {}
    for table in tables:
        if table in ("kit_schema_versions", "upgrade_probes", "ep_failed_attempts"):
            continue
        columns = [c for c in sql("select column_name from information_schema.columns where table_schema = 'public' and table_name = '%s' order by ordinal_position" % table)
                   if (table, c) not in (("form_links", "note"), ("ep_users", "last_login_at"), ("ep_users", "updated_at"))
                   and not c.startswith("f_upgrade_note")]
        text = "\n".join(sql('select row_to_json(t)::text from (select %s from "%s") t order by 1' % (", ".join('"%s"' % c for c in columns), table)))
        rows[table] = (len(text.splitlines()) if text else 0, hashlib.sha256(text.encode()).hexdigest())
    now = state()
    containers = {}
    for name in ("postgres", "guard", "backend", "proxy"):
        out = sudo("docker", "inspect", "-f", "{{.Image}} {{.State.Status}} {{index .Config.Labels \"com.docker.compose.project.working_dir\"}}",
                   "%s-%s-1" % (project(), name)).stdout.decode().split()
        containers[name] = out
    document = {"api": api, "tables": tables, "rows": rows,
                "versions": sorted(sql("select version_num from kit_schema_versions")),
                "installed": (now.get("current") or {}).get("systemVersion", "1.0.0"),
                "installDir": (now.get("current") or {}).get("installDir"),
                "containers": containers,
                "volumes": sorted(sudo("docker", "volume", "ls", "-q", "--filter", "name=" + project()).stdout.decode().split()),
                "license": call("GET", "/api/license/status")[1],
                "healthz": call("GET", "/healthz"),
                "entryPointsSha256": hashlib.sha256(sudo("docker", "exec", project() + "-backend-1", "cat", "/system/permissions/entry_points.json").stdout).hexdigest(),
                "directories": sorted(p for p in sudo("sh", "-c", "ls -d /opt/%s-*" % ID).stdout.decode().split())}
    Path(path).write_text(json.dumps(document, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")
    print("snapshot: %d tables, %d rows in all, installed %s" % (len(tables), sum(n for n, _ in rows.values()), document["installed"]))


def same(a, b, restored):
    one, two = (json.loads(Path(p).read_text(encoding="utf-8")) for p in (a, b))
    check("every record, item and link read through the API is the same", one["api"] == two["api"],
          [k for k in one["api"] if one["api"][k] != two["api"][k]])
    changed = sorted(t for t in one["rows"] if one["rows"][t] != two["rows"].get(t))
    if not restored:
        # The next version adds a field to the form the Kit ships, so that form gets one more version: one more row in
        # the two version tables, and its entry in form_tables now names the new version. Nothing else may differ.
        grown = {t: (one["rows"][t][0], two["rows"][t][0]) for t in REPUBLISHED}
        check("the shipped form got exactly one more version", grown == {"form_tables": (grown["form_tables"][0],) * 2,
              "schema_versions": (grown["schema_versions"][0], grown["schema_versions"][0] + 1),
              "station_schemas": (grown["station_schemas"][0], grown["station_schemas"][0] + 1)}, grown)
        changed = [t for t in changed if t not in REPUBLISHED]
    check("every row of every %stable that existed before is the same (%d tables)" % ("" if restored else "other ", len(one["rows"]) - (0 if restored else len(REPUBLISHED))),
          not changed, changed)
    check("the data volumes are the same ones", one["volumes"] == two["volumes"], (one["volumes"], two["volumes"]))
    check("the license is valid and the hardware matches", two["license"].get("valid") is True and two["license"]["hardware"]["status"] == "match", two["license"])
    check("/healthz answers 200", two["healthz"][0] == 200, two["healthz"])
    if restored:
        for part in ("tables", "versions", "installed", "containers", "entryPointsSha256", "directories", "installDir"):
            check("after going back, unchanged: " + part, one[part] == two[part], (one[part], two[part]))
    else:
        check("the schema versions moved forward", one["versions"] != two["versions"], two["versions"])
        check("the backend runs another image from another directory",
              one["containers"]["backend"][0] != two["containers"]["backend"][0] and one["containers"]["backend"][2] != two["containers"]["backend"][2], two["containers"])
        check("the old install directory is still there next to the new one", set(one["directories"]) < set(two["directories"]), two["directories"])
        check("the entry directory in the volume is the new one", one["entryPointsSha256"] != two["entryPointsSha256"])


def new_things(expected):
    token = admin_token()
    status, body = call("GET", "/api/form-links/upgrade-probe", token)
    if expected:
        check("the new route answers and reads the new column and table", (status, body) == (200, {"links": 1, "notes": [], "probes": 0}), (status, body))
    else:
        check("the new route is not there", status in (403, 404, 405), (status, body))
    columns = sql("select column_name from information_schema.columns where table_name = 'form_links' and column_name = 'note'")
    check("form_links.note " + ("exists" if expected else "does not exist"), bool(columns) is expected, columns)
    tables = sql("select tablename from pg_tables where tablename = 'upgrade_probes'")
    check("upgrade_probes " + ("exists" if expected else "does not exist"), bool(tables) is expected, tables)
    p2 = next(f for f in call("GET", "/api/forms", token)[1] if f["code"] == "P2")
    has = any(field.get("fieldKey") == "upgrade_note" for field in p2.get("item_fields", []))
    check("the shipped form " + ("has" if expected else "does not have") + " the new item field", has is expected, [f.get("fieldKey") for f in p2.get("item_fields", [])])
    if expected:
        records = call("GET", "/api/form-records/%s?limit=5" % p2["id"], token)[1]["records"]
        items = call("GET", "/api/form-records/%s/%s/items" % (p2["id"], records[0]["id"]), token)[1]["items"]
        check("an old item reads the new field as empty", all(item["values"].get("upgrade_note") is None for item in items) and "upgrade_note" in items[0]["values"], items[:1])
        status, up = call("POST", "/api/forms/UPGQC/upload", token, files={"file": ("more.csv", ("批號,數量\nUPG-N%s,1\n" % secrets.token_hex(3)).encode("utf-8"))})
        check("work goes on: a new record is uploaded", status == 200 and up.get("imported") == 1, (status, up))


def watch(path):
    with open(path, "w", encoding="utf-8") as stream:
        while True:
            started = time.time()
            status, _ = call("GET", "/healthz")
            stream.write("%.2f %s\n" % (started, status))
            stream.flush()
            time.sleep(max(0.0, 0.5 - (time.time() - started)))


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "seed":
        seed()
    elif command == "snapshot":
        snapshot(sys.argv[2])
    elif command == "same":
        same(sys.argv[2], sys.argv[3], restored=len(sys.argv) > 4 and sys.argv[4] == "restored")
    elif command in ("new", "old"):
        new_things(command == "new")
    elif command == "watch":
        watch(sys.argv[2])
    else:
        raise SystemExit(__doc__)
    print("%d failed" % len(failed))
    sys.exit(1 if failed else 0)
