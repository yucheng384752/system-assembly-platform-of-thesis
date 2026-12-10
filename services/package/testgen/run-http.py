"""HTTP executor of the generated integration tests (D260 stage 3).

Runs the `http` cases of a composer-test-plan against a deployed system and writes a result file that
`node services/package/testgen/index.mjs run-static --http-result` merges into the report. Standard library only.

    python run-http.py --plan plan.json --base http://127.0.0.1:8080 --out http-result.json

Credentials come from the environment, never from the command line and never into the result file:
    COMPOSER_TEST_TOKEN                          a ready bearer token, or
    COMPOSER_TEST_USER and COMPOSER_TEST_PASSWORD  an account that is already past its forced password change.
Without either, the CSV cases are skipped (and listed with the reason); the no-token cases need no credential.

Exit codes: 0 every http case ran and passed; 1 a case failed; 2 usage or input error (including a system that never
became ready); 3 incomplete (nothing failed, but a case was skipped and is listed with its reason).
"""
import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

RESULT_FORMAT = "composer-http-result"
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
        with urllib.request.urlopen(request, timeout=timeout) as response:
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


def error_rows(body):
    """The row numbers an import refusal names, from {"detail": {"errors": [{"row": n, ...}]}}; empty when the body has another shape."""
    try:
        errors = json.loads(body).get("detail", {}).get("errors", [])
    except (ValueError, AttributeError):
        return []
    return [entry["row"] for entry in errors if isinstance(entry, dict) and isinstance(entry.get("row"), int)] if isinstance(errors, list) else []


def run_no_token(case, base):
    expect = case["expect"]
    path = fill_path(expect["path"])
    status, body = call(base, expect["method"], path)
    ok = status == expect["status"]
    return {"status": "pass" if ok else "fail", "detail": "" if ok else f"{expect['method']} {path} without credential: expected {expect['status']}, got {status} {body[:120].decode('utf-8', 'replace')}"}


def run_csv(case, base, token, definitions, scopes):
    """One synthetic CSV through the upload route's check-only mode (dry_run: judged by the same code as an upload, nothing written).
    An accept case must answer 200. A reject case must answer the planned status, name the planned row, and mention the planned field
    (its key or its column name in the delivered definition): the three are reported separately."""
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
    if expect["outcome"] == "accept":
        return {"status": "pass" if status == 200 else "fail", "detail": "" if status == 200 else f"expected 200, got {status} {text[:160]}"}
    problems = []
    if status != expect["status"]:
        problems.append(f"status expected {expect['status']}, got {status}")
    if expect["row"] not in error_rows(body):
        problems.append(f"row {expect['row']} is not named")
    names = [expect["field"], definitions.get(code, {}).get(expect["field"])]
    if not any(name and name in text for name in names):
        problems.append(f"field {expect['field']} is not mentioned")
    return {"status": "fail" if problems else "pass", "detail": "; ".join(problems) + (f" :: {text[:160]}" if problems else "")}


def column_names(plan):
    """code -> {field key -> column name} from the plan's form-definition cases, so a refusal that names the column still names the field."""
    out = {}
    for case in plan["cases"]:
        expect = case["expect"]
        if expect.get("kind") == "form-definition":
            definition = expect["definition"]
            out[expect["code"]] = {field["fieldKey"]: field["sourceName"] for field in (definition.get("recordFields") or []) + (definition.get("itemFields") or [])}
    return out


def run_plan(plan, plan_sha256, base, env, ready_timeout):
    """Run every http case. Returns the result document, or None when the system never became ready."""
    if not wait_ready(base, ready_timeout):
        return None
    token, why = get_token(base, env)
    definitions = column_names(plan)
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
    return {"format": RESULT_FORMAT, "version": 1, "planSha256": plan_sha256, "results": results, "summary": counts}


def main(argv, env, out=print):
    parser = argparse.ArgumentParser(prog="run-http.py")
    parser.add_argument("--plan", required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--out", required=True)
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
    document = run_plan(plan, hashlib.sha256(raw).hexdigest(), given.base.rstrip("/"), env, given.ready_timeout)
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
