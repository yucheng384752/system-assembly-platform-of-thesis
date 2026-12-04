"""D245 measurement, test machine: saves a draft of one form as a person on site would (one label changed), so that a patch
meets a form changed on site. It imports upgrade_e2e.py of services/package/e2e/upgrade (PYTHONPATH). Synthetic data only.
usage: site_change.py <form code> [publish]     exit code 0 only when the draft was saved and, with publish, published"""
import json
import sys

import upgrade_e2e as e

CODE = sys.argv[1]
token = e.admin_token()
form = next(x for x in e.call("GET", "/api/forms", token)[1] if x.get("code") == CODE)
reason = next(r["id"] for r in e.call("GET", "/api/edit/reasons", token)[1] if r["code"] == "upg-check")
keys = set(form.get("unique_key_fields") or [])
source = (form.get("in_use") or {}).get("fields") or form["fields"]
fields = [{"name": x.get("name") or x["label"], "fieldKey": x["fieldKey"], "type": x["type"], "required": x["required"],
           "sourceName": x.get("sourceName") or x["label"], "label": x["label"],
           "is_key": bool(x.get("is_key")) or x["fieldKey"] in keys} for x in source]
fields[-1]["label"] = fields[-1]["label"] + "（現場改）"
status, body = e.call("PUT", "/api/forms/" + CODE + "/schema", token, body={"fields": fields, "reason_id": reason})
print("save", status, json.dumps(body, ensure_ascii=False)[:240] if status != 200 else "")
saved = status == 200
if saved and "publish" in sys.argv:
    status, body = e.call("POST", "/api/forms/" + CODE + "/publish", token)
    print("publish", status, json.dumps(body, ensure_ascii=False)[:240])
    saved = status == 200
print(e.sql("select v.version, v.status, v.created_by from station_schemas v join stations s on s.id=v.station_id "
            "where s.code='" + CODE + "' order by 1"))
sys.exit(0 if saved else 1)
