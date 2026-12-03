"""PoC-2 (D245): what the loader must refuse about the list itself and about routes, beyond signature and integrity.

- An old signed list is still a signed list: without a record of what the system last accepted, whoever can write the
  module directory can put back any earlier release. Rollback needs exactly one older list to stay acceptable.
- A list that disappears must not look like a system that never had modules.
- A route the entry points do not declare has no permission entry; a WebSocket is such a route too.
- Two parts serving one route: both would be reported as loaded while only one answers.

Runs module_loader.load_modules directly on hand-made modules and a throwaway root key; no assembled system needed.
"""
import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from test_loader_dependents import LOADER, ROUTER, module

RUN = r"""
import json, logging, sys
from pathlib import Path
from fastapi import FastAPI
import module_loader
modules, key, state, base_route, through_environment = sys.argv[1:6]
app = FastAPI()
if base_route:
    app.add_api_route(base_route, lambda: {}, methods=["GET"])
if through_environment:
    records = []
    handler = logging.Handler()
    handler.emit = lambda record: records.append([record.levelname, record.getMessage()])
    logging.getLogger("app.module_loader").addHandler(handler)
    logging.getLogger("app.module_loader").setLevel(logging.INFO)
    Path("manifest.json").write_text(json.dumps({"systemId": "poc"}), encoding="utf-8")
    Path("kits").mkdir(exist_ok=True)
    report = module_loader.load_from_environment(app, [], {"LICENSE_ROOT_KEY_FILE": key, "SYSTEM_MANIFEST_FILE": "manifest.json",
                                                           "SYSTEM_KITS_DIR": "kits", "MODULES_DIR": modules, "MODULES_STATE_FILE": state})
else:
    records = None
    report = module_loader.load_modules(app, modules, root_public_key_pem=Path(key).read_text(encoding="utf-8"), system_id="poc",
                                        base_capabilities={}, schema_heads={}, state_file=state or None)
print(json.dumps({"loaded": [m["kit"] for m in report["loaded"]],
                  "refused": [[r["kit"], r["code"], r["reason"]] for r in report["refused"]], "list": report["list"],
                  "routes": sorted(r.path for r in app.routes if r.path.startswith("/api/")), "log": records}))
"""

WEBSOCKET = ROUTER.format(name="aa") + '''
@router.websocket("/aa/live")
async def live(socket):
    await socket.accept()
'''


class Site:
    """One system: a module directory, a root key, the record of the last accepted list, and starts of the backend."""

    def __init__(self, tmp):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        self.tmp, self.modules, self.base = tmp, tmp / "modules", tmp / "base"
        (self.base / "app/api").mkdir(parents=True)
        (self.base / "app/__init__.py").write_text("", encoding="utf-8")
        (self.base / "app/api/__init__.py").write_text("", encoding="utf-8")
        (self.base / "module_loader.py").write_bytes(LOADER.read_bytes())
        self.modules.mkdir()
        self.state = tmp / "data" / "modules-list-state.json"   # not in the module directory
        self.state.parent.mkdir()
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)   # throwaway, the private half is never written
        (tmp / "root.pem").write_bytes(self.key.public_key().public_bytes(serialization.Encoding.PEM,
                                                                          serialization.PublicFormat.SubjectPublicKeyInfo))
        self.entries = {}

    def add(self, kit, name, **options):
        self.entries[kit] = module(self.modules, kit, name, **options)

    def signed(self, sequence, kits, entries=None):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        lock = json.dumps({"format": "composer-kit-module-lock", "formatVersion": 1, "systemId": "poc", "sequence": sequence,
                           "modules": [self.entries[kit] for kit in kits] if entries is None else entries}).encode("utf-8")
        signature = self.key.sign(lock, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256())
        return lock, base64.b64encode(signature).decode("ascii")

    def put(self, signed):
        (self.modules / "modules.lock.json").write_bytes(signed[0])
        (self.modules / "modules.lock.sig").write_text(signed[1], encoding="ascii")

    def remove_list(self):
        (self.modules / "modules.lock.json").unlink()
        (self.modules / "modules.lock.sig").unlink()

    def start(self, *, remember=True, base_route="", through_environment=False):
        done = subprocess.run([sys.executable, "-B", "-c", RUN, str(self.modules), str(self.tmp / "root.pem"),
                               str(self.state) if remember else "", base_route, "1" if through_environment else ""],
                              cwd=self.base, capture_output=True, text=True, encoding="utf-8")
        if done.returncode:
            raise AssertionError(done.stderr)
        return json.loads(done.stdout.strip().splitlines()[-1])


class Case(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory(prefix="dll-poc-list-")
        self.addCleanup(holder.cleanup)
        self.site = Site(Path(holder.name))

    def codes(self, result):
        return [[kit, code] for kit, code, _ in result["refused"]]


class OlderLists(Case):
    def setUp(self):
        super().setUp()
        self.site.add("aa-kit", "aa")
        self.site.add("bb-kit", "bb")
        self.site.add("cc-kit", "cc")
        self.one, self.two, self.three = (self.site.signed(1, ["aa-kit"]), self.site.signed(2, ["bb-kit"]),
                                          self.site.signed(3, ["cc-kit"]))

    def accept(self, signed, kit):
        self.site.put(signed)
        result = self.site.start()
        self.assertEqual([result["loaded"], result["refused"]], [[kit], []])

    def test_the_list_accepted_just_before_can_come_back_and_nothing_older(self):
        self.accept(self.one, "aa-kit")
        self.accept(self.two, "bb-kit")
        self.accept(self.three, "cc-kit")
        self.accept(self.three, "cc-kit")      # an ordinary restart
        self.accept(self.two, "bb-kit")        # rollback: one step back
        self.site.put(self.one)                # two releases back: signed, and still refused
        result = self.site.start()
        self.assertEqual(self.codes(result), [[None, "replay"]])
        self.assertEqual([result["loaded"], result["routes"]], [[], []], "no module of a refused list is served")
        self.assertIn("序號 1", result["refused"][0][2])
        self.accept(self.three, "cc-kit")      # going forward again is always possible

    def test_an_old_release_cannot_be_put_back_over_a_newer_one(self):
        self.accept(self.one, "aa-kit")
        self.accept(self.two, "bb-kit")
        self.accept(self.three, "cc-kit")
        self.site.put(self.one)
        self.assertEqual(self.codes(self.site.start()), [[None, "replay"]])

    def test_the_way_back_is_one_exact_list_not_any_list_with_its_sequence(self):
        self.accept(self.one, "aa-kit")
        self.accept(self.two, "bb-kit")
        self.site.put(self.site.signed(1, ["cc-kit"]))   # signed, sequence 1, but not the list that was accepted as 1
        result = self.site.start()
        self.assertEqual([self.codes(result), result["loaded"]], [[[None, "replay"]], []])

    def test_a_load_that_cannot_be_recorded_refuses_every_module_and_leaves_the_record_as_it_was(self):
        self.accept(self.one, "aa-kit")
        kept = self.site.state.read_bytes()
        (self.site.state.parent / ("." + self.site.state.name + ".tmp")).mkdir()   # the write of the record fails here
        self.site.put(self.two)
        result = self.site.start()
        self.assertEqual([self.codes(result), result["loaded"]], [[[None, "replay"]], []])
        self.assertEqual(self.site.state.read_bytes(), kept)
        self.accept(self.one, "aa-kit")   # the list the record names still starts: nothing is stuck

    def test_a_record_in_a_place_that_cannot_be_read_is_not_taken_for_no_record(self):
        self.site.state.mkdir()           # reading it raises an OSError
        self.site.put(self.one)
        result = self.site.start()
        self.assertEqual([self.codes(result), result["loaded"]], [[[None, "replay"]], []])

    def test_a_record_without_its_way_back_field_is_refused_and_the_start_goes_on(self):
        self.accept(self.two, "bb-kit")
        record = json.loads(self.site.state.read_text(encoding="utf-8"))
        del record["previous"]
        self.site.state.write_text(json.dumps(record), encoding="utf-8")
        self.site.put(self.one)
        self.assertEqual(self.codes(self.site.start()), [[None, "replay"]])

    def test_a_sequence_that_is_not_a_positive_whole_number_refuses_the_list(self):
        for sequence in ("2", 1.5, 0, -1, True):
            with self.subTest(repr(sequence)):
                self.site.put(self.site.signed(sequence, ["aa-kit"]))
                result = self.site.start(remember=False)
                self.assertEqual([self.codes(result), result["loaded"]], [[[None, "list"]], []])

    def test_another_list_with_the_same_sequence_is_refused(self):
        self.accept(self.two, "bb-kit")
        self.site.put(self.site.signed(2, ["aa-kit"]))
        result = self.site.start()
        self.assertEqual([self.codes(result), result["loaded"]], [[[None, "replay"]], []])

    def test_a_list_that_disappears_is_a_refusal_not_a_system_that_never_had_modules(self):
        never = self.site.start()
        self.assertEqual([never["refused"], never["list"]], [[], "沒有模組清單，只執行基礎系統"])
        self.accept(self.one, "aa-kit")
        self.site.remove_list()
        gone = self.site.start()
        self.assertEqual(self.codes(gone), [[None, "list-missing"]])
        self.assertIn("序號 1", gone["refused"][0][2])
        # The way to run without modules on purpose: a newer list that names none.
        self.site.put(self.site.signed(2, []))
        empty = self.site.start()
        self.assertEqual([empty["loaded"], empty["refused"]], [[], []])

    def test_a_record_that_cannot_be_read_refuses_every_module(self):
        self.accept(self.one, "aa-kit")
        self.site.state.write_text("{}", encoding="utf-8")
        self.site.put(self.two)
        result = self.site.start()
        self.assertEqual([self.codes(result), result["loaded"]], [[[None, "replay"]], []])

    def test_without_a_record_an_old_list_is_accepted_and_the_report_and_the_log_say_the_check_is_off(self):
        self.site.put(self.two)
        self.site.start(remember=False)
        self.site.put(self.one)
        result = self.site.start(remember=False)
        self.assertEqual(result["loaded"], ["aa-kit"])
        self.assertIn("不檢查", result["list"])
        logged = self.site.start(remember=False, through_environment=True)["log"]
        # A warning, so it is still written where only warnings and errors are kept.
        self.assertTrue(any(level == "WARNING" and "不檢查" in message for level, message in logged), logged)

    def test_a_start_without_modules_and_every_refusal_reason_are_in_the_log(self):
        logged = self.site.start(through_environment=True)["log"]
        self.assertIn(["WARNING", "module list: 沒有模組清單，只執行基礎系統"], logged)
        self.accept(self.two, "bb-kit")
        self.site.put(self.one)
        logged = self.site.start(through_environment=True)["log"]
        self.assertTrue(any(level == "ERROR" and "replay" in message and "序號 1" in message for level, message in logged), logged)

    def test_a_signed_list_of_another_shape_is_refused_and_the_start_goes_on(self):
        shapes = {"an entry that is not an object": ["aa-kit"], "an entry without files": [{"kit": "aa-kit", "version": "1.0.0"}],
                  "a file without a hash": [{"kit": "aa-kit", "version": "1.0.0", "files": [{"path": "module.json"}]}]}
        for name, entries in shapes.items():
            with self.subTest(name):
                self.site.put(self.site.signed(1, [], entries=entries))
                result = self.site.start(remember=False)
                self.assertEqual([self.codes(result), result["loaded"]], [[[None, "list"]], []])


class Routes(Case):
    def start(self, *kits, **options):
        self.site.put(self.site.signed(1, list(kits)))
        return self.site.start(**options)

    def test_a_websocket_the_entry_points_do_not_declare_refuses_the_module(self):
        self.site.add("aa-kit", "aa", source=WEBSOCKET)
        result = self.start("aa-kit")
        self.assertEqual([self.codes(result), result["loaded"], result["routes"]], [[["aa-kit", "route"]], [], []])
        self.assertIn("沒有宣告入口：WEBSOCKET /api/aa/live", result["refused"][0][2])

    def test_a_websocket_cannot_be_declared_either(self):
        # The permission directory and the self-check know HTTP routes only: declaring the socket must not let it through.
        def declare(document):
            document["entryPoints"][0]["routes"].append({"method": "WEBSOCKET", "path": "/api/aa/live"})
        self.site.add("aa-kit", "aa", source=WEBSOCKET, spoil=declare)
        result = self.start("aa-kit")
        self.assertEqual([self.codes(result), result["loaded"], result["routes"]], [[["aa-kit", "contract"]], [], []])

    def test_the_same_route_under_another_parameter_name_is_still_the_same_route(self):
        item = ROUTER.format(name="aa/{item_id}")
        self.site.add("aa-kit", "aa", source=item, declared_path="/api/aa/{item_id}")
        self.site.add("bb-kit", "bb", source=ROUTER.format(name="aa/{other}"), declared_path="/api/aa/{other}")
        result = self.start("aa-kit", "bb-kit")
        self.assertEqual([result["loaded"], self.codes(result)], [["aa-kit"], [["bb-kit", "route"]]])

    def test_a_route_another_module_already_serves_refuses_the_later_module(self):
        # bb's own file, but it serves aa's route and declares it, so the declared-equals-served check alone passes.
        self.site.add("aa-kit", "aa")
        self.site.add("bb-kit", "bb", source=ROUTER.format(name="aa"), declared_path="/api/aa")
        self.site.add("cc-kit", "cc")
        result = self.start("aa-kit", "bb-kit", "cc-kit")
        self.assertEqual([result["loaded"], self.codes(result)], [["aa-kit", "cc-kit"], [["bb-kit", "route"]]])
        self.assertIn("aa-kit 已經提供：GET /api/aa", result["refused"][0][2])
        self.assertEqual(result["routes"], ["/api/aa", "/api/cc"])

    def test_a_route_the_base_system_already_serves_refuses_the_module(self):
        self.site.add("aa-kit", "aa")
        result = self.start("aa-kit", base_route="/api/aa")
        self.assertEqual([result["loaded"], self.codes(result)], [[], [["aa-kit", "route"]]])
        self.assertIn("基礎系統 已經提供：GET /api/aa", result["refused"][0][2])
        self.assertEqual(result["routes"], ["/api/aa"], "only the base system's own route is left")


if __name__ == "__main__":
    unittest.main()
