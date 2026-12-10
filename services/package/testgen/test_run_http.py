"""Tests of run-http.py against a fake system on a local port (standard library only).

    python -m unittest services/package/testgen/test_run_http.py          (from the repository root)

The fake system answers like the real one in the three ways the executor depends on: a bare request to a public route is let
through (GET 200, POST 422 for the missing body), a request without a token to any other route is 401, and the upload route in
check-only mode names the refused row in {"detail": {"errors": [{"row": n, "errors": [...]}]}}.
"""
import importlib.util
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("run_http", Path(__file__).with_name("run-http.py"))
run_http = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run_http)

TOKEN = "fake-token-value"


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=b"", kind="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self, method):
        state = self.server.state
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        state["seen"].append({"method": method, "path": self.path, "headers": dict(self.headers.items()), "body": body})
        authorized = self.headers.get("Authorization") == "Bearer " + TOKEN
        if self.path == "/healthz":
            state["health"] -= 1
            return self.reply(200 if state["health"] < 0 else 503, {"ok": state["health"] < 0})
        if self.path == "/api/auth/login":
            ok = json.loads(body or b"{}") == {"username": "tester", "password": "pw"}
            return self.reply(200 if ok else 401, {"access_token": TOKEN} if ok else {"detail": "no"})
        if self.path == "/api/redirect":
            self.send_response(302)
            self.send_header("Location", "/api/public-read")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path == "/api/public-read" and method == "GET":
            return self.reply(200, {"ok": True})
        if self.path == "/api/public-write" and method == "POST":
            return self.reply(422, {"detail": "body required"})
        if self.path.startswith("/api/forms/") and self.path.endswith("/upload-scopes"):
            return self.reply(200 if authorized else 401, state["scopes"])
        if self.path.startswith("/api/forms/") and self.path.endswith("/upload") and method == "POST":
            if not authorized:
                return self.reply(401, {"detail": "token"})
            text = body.decode("utf-8", "replace")
            if "dry_run" not in text:
                return self.reply(500, {"detail": "dry_run was not asked for"})
            return self.reply(*state["upload"](text))
        return self.reply(200 if authorized else 401, {"detail": "token"})

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")


def refusal(text):
    """A file with the word BAD is refused at row 2 and the answer names the column; anything else is accepted as one record."""
    if "BAD" in text:
        return 422, {"detail": {"message": "1 row", "errors": [{"row": 2, "errors": ["'Qty' is not a number"]}]}}
    return 200, {"imported_records": 1, "stored_only": []}


class System:
    def __init__(self, health=0, scopes=None, upload=refusal):
        self.server = HTTPServer(("127.0.0.1", 0), Fake)
        self.server.state = {"health": health, "seen": [], "scopes": scopes if scopes is not None else {"scopes": ["S1"]}, "upload": upload}
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.seen = self.server.state["seen"]
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


def case(id_, item, expect, layer="http"):
    return {"id": id_, "item": item, "origin": "test", "layer": layer, "category": "x", "expect": expect}


def csv(outcome, **more):
    base = {"kind": "csv-import", "formCode": "f1", "outcome": outcome, "rule": "r", "csv": "Qty\n1\n"}
    if outcome == "reject":
        base.update({"status": 422, "reports": ["row", "field"], "field": "qty", "row": 2})
    return {**base, **more}


DEFINITION = {"kind": "form-definition", "code": "f1", "definition": {"code": "f1", "recordFields": [{"fieldKey": "qty", "sourceName": "Qty"}], "itemFields": None, "uniqueKeyFields": []}}
WITH_ITEMS = {"kind": "form-definition", "code": "f2", "definition": {"code": "f2", "recordFields": [{"fieldKey": "k", "sourceName": "K"}], "itemFields": [{"fieldKey": "n", "sourceName": "N"}], "uniqueKeyFields": ["k"]}}


def plan_of(*cases):
    return {"cases": [case("def:f1", "form:f1", DEFINITION, "static"), case("def:f2", "form:f2", WITH_ITEMS, "static"), *cases]}


class Helpers(unittest.TestCase):
    def test_fill_path_gives_ids_a_nil_uuid_and_other_parameters_text(self):
        self.assertEqual(run_http.fill_path("/api/forms/{code}/import-jobs/{job_id}"), "/api/forms/testgen/import-jobs/" + run_http.NIL_UUID)
        self.assertEqual(run_http.fill_path("/healthz"), "/healthz")

    def test_a_network_failure_is_a_status_not_an_exception(self):
        status, body = run_http.call("http://127.0.0.1:9", "GET", "/", timeout=2)
        self.assertEqual(status, -1)
        self.assertTrue(body)

    def test_wait_ready_waits_out_503_and_gives_up_at_the_deadline(self):
        with System(health=2) as system:
            sleeps = []
            self.assertTrue(run_http.wait_ready(system.base, 100, sleep=sleeps.append))
            self.assertEqual(len(sleeps), 2)
        with System(health=99) as system:
            now = [0.0]
            self.assertFalse(run_http.wait_ready(system.base, 5, interval=2, clock=lambda: now[0], sleep=lambda s: now.__setitem__(0, now[0] + s)))

    def test_get_token_reads_the_environment_or_logs_in(self):
        with System() as system:
            self.assertEqual(run_http.get_token(system.base, {"COMPOSER_TEST_TOKEN": "t"}), ("t", ""))
            self.assertEqual(run_http.get_token(system.base, {"COMPOSER_TEST_USER": "tester", "COMPOSER_TEST_PASSWORD": "pw"}), (TOKEN, ""))
            token, why = run_http.get_token(system.base, {"COMPOSER_TEST_USER": "tester", "COMPOSER_TEST_PASSWORD": "wrong"})
            self.assertIsNone(token)
            self.assertIn("401", why)
            token, why = run_http.get_token(system.base, {})
            self.assertIsNone(token)
            self.assertIn("no credential", why)

    def test_get_token_survives_a_login_answer_that_is_not_json_or_not_an_object(self):
        for body in (b"not json", b"[1]"):
            with System() as system:
                original = run_http.call
                run_http.call = lambda *a, _b=body, **k: (200, _b)
                try:
                    self.assertIsNone(run_http.get_token(system.base, {"COMPOSER_TEST_USER": "u", "COMPOSER_TEST_PASSWORD": "p"})[0])
                finally:
                    run_http.call = original

    def test_scope_of_reads_the_shapes_it_knows_and_gives_none_for_the_rest(self):
        shapes = [({"scopes": ["D1", "D2"]}, "D1"), ({"scopes": []}, None), ({"scopes": "x"}, None), ([{"code": "S1"}], "S1"), ([{"scope_code": "S2"}], "S2"), ([{"id": "S3"}], "S3"), (["S4"], "S4"), ([{"name": "x"}], None), ([], None), ({"a": 1}, None), ([5], None)]
        for listed, expected in shapes:
            with System(scopes=listed) as system:
                self.assertEqual(run_http.scope_of(system.base, TOKEN, "f1"), expected, listed)
        with System(scopes=[{"code": "S1"}]) as system:
            self.assertIsNone(run_http.scope_of(system.base, "wrong", "f1"))
        original = run_http.call
        run_http.call = lambda *a, **k: (200, b"not json")
        try:
            self.assertIsNone(run_http.scope_of("http://x", TOKEN, "f1"))
        finally:
            run_http.call = original

    def test_errors_at_reads_only_the_entries_of_that_row(self):
        body = json.dumps({"detail": {"errors": [{"row": 1, "errors": ["a"]}, {"row": 2, "errors": ["b"]}, {"row": "x"}, 7]}}).encode()
        self.assertEqual(run_http.errors_at(body, 2), '[["b"]]')
        self.assertIsNone(run_http.errors_at(body, 3))
        self.assertIsNone(run_http.errors_at(b"not json", 1))
        self.assertIsNone(run_http.errors_at(b"[1]", 1))
        self.assertIsNone(run_http.errors_at(json.dumps({"detail": {"errors": "x"}}).encode(), 1))
        self.assertIsNone(run_http.errors_at(json.dumps({"detail": "text"}).encode(), 1))

    def test_definitions_cover_record_and_item_fields_keys_and_item_forms(self):
        self.assertEqual(run_http.definitions_of(plan_of()), {"f1": {"columns": {"qty": "Qty"}, "keys": [], "items": False},
                                                              "f2": {"columns": {"k": "K", "n": "N"}, "keys": ["k"], "items": True}})

    def test_an_item_form_is_counted_by_its_records_and_a_plain_form_by_its_rows(self):
        definitions = run_http.definitions_of(plan_of())
        self.assertEqual(run_http.expected_records("K,N\na,1\na,2\nb,1\n", definitions["f2"]), 2)
        self.assertEqual(run_http.expected_records("Qty\n1\n2\n3\n", definitions["f1"]), 3)
        self.assertEqual(run_http.expected_records("Qty\n1\n2\n", None), 2, "a form with no definition case is counted by rows")


class Run(unittest.TestCase):
    ENV = {"COMPOSER_TEST_TOKEN": TOKEN}

    def run_plan(self, system, plan, env=None):
        return run_http.run_plan(plan, "abc", "d" * 64, system.base, self.ENV if env is None else env, 5)

    def statuses(self, document):
        return {entry["id"]: entry["status"] for entry in document["results"]}

    def test_public_and_contrast_requests_carry_no_credential_at_all(self):
        plan = plan_of(
            case("pub-get", "public:a", {"kind": "no-token", "kit": "k", "method": "GET", "path": "/api/public-read", "request": {}, "status": 200}),
            case("pub-post", "public:b", {"kind": "no-token", "kit": "k", "method": "POST", "path": "/api/public-write", "request": {}, "status": 422}),
            case("contrast", "token-required:k", {"kind": "no-token", "kit": "k", "method": "GET", "path": "/api/things/{thing_id}", "request": {}, "status": 401}))
        with System() as system:
            # The environment carries a token on purpose: a bare request must stay bare however much credential the run holds.
            document = self.run_plan(system, plan)
            self.assertEqual(self.statuses(document), {"pub-get": "pass", "pub-post": "pass", "contrast": "pass"})
            self.assertEqual(document["summary"], {"pass": 3, "fail": 0, "skipped": 0})
            for request in [s for s in system.seen if s["path"].startswith("/api/") and "forms" not in s["path"]]:
                names = {name.lower() for name in request["headers"]}
                self.assertFalse({"authorization", "x-mod-webhook-secret", "content-type"} & names, request)
                self.assertEqual(request["body"], b"")
            self.assertIn("/api/things/" + run_http.NIL_UUID, [s["path"] for s in system.seen])

    def test_a_wrong_status_fails_the_case_and_says_what_came_back(self):
        plan = plan_of(case("c", "i", {"kind": "no-token", "kit": "k", "method": "GET", "path": "/api/public-read", "request": {}, "status": 401}))
        with System() as system:
            result = self.run_plan(system, plan)["results"][0]
        self.assertEqual(result["status"], "fail")
        self.assertIn("expected 401, got 200", result["detail"])

    def test_csv_accept_and_reject_cases_pass_when_the_system_answers_as_planned(self):
        plan = plan_of(case("ok", "i1", csv("accept")), case("bad", "i2", csv("reject", csv="Qty\nBAD\n")),
                       case("bad-by-key", "i3", csv("reject", csv="Qty\nBAD\n", field="qty")))
        with System() as system:
            document = self.run_plan(system, plan)
            self.assertEqual(self.statuses(document), {"ok": "pass", "bad": "pass", "bad-by-key": "pass"})
            uploads = [s for s in system.seen if s["path"].endswith("/upload")]
            self.assertTrue(all(b"dry_run" in s["body"] and b'name="scope_code"' in s["body"] for s in uploads))
            self.assertEqual(sum(1 for s in system.seen if s["path"].endswith("/upload-scopes")), 1, "the scope is asked once per form")

    def test_a_form_with_no_scope_is_uploaded_without_naming_one(self):
        with System(scopes=[]) as system:
            self.run_plan(system, plan_of(case("ok", "i", csv("accept"))))
            upload = next(s for s in system.seen if s["path"].endswith("/upload"))
            self.assertNotIn(b"scope_code", upload["body"])

    def test_an_accept_case_that_is_refused_fails(self):
        with System(upload=lambda text: (422, {"detail": "not published"})) as system:
            result = self.run_plan(system, plan_of(case("ok", "i", csv("accept"))))["results"][0]
        self.assertEqual(result["status"], "fail")
        self.assertIn("expected 200, got 422", result["detail"])

    def test_a_reject_case_reports_each_wrong_part_separately(self):
        wrong_status = lambda text: (409, {"detail": {"errors": [{"row": 2, "errors": ["key taken for Qty"]}]}})
        wrong_row = lambda text: (422, {"detail": {"errors": [{"row": 5, "errors": ["Qty"]}]}})
        no_field = lambda text: (422, {"detail": {"errors": [{"row": 2, "errors": ["something else"]}]}})
        for upload, fragment in ((wrong_status, "status expected 422, got 409"), (wrong_row, "row 2 is not named"), (no_field, "field qty is not mentioned")):
            with System(upload=upload) as system:
                result = self.run_plan(system, plan_of(case("bad", "i", csv("reject"))))["results"][0]
            self.assertEqual(result["status"], "fail", fragment)
            self.assertIn(fragment, result["detail"])

    def test_a_reject_case_for_a_form_without_a_definition_case_still_checks_the_key(self):
        with System(upload=lambda text: (422, {"detail": {"errors": [{"row": 2, "errors": ["qty is wrong"]}]}})) as system:
            result = self.run_plan(system, {"cases": [case("bad", "i", csv("reject", formCode="unknown"))]})["results"][0]
        self.assertEqual(result["status"], "pass")

    def test_csv_cases_are_skipped_with_the_reason_when_there_is_no_credential(self):
        plan = plan_of(case("ok", "i", csv("accept")), case("odd", "i2", {"kind": "mystery"}))
        with System() as system:
            document = self.run_plan(system, plan, env={})
        self.assertEqual(self.statuses(document), {"ok": "skipped", "odd": "skipped"})
        self.assertIn("no credential", document["results"][0]["detail"])
        self.assertIn("unknown http case kind mystery", document["results"][1]["detail"])

    def test_a_system_that_never_becomes_ready_runs_nothing(self):
        with System(health=999) as system:
            self.assertIsNone(run_http.run_plan(plan_of(), "abc", "d" * 64, system.base, self.ENV, 0))
            self.assertEqual([s["path"] for s in system.seen], ["/healthz"])


    def test_an_accept_case_must_report_the_records_it_makes_and_nothing_stored_only(self):
        item_form = case("items", "i", {"kind": "csv-import", "formCode": "f2", "outcome": "accept", "rule": "item-layer", "csv": "K,N\na,1\na,2\nb,1\n"})
        plain = case("plain", "i2", csv("accept", csv="Qty\n1\n2\n"))
        answers = {
            "right": ({"imported_records": 2, "stored_only": []}, {"items": "pass", "plain": "pass"}),
            "rows-not-records": ({"imported_records": 3, "stored_only": []}, {"items": "fail", "plain": "fail"}),
            "stored-only": ({"imported_records": 2, "stored_only": ["extra column"]}, {"items": "fail", "plain": "fail"}),
            "stored-only-missing": ({"imported_records": 2}, {"items": "fail", "plain": "fail"}),
        }
        for name, (answer, expected) in answers.items():
            with System(upload=lambda text, _a=answer: (200, _a)) as system:
                document = self.run_plan(system, plan_of(item_form, plain))
            # The item form has 3 rows but 2 records; the plain form has 2 rows and 2 records.
            self.assertEqual(self.statuses(document), expected if name != "right" else {"items": "pass", "plain": "pass"}, name)
        with System(upload=lambda text: (200, {"imported_records": 2, "stored_only": ["x"]})) as system:
            detail = self.run_plan(system, plan_of(plain))["results"][0]["detail"]
        self.assertIn("stored_only is not empty", detail)
        for body in (b"not json", b"[1]"):
            with System(upload=lambda text, _b=body: (200, _b)) as system:
                result = self.run_plan(system, plan_of(plain))["results"][0]
            self.assertEqual(result["status"], "fail", body)
            self.assertIn("imported_records expected 2, got None", result["detail"])

    def test_what_a_refusal_must_report_comes_from_the_case(self):
        # key-taken as the registry declares it: 409 and the row only. No field is asked for, so a message without one passes.
        key_taken = case("dup", "i", csv("reject", status=409, reports=["row"], field=None))
        taken = lambda text: (409, {"detail": {"errors": [{"row": 2, "errors": ["key taken"]}]}})
        with System(upload=taken) as system:
            self.assertEqual(self.run_plan(system, plan_of(key_taken))["results"][0]["status"], "pass")
        with System(upload=lambda text: (409, {"detail": {"errors": [{"row": 5, "errors": ["key taken"]}]}})) as system:
            result = self.run_plan(system, plan_of(key_taken))["results"][0]
        self.assertIn("row 2 is not named", result["detail"])
        with System(upload=lambda text: (422, {"detail": {"errors": [{"row": 2, "errors": ["key taken"]}]}})) as system:
            self.assertIn("status expected 409, got 422", self.run_plan(system, plan_of(key_taken))["results"][0]["detail"])
        # row-invalid asks for the field as well.
        with System(upload=taken) as system:
            self.assertIn("field qty is not mentioned for row 2", self.run_plan(system, plan_of(case("bad", "i", csv("reject", status=409))))["results"][0]["detail"])
        # A declaration that reports only the field cannot be judged (no row to look in), and a case with no reports at all is not guessed at.
        with System() as system:
            for reports, said in ((["field"], "field without a row"), ([], "declares no reports"), (None, "declares no reports")):
                result = self.run_plan(system, plan_of(case("odd", "i", csv("reject", reports=reports))))["results"][0]
                self.assertEqual(result["status"], "fail")
                self.assertIn(said, result["detail"])
            absent = csv("reject")
            del absent["reports"]
            self.assertIn("declares no reports", self.run_plan(system, plan_of(case("old", "i", absent)))["results"][0]["detail"])

    def test_the_field_must_be_named_in_the_errors_of_the_planned_row(self):
        # Row 1 mentions the field, row 2 (the planned row) does not: a mention elsewhere in the body is not enough.
        elsewhere = lambda text: (422, {"detail": {"errors": [{"row": 1, "errors": ["qty is wrong"]}, {"row": 2, "errors": ["something else"]}]}})
        with System(upload=elsewhere) as system:
            result = self.run_plan(system, plan_of(case("bad", "i", csv("reject"))))["results"][0]
        self.assertEqual(result["status"], "fail")
        self.assertIn("field qty is not mentioned for row 2", result["detail"])

    def test_a_redirect_is_judged_by_its_own_status_and_never_followed(self):
        plan = plan_of(case("c", "i", {"kind": "no-token", "kit": "k", "method": "GET", "path": "/api/redirect", "request": {}, "status": 200}))
        with System() as system:
            result = self.run_plan(system, plan)["results"][0]
            self.assertEqual(result["status"], "fail")
            self.assertIn("expected 200, got 302", result["detail"])
            self.assertNotIn("/api/public-read", [s["path"] for s in system.seen])

    def test_the_result_names_the_system_the_address_and_the_time(self):
        stamps = iter(["2026-12-11T01:00:00Z", "2026-12-11T01:00:09Z"])
        with System() as system:
            document = run_http.run_plan(plan_of(), "p" * 64, "s" * 64, system.base, self.ENV, 5, stamp=lambda: next(stamps))
            self.assertEqual({key: document[key] for key in ("planSha256", "systemSha256", "base", "startedAt", "finishedAt")},
                             {"planSha256": "p" * 64, "systemSha256": "s" * 64, "base": system.base, "startedAt": "2026-12-11T01:00:00Z", "finishedAt": "2026-12-11T01:00:09Z"})
        self.assertRegex(run_http.now(), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")


class Main(unittest.TestCase):
    def go(self, plan_text, system, env=None, extra=()):
        with tempfile.TemporaryDirectory() as folder:
            plan_file, out_file = os.path.join(folder, "plan.json"), os.path.join(folder, "out.json")
            if plan_text is not None:
                Path(plan_file).write_text(plan_text, encoding="utf-8")
            lines = []
            code = run_http.main(["--plan", plan_file, "--base", system.base + "/", "--out", out_file, "--system-sha256", "a" * 64, *extra], {"COMPOSER_TEST_TOKEN": TOKEN} if env is None else env, lines.append)
            written = Path(out_file).read_text(encoding="utf-8") if os.path.exists(out_file) else None
            return code, lines, written

    def test_exit_codes_zero_one_and_three_and_no_secret_in_the_result_file(self):
        passing = json.dumps(plan_of(case("ok", "i", csv("accept"))))
        failing = json.dumps(plan_of(case("bad", "i", csv("reject", csv="Qty\n1\n"))))
        with System() as system:
            code, lines, written = self.go(passing, system)
            self.assertEqual(code, 0)
            self.assertIn("pass 1, fail 0, skipped 0", lines[-1])
            document = json.loads(written)
            self.assertEqual(document["format"], "composer-http-result")
            self.assertEqual(len(document["planSha256"]), 64)
            self.assertEqual((document["systemSha256"], document["base"]), ("a" * 64, system.base))
            self.assertTrue(document["startedAt"] <= document["finishedAt"])
            self.assertNotIn(TOKEN, written)
            code, lines, _ = self.go(failing, system)
            self.assertEqual(code, 1)
            self.assertTrue(lines[0].startswith("FAIL bad"))
            code, lines, _ = self.go(passing, system, env={})
            self.assertEqual(code, 3)
            self.assertTrue(lines[0].startswith("SKIPPED ok"))

    def test_bad_input_is_exit_code_two(self):
        with System() as system:
            self.assertEqual(self.go(None, system)[0], 2)
            self.assertEqual(self.go("not json", system)[0], 2)
            self.assertEqual(self.go("[]", system)[0], 2)
            self.assertEqual(self.go('{"cases": 3}', system)[0], 2)
            self.assertEqual(run_http.main(["--nonsense"], {}, lambda line: None), 2)
            bad = self.go(json.dumps(plan_of()), system, extra=("--system-sha256", "xyz"))
            self.assertEqual(bad[0], 2)
            self.assertIn("64 lower-case hex digits", bad[1][0])
        with System(health=999) as system:
            code, lines, written = self.go(json.dumps(plan_of()), system, extra=("--ready-timeout", "0"))
            self.assertEqual((code, written), (2, None))
            self.assertIn("did not answer 200", lines[0])


if __name__ == "__main__":
    unittest.main()
