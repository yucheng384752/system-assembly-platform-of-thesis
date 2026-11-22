"""Checks around an upgrade that upgrade_e2e.py does not make: a large table, and writes that arrive while it runs.

Runs beside upgrade_e2e.py on the machine that hosts the system (same requirements); all data is synthetic.

usage: python3 upgrade_extra.py forms                 the two forms these checks write to (once, on the released version)
       python3 upgrade_extra.py bulk <records>        uploads records to UPGBIG until it has that many, in files of 10000 rows
       python3 upgrade_extra.py sizes                 rows of the two forms and the size of the database
       python3 upgrade_extra.py writer <log> <stop>   one record every 0.3 s to UPGW until the file <stop> exists
       python3 upgrade_extra.py written <log>         every write that was answered 200 is there, once; no other is
"""
import json
import os
import sys
import time

import upgrade_e2e as e

CHUNK = 10000
NOTE = "synthetic row for the upgrade check " + "x" * 60


def make_form(token, code, name, reason):
    status, form = e.call("POST", "/api/forms", token, body={"code": code, "name": name})
    e.check("the form %s is created" % code, status == 201, (status, form))
    fields = [{"name": "lot", "type": "string", "is_key": True, "required": True, "sourceName": "批號"},
              {"name": "qty", "type": "integer", "sourceName": "數量"},
              {"name": "note", "type": "string", "sourceName": "備註"}]
    status, saved = e.call("PUT", "/api/forms/%s/schema" % code, token, body={"fields": fields, "reason_id": reason})
    e.check("its fields are saved", status == 200, (status, saved))
    status, done = e.call("POST", "/api/forms/%s/publish" % code, token)
    e.check("it is published", status == 200, (status, done))


def forms():
    token = e.admin_token()
    reasons = e.call("GET", "/api/edit/reasons", token)[1]
    reason = next(r["id"] for r in reasons if r["code"] == "upg-check")
    make_form(token, "UPGBIG", "升級檢查（大量）", reason)
    make_form(token, "UPGW", "升級檢查（寫入中）", reason)


def bulk(total):
    token = e.admin_token()
    done, started = int(e.sql('select count(*) from "%s"' % table_of("UPGBIG"))[0]), time.time()   # goes on from what is there
    while done < total:
        count = min(CHUNK, total - done)
        rows = "批號,數量,備註\n" + "".join("BIG-%07d,%d,%s\n" % (done + n, n % 97, NOTE) for n in range(1, count + 1))
        began = time.time()
        status, up = e.call("POST", "/api/forms/UPGBIG/upload", token, files={"file": ("big.csv", rows.encode("utf-8"))})
        ok = status == 200 and up.get("imported") == count
        print("file of %d rows: %s in %.1f s" % (count, "imported" if ok else "FAILED %s %s" % (status, str(up)[:300]), time.time() - began), flush=True)
        if not ok:
            e.failed.append("bulk upload")
            return
        done += count
        if time.time() - started > 3000:   # the token of a long run
            token, started = e.admin_token(), time.time()
    e.check("UPGBIG has %d records" % total, done == total)


def table_of(code):
    return e.sql("select t.record_table from form_tables t join stations s on s.id = t.station_id where s.code = '%s'" % code)[0]


def sizes():
    for code in ("UPGBIG", "UPGW"):
        print(code, "rows", e.sql('select count(*) from "%s"' % table_of(code))[0])
    print("database", e.sql("select pg_size_pretty(pg_database_size(current_database()))")[0])


def writer(log, stop):
    token, renewed, n = e.admin_token(), time.time(), 0
    run = "%x" % int(time.time())
    with open(log, "a", encoding="utf-8") as out:
        while not os.path.exists(stop):
            n += 1
            lot = "W%s-%05d" % (run, n)
            began = time.time()
            status, up = e.call("POST", "/api/forms/UPGW/upload", token, files={"file": ("w.csv", ("批號,數量,備註\n%s,%d,w\n" % (lot, n)).encode("utf-8"))})
            imported = up.get("imported") if isinstance(up, dict) else None
            out.write(json.dumps({"t": round(began, 2), "lot": lot, "status": status, "imported": imported, "took": round(time.time() - began, 2),
                                  "body": None if status == 200 else str(up)[:160]}, ensure_ascii=False) + "\n")
            out.flush()
            if status == 401 and time.time() - renewed > 2:
                # A new version signs tokens with the same key, so this is not expected; sign in again and say so.
                try:
                    token, renewed = e.admin_token(), time.time()
                except SystemExit:
                    pass
            time.sleep(0.3)


def written(log):
    rows = [json.loads(line) for line in open(log, encoding="utf-8")]
    answered = {r["lot"] for r in rows if r["status"] == 200 and r["imported"] == 1}
    refused = {r["lot"] for r in rows} - answered
    table = table_of("UPGW")
    there = e.sql('select f_field_1, count(*) from "%s" group by 1' % table)
    counts = {line.split("|")[0]: int(line.split("|")[1]) for line in there}
    codes = {}
    for r in rows:
        codes[r["status"]] = codes.get(r["status"], 0) + 1
    print("writes sent %d, answered 200 %d, other answers %s" % (len(rows), len(answered), {k: v for k, v in sorted(codes.items()) if k != 200}))
    failing = [r for r in rows if r["status"] != 200]
    if failing:
        print("first not answered 200 at %.1f, last at %.1f; examples: %s" % (failing[0]["t"], failing[-1]["t"], [(r["status"], r["body"]) for r in failing[:3]]))
    missing = sorted(answered - set(counts))
    e.check("every write the system answered 200 is in the table after the upgrade (%d)" % len(answered), not missing, missing[:10])
    twice = sorted(lot for lot, count in counts.items() if count != 1)
    e.check("no record is there twice", not twice, twice[:10])
    partial = sorted(refused & set(counts))
    # A write that was cut off may have been stored although its answer never arrived; that is a record the sender
    # believes is missing, so it is reported, not hidden.
    e.check("no write that was not answered 200 left a record", not partial, partial[:10])


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "forms":
        forms()
    elif command == "bulk":
        bulk(int(sys.argv[2]))
    elif command == "sizes":
        sizes()
    elif command == "writer":
        writer(sys.argv[2], sys.argv[3])
    elif command == "written":
        written(sys.argv[2])
    else:
        raise SystemExit(__doc__)
    sys.exit(1 if e.failed else 0)
