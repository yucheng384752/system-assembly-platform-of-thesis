"""HTTP executor of the generated integration tests (D260 stage 3).

Runs the `http` cases of a composer-test-plan against a deployed system and writes a result file that
`node services/package/testgen/index.mjs run-static --http-result` merges into the report. Standard library only.

    python run-http.py --plan plan.json --base http://127.0.0.1:8080 --system-sha256 <hash> --out http-result.json

Credentials come from the environment, never from the command line and never into the result file:
    COMPOSER_TEST_TOKEN                          a ready bearer token, or
    COMPOSER_TEST_USER and COMPOSER_TEST_PASSWORD  an account that is already past its forced password change.
Without either, the CSV cases are skipped (and listed with the reason); the no-token cases need no credential.

Exit codes: 0 every http case ran and passed; 1 a case failed; 2 usage or input error (including a system that never
became ready); 3 incomplete (nothing failed, but a case was skipped and is listed with its reason).
"""
import argparse
import csv
import datetime
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid

RESULT_FORMAT = "composer-http-result"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A 3xx answer is the answer: it is judged by its own status code, never followed to some other route."""

    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)
NIL_UUID = "00000000-0000-0000-0000-000000000000"
FILL_TEXT = "testgen"


def fill_path(path):
    """Fill the path parameters of a contrast route: a parameter whose name ends in `id` takes a nil UUID, any other the text `testgen`.
    The system must answer 401 before it looks at the parameter, so the value never has to exist."""
    out, i = [], 0
    while i < len(path):
        if path[i] == "{":
            end = path.index("}", i)
            name = path[i + 1:end]
            out.append(NIL_UUID if name.lower().endswith("id") else FILL_TEXT)
            i = end + 1
        else:
            out.append(path[i])
            i += 1
    return "".join(out)


def call(base, method, path, token=None, body=None, content_type=None, timeout=60):
    """One request; returns (status, body bytes). A network failure is status -1, never an exception, so it fails the case instead of the run."""
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if content_type:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(base + path, method=method, headers=headers, data=body)
    try:
        with OPENER.open(request, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
    except Exception as error:  # noqa: BLE001 - any transport failure is a failed case
        return -1, str(error).encode()


def multipart(fields, file_name, file_bytes):
    boundary = "tg" + uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode() for name, value in fields.items()]
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{file_name}"\r\nContent-Type: text/csv\r\n\r\n'.encode() + file_bytes + b"\r\n")
    return b"".join(parts) + f"--{boundary}--\r\n".encode(), "multipart/form-data; boundary=" + boundary


def wait_ready(base, timeout, interval=2.0, clock=time.monotonic, sleep=time.sleep):
    """GET /healthz until it answers 200: a stack that is still starting answers 503, and that is not a verdict about the system."""
    deadline = clock() + timeout
    while True:
        status, _ = call(base, "GET", "/healthz", timeout=10)
        if status == 200:
            return True
        if clock() >= deadline:
            return False
        sleep(interval)


def get_token(base, env):
    """A token from the environment, or by logging in with the account the environment names. None when no credential is given or the login fails."""
    if env.get("COMPOSER_TEST_TOKEN"):
        return env["COMPOSER_TEST_TOKEN"], ""
    user, password = env.get("COMPOSER_TEST_USER"), env.get("COMPOSER_TEST_PASSWORD")
    if not user or not password:
        return None, "no credential in the environment (COMPOSER_TEST_TOKEN, or COMPOSER_TEST_USER and COMPOSER_TEST_PASSWORD)"
    status, body = call(base, "POST", "/api/auth/login", body=json.dumps({"username": user, "password": password}).encode(), content_type="application/json")
    try:
        token = json.loads(body).get("access_token") if status == 200 else None
    except (ValueError, AttributeError):
        token = None
    return (token, "") if token else (None, f"login answered {status} without a token")


def scope_of(base, token, code):
    """The upload scope to name: the first one the form lists, None when the list is empty or has a shape this executor does not read."""
    status, body = call(base, "GET", f"/api/forms/{code}/upload-scopes", token)
    try:
        listed = json.loads(body) if status == 200 else []
    except ValueError:
        return None
    # The real system answers {"scopes": ["default", ...]} (found on the test machine); a bare list is read too.
    if isinstance(listed, dict):
        listed = listed.get("scopes")
    first = listed[0] if isinstance(listed, list) and listed else None
    if isinstance(first, dict):
        return next((first[key] for key in ("code", "scope_code", "id") if isinstance(first.get(key), str)), None)
    return first if isinstance(first, str) else None


def errors_at(body, row):
    """What the refusal says about one row: the texts of the entries of {"detail": {"errors": [{"row": n, "errors": [...]}]}} whose row is `row`.
    None when the body has another shape or no entry names that row."""
    try:
        errors = json.loads(body).get("detail", {}).get("errors", [])
    except (ValueError, AttributeError):
        return None
    if not isinstance(errors, list):
        return None
    found = [entry for entry in errors if isinstance(entry, dict) and entry.get("row") == row]
    return json.dumps([entry.get("errors") for entry in found], ensure_ascii=False) if found else None


def run_no_token(case, base):
    expect = case["expect"]
    path = fill_path(expect["path"])
    status, body = call(base, expect["method"], path)
    ok = status == expect["status"]
    return {"status": "pass" if ok else "fail", "detail": "" if ok else f"{expect['method']} {path} without credential: expected {expect['status']}, got {status} {body[:120].decode('utf-8', 'replace')}"}


def expected_records(csv_text, definition):
    """How many records the file makes: its rows, or for a form whose records carry items the distinct values of the record key columns."""
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    if not definition or not definition["items"]:
        return len(rows)
    names = [definition["columns"].get(key, key) for key in definition["keys"]]
    return len({tuple(row.get(name) for name in names) for row in rows})


def run_csv(case, base, token, definitions, scopes):
    """One synthetic CSV through the upload route's check-only mode (dry_run: judged by the same code as an upload, nothing written).
    An accept case must answer 200, report as many records as the file makes (item forms count records, not rows) and leave
    `stored_only` empty. A reject case must answer the planned status and, as its `reports` say, name the planned row and (only if the
    declaration lists `field`) mention the planned field in the errors of that row (its key or its column name in the delivered
    definition): the parts are reported separately.
    This proves the judgement only: it proves nothing about what a real submit writes."""
    expect = case["expect"]
    code = expect["formCode"]
    if code not in scopes:
        scopes[code] = scope_of(base, token, code)
    fields = {"dry_run": "true"}
    if scopes[code]:
        fields["scope_code"] = scopes[code]
    payload, content_type = multipart(fields, f"{code}.csv", expect["csv"].encode("utf-8"))
    status, body = call(base, "POST", f"/api/forms/{code}/upload", token, payload, content_type)
    text = body.decode("utf-8", "replace")
    definition = definitions.get(code)
    problems = []
    if expect["outcome"] == "accept":
        if status != 200:
            problems.append(f"expected 200, got {status}")
        else:
            try:
                answer = json.loads(body)
            except ValueError:
                answer = None
            answer = answer if isinstance(answer, dict) else {}
            want = expected_records(expect["csv"], definition)
            if answer.get("imported_records") != want:
                problems.append(f"imported_records expected {want}, got {answer.get('imported_records')}")
            if "stored_only" not in answer or answer["stored_only"]:
                problems.append(f"stored_only is not empty: {str(answer.get('stored_only', 'missing'))[:80]}")
    else:
        # What a refusal must report comes from the case (`reports`, declared in the registry, D262): the row, and only where the
        # declaration says so the field. A case without it is a plan this executor cannot judge, so it fails instead of guessing.
        reports = expect.get("reports")
        if not isinstance(reports, list) or not reports:
            problems.append("the plan case declares no reports; regenerate the plan")
        elif "field" in reports and "row" not in reports:
            problems.append("the plan case reports a field without a row, so there is no row to look in")
        else:
            if status != expect["status"]:
                problems.append(f"status expected {expect['status']}, got {status}")
            said = errors_at(body, expect["row"]) if "row" in reports else None
            if "row" in reports and said is None:
                problems.append(f"row {expect['row']} is not named")
            elif "field" in reports:
                names = [expect["field"], (definition or {}).get("columns", {}).get(expect["field"])]
                if not any(name and name in said for name in names):
                    problems.append(f"field {expect['field']} is not mentioned for row {expect['row']}")
    return {"status": "fail" if problems else "pass", "detail": "; ".join(problems) + (f" :: {text[:160]}" if problems else "")}


def definitions_of(plan):
    """code -> {columns: field key -> column name, keys: the record key field keys, items: whether records carry items}, from the plan's
    form-definition cases, so a refusal that names the column still names the field and an item form is counted by records."""
    out = {}
    for case in plan["cases"]:
        expect = case["expect"]
        if expect.get("kind") == "form-definition":
            definition = expect["definition"]
            fields = (definition.get("recordFields") or []) + (definition.get("itemFields") or [])
            out[expect["code"]] = {"columns": {field["fieldKey"]: field["sourceName"] for field in fields},
                                   "keys": definition.get("uniqueKeyFields") or [], "items": bool(definition.get("itemFields"))}
    return out


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def run_plan(plan, plan_sha256, system_sha256, base, env, ready_timeout, stamp=now):
    """Run every http case. Returns the result document, or None when the system never became ready."""
    if not wait_ready(base, ready_timeout):
        return None
    started = stamp()
    token, why = get_token(base, env)
    definitions = definitions_of(plan)
    scopes = {}
    results = []
    for case in plan["cases"]:
        if case["layer"] != "http":
            continue
        kind = case["expect"]["kind"]
        if kind == "no-token":
            outcome = run_no_token(case, base)
        elif kind == "csv-import" and token:
            outcome = run_csv(case, base, token, definitions, scopes)
        elif kind == "csv-import":
            outcome = {"status": "skipped", "detail": why}
        else:
            outcome = {"status": "skipped", "detail": f"unknown http case kind {kind}"}
        results.append({"id": case["id"], "item": case["item"], **outcome})
    counts = {name: sum(1 for entry in results if entry["status"] == name) for name in ("pass", "fail", "skipped")}
    return {"format": RESULT_FORMAT, "version": 1, "planSha256": plan_sha256, "systemSha256": system_sha256, "base": base,
            "startedAt": started, "finishedAt": stamp(), "results": results, "summary": counts}


def main(argv, env, out=print):
    parser = argparse.ArgumentParser(prog="run-http.py")
    parser.add_argument("--plan", required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--system-sha256", required=True, help="sha256 of the system tree the plan was made for (index.mjs tree-hash --system <dir>); recorded, and checked by run-static")
    parser.add_argument("--ready-timeout", type=float, default=120.0)
    try:
        given = parser.parse_args(argv)
    except SystemExit:
        return 2
    try:
        with open(given.plan, "rb") as handle:
            raw = handle.read()
        plan = json.loads(raw)
        if not isinstance(plan.get("cases"), list):
            raise ValueError("the plan has no cases list")
    except (OSError, ValueError, AttributeError) as error:
        out(f"cannot read the plan: {error}")
        return 2
    if not re.fullmatch(r"[0-9a-f]{64}", given.system_sha256):
        out("--system-sha256 must be 64 lower-case hex digits")
        return 2
    document = run_plan(plan, hashlib.sha256(raw).hexdigest(), given.system_sha256, given.base.rstrip("/"), env, given.ready_timeout)
    if document is None:
        out(f"the system at {given.base} did not answer 200 on /healthz within {given.ready_timeout:g} s: nothing was run")
        return 2
    with open(given.out, "w", encoding="utf-8") as handle:
        json.dump(document, handle, ensure_ascii=False, indent=1)
    for entry in document["results"]:
        if entry["status"] != "pass":
            out(f"{entry['status'].upper()} {entry['id']}: {entry['detail']}")
    summary = document["summary"]
    out(f"http cases {len(document['results'])}: pass {summary['pass']}, fail {summary['fail']}, skipped {summary['skipped']}")
    return 1 if summary["fail"] else 3 if summary["skipped"] else 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main(sys.argv[1:], os.environ))
