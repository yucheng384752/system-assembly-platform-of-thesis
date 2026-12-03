"""PoC-2 (D245): replacing one Kit of a deployed backend by restarting the backend only, and refusing what does not fit.

Runs against a real assembled backend: services/dll-poc/module/assemble-modular.mjs builds the formal assembly of a Kit set
without logs-ops-kit and adds the module loader; logs-ops-kit is then delivered as a module. Every "backend start" is a new
Python process that imports app.main, exactly the import a container start does (the database is not needed to import, so
none is started: the lifespan does not run). Signing keys are made by the test in a temporary directory and never stored.

Needs the runtime packages pinned in services/preview/requirements.txt (asyncpg is not needed to import) and Node.
    PREVIEW_PYTHON=<that python> <that python> -B -m unittest services/dll-poc/tests/test_cold_swap.py -v
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, rsa

REPO = Path(__file__).resolve().parents[3]
MODULE_CLI = REPO / "services/dll-poc/module/module.mjs"
NODE = shutil.which("node")
TENANT = "00000000-0000-0000-0000-000000000001"
BASE_KITS = ["platform-core-kit", "entry-permission-kit", "station-data-link-kit", "upload-validation-kit",
             "import-pipeline-kit", "generic-forms-kit", "audit-edit-kit"]

# What the started backend reports: the loader's result, the /api/logs routes, and the on-site route check (D182) with the
# base permission directory and with the module's entry points merged into it.
START = r"""
import json, sys, time
started = time.perf_counter()
import app.main as m
elapsed = time.perf_counter() - started
from app import selfcheck
from app.entry_permission.directory import Directory
manifest = json.load(open(sys.argv[1], encoding="utf-8"))
contracts, _ = selfcheck.read_contracts(manifest, sys.argv[2])
routes = selfcheck.application_routes(m.app)
base = json.load(open(sys.argv[3], encoding="utf-8"))
def check(document):
    found = selfcheck.routes_consistency(contracts, Directory(document), routes, selfcheck.owners_of(manifest), selfcheck.middleware_routes())
    return sorted(f["reason"] for f in found if "/api/logs" in f["reason"])
merged = dict(base, entryPoints=base["entryPoints"] + [dict(e, kitId=l["kit"]) for l in m.MODULES["loaded"]
                                                        for e in json.load(open(sys.argv[4] + "/" + l["kit"] + "/" + l["version"] + "/module.json", encoding="utf-8"))["entryPoints"]])
print(json.dumps({"report": m.MODULES, "elapsed": elapsed,
                  "logRoutes": sorted(f"{meth} {path}" for meth, path, _ in routes if path.startswith("/api/logs")),
                  "routeCount": len(routes), "selfcheckBase": check(base), "selfcheckMerged": check(merged)}, ensure_ascii=False))
"""


def run(command, **kwargs):
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", **kwargs)
    if result.returncode != 0:
        raise AssertionError(f"{command[:3]} failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


def tree_hash(root):
    digest = hashlib.sha256()
    for path in sorted(p for p in Path(root).rglob("*") if p.is_file() and "__pycache__" not in p.parts):
        digest.update(path.relative_to(root).as_posix().encode() + b"\0" + path.read_bytes())
    return digest.hexdigest()


@unittest.skipUnless(NODE, "needs node")
class ColdSwap(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="dll-poc-")
        cls.root = Path(cls.tmp.name)
        recipe = cls.root / "recipe.json"
        recipe.write_text(json.dumps({"recipeVersion": "0.2.0", "name": "dll-poc-base", "sourceManifest": "form-analysis.kit-manifest.json",
                                      "database": {"engine": "postgresql"}, "enabledKits": BASE_KITS}), encoding="utf-8")
        env = dict(os.environ, PREVIEW_PYTHON=sys.executable)
        run([NODE, str(REPO / "services/dll-poc/module/assemble-modular.mjs"), str(cls.root / "system"), "--recipe", str(recipe)], env=env)
        cls.system = cls.root / "system"
        cls.modules = cls.root / "modules"
        cls.modules.mkdir()
        cls.keys = {}
        for name in ("root", "other"):
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            private = cls.root / f"{name}.key.pem"
            private.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
            public = cls.root / f"{name}.pub.pem"
            public.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
            cls.keys[name] = (private, public)
        # A trusted key of another algorithm: the loader accepts only what license.py accepts (RSA >= 2048, PSS).
        weak = cls.root / "ed25519.pub.pem"
        weak.write_bytes(ed25519.Ed25519PrivateKey.generate().public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
        cls.keys["ed25519"] = (None, weak)
        cls.sequence = 0
        cls.base_hash = tree_hash(cls.system)
        cls.kits = cls.root / "kits"
        cls.build("1.0.0")
        cls.build("1.1.0", cls.upgraded())

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    # ---- helpers ------------------------------------------------------------------------------------------------------

    @classmethod
    def variant(cls, name, change):
        """A copy of logs-ops-kit with one change, standing in for a newer (or broken) release of the Kit."""
        target = cls.kits / name / "logs-ops-kit"
        shutil.copytree(REPO / "kits/logs-ops-kit", target)
        contract = json.loads((target / "kit.contract.json").read_text(encoding="utf-8"))
        change(target, contract)
        (target / "kit.contract.json").write_text(json.dumps(contract, ensure_ascii=False, indent=2), encoding="utf-8")
        return target.parent

    @classmethod
    def upgraded(cls):
        def change(target, contract):
            source = target / "src/backend/app/api/routes_log_files.py"
            source.write_text(source.read_text(encoding="utf-8") + '\n\n@router.get("/files/count")\nasync def count_log_files():\n'
                              '    """Added in 1.1.0 (PoC-2 test release)."""\n    return {"release": "1.1.0"}\n', encoding="utf-8")
            route = {"capability": "logs.files.count", "method": "GET", "path": "/api/logs/files/count"}
            contract["provides"]["api"].append(route)
            contract["entryPoints"][0]["routes"].append(route)
        return cls.variant("upgraded", change)

    @classmethod
    def build(cls, version, kits=None, platform_api=None):
        command = [NODE, str(MODULE_CLI), "build", "--kit", "logs-ops-kit", "--version", version, "--modules", str(cls.modules)]
        command += ["--kits", str(kits)] if kits else []
        command += ["--platform-api", platform_api] if platform_api else []
        run(command)

    def lock(self, *modules, key="root", system="dll-poc-base"):
        type(self).sequence += 1
        run([NODE, str(MODULE_CLI), "lock", "--modules", str(self.modules), "--system", system, "--sequence", str(self.sequence),
             "--key", str(self.keys[key][0]), *modules])

    def start(self, trusted="root"):
        """One backend start: a new process importing app.main, as a container restart does."""
        env = dict(os.environ, MODULES_DIR=str(self.modules), LICENSE_ROOT_KEY_FILE=str(self.keys[trusted][1]),
                   SYSTEM_MANIFEST_FILE=str(self.system / "system-manifest.json"), SYSTEM_KITS_DIR=str(self.system / "kits"),
                   DATABASE_URL="postgresql+asyncpg://poc:poc@127.0.0.1:1/poc", DEFAULT_TENANT_ID=TENANT,
                   SECRET_KEY="poc-only-secret-key-0123456789abcdef", ENTRY_PERMISSION_JWT_SECRET="poc-only-jwt-secret-0123456789abcdef",
                   PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8")
        started = time.perf_counter()
        out = run([sys.executable, "-B", "-c", START, str(self.system / "system-manifest.json"), str(self.system / "kits"),
                   str(self.system / "permissions/entry_points.json"), str(self.modules)], cwd=self.system / "backend", env=env)
        result = json.loads(out.strip().splitlines()[-1])
        result["wall"] = time.perf_counter() - started
        return result

    def refused(self, result):
        return [(item["kit"], item["version"], item["code"]) for item in result["report"]["refused"]]

    # ---- the swap -----------------------------------------------------------------------------------------------------

    def test_1_replacing_the_kit_takes_effect_on_restart_and_rollback_brings_the_old_one_back(self):
        base = self.start()
        self.assertEqual(base["report"]["loaded"], [])
        self.assertEqual(base["logRoutes"], [], "the base system has no logs-ops-kit")

        self.lock("logs-ops-kit@1.0.0")
        first = self.start()
        self.assertEqual([(l["kit"], l["version"]) for l in first["report"]["loaded"]], [("logs-ops-kit", "1.0.0")])
        self.assertIn("GET /api/logs/files", first["logRoutes"])
        self.assertNotIn("GET /api/logs/files/count", first["logRoutes"])

        self.lock("logs-ops-kit@1.1.0")
        second = self.start()
        self.assertEqual([(l["kit"], l["version"]) for l in second["report"]["loaded"]], [("logs-ops-kit", "1.1.0")])
        self.assertIn("GET /api/logs/files/count", second["logRoutes"], "the new function is there after a restart")

        run([NODE, str(MODULE_CLI), "restore", "--modules", str(self.modules)])
        back = self.start()
        self.assertEqual([(l["kit"], l["version"]) for l in back["report"]["loaded"]], [("logs-ops-kit", "1.0.0")])
        self.assertNotIn("GET /api/logs/files/count", back["logRoutes"])

        # Nothing of the base system changed: no new image, no re-assembly, the signed manifest of the base still holds.
        self.assertEqual(tree_hash(self.system), self.base_hash)
        print(f"\n[measure] start without modules {base['wall']:.2f}s, with 1.0.0 {first['wall']:.2f}s, with 1.1.0 {second['wall']:.2f}s; "
              f"import of app.main {base['elapsed']:.2f}s / {first['elapsed']:.2f}s / {second['elapsed']:.2f}s")

    def test_2_the_on_site_route_check_needs_the_module_entry_points(self):
        """D182 as it is: routes of a loaded module are undeclared for the base permission directory, so the gate would answer
        503. With the module's entry points merged into the directory they are declared. This is why the design extends D182."""
        self.lock("logs-ops-kit@1.0.0")
        result = self.start()
        self.assertTrue(result["selfcheckBase"], "the unextended self-check must flag the module routes")
        self.assertTrue(all("沒有任何入口宣告" in reason for reason in result["selfcheckBase"]))
        self.assertEqual(result["selfcheckMerged"], [])

    # ---- refusals: the base keeps running, the module is not imported, the reason is given ---------------------------

    def assert_refused_alone(self, result, code, kit="logs-ops-kit"):
        self.assertEqual(result["report"]["loaded"], [])
        self.assertEqual([c for _, _, c in self.refused(result)], [code], result["report"]["refused"])
        self.assertEqual(result["logRoutes"], [], "a refused module serves nothing")
        reason = result["report"]["refused"][0]["reason"]
        self.assertTrue(reason.strip(), "every refusal says why")
        return reason

    def test_3_a_list_signed_by_another_key_loads_nothing(self):
        self.lock("logs-ops-kit@1.0.0", key="other")
        self.assertIn("簽章", self.assert_refused_alone(self.start(), "signature"))

    def test_3b_a_trusted_key_of_another_algorithm_loads_nothing(self):
        self.lock("logs-ops-kit@1.0.0")
        self.assertIn("簽章", self.assert_refused_alone(self.start(trusted="ed25519"), "signature"))

    def test_4_a_list_for_another_system_loads_nothing(self):
        self.lock("logs-ops-kit@1.0.0", system="another-customer")
        self.assertIn("another-customer", self.assert_refused_alone(self.start(), "system"))

    def test_5_a_file_changed_after_signing_is_refused_before_it_is_imported(self):
        self.build("1.0.9")
        self.lock("logs-ops-kit@1.0.9")
        source = self.modules / "logs-ops-kit/1.0.9/src/app/api/routes_logs.py"
        # If this ran, the start would fail loudly: proof that integrity is checked before import.
        source.write_text("raise SystemExit('tampered module was imported')\n" + source.read_text(encoding="utf-8"), encoding="utf-8")
        (self.modules / "logs-ops-kit/1.0.9/src/app/api/extra.py").write_text("x = 1\n", encoding="utf-8")
        reason = self.assert_refused_alone(self.start(), "integrity")
        self.assertIn("routes_logs.py 內容被改過", reason)
        self.assertIn("多出 src/app/api/extra.py", reason)

    def test_5b_a_byte_code_cache_the_list_does_not_record_is_refused_before_it_runs(self):
        # Python runs a __pycache__/*.pyc in place of the source when its header carries the source's time and size, so a
        # planted cache would run unsigned code while every signed file still has the right hash.
        import importlib.util
        import py_compile
        import struct
        self.build("1.0.8")
        self.lock("logs-ops-kit@1.0.8")
        source = self.modules / "logs-ops-kit/1.0.8/src/app/api/routes_logs.py"
        planted = self.root / "planted.py"
        # If this ran, the start would fail loudly: proof that the cache is refused before import.
        planted.write_text("raise SystemExit('unsigned byte code was run')\n", encoding="utf-8")
        cache = Path(importlib.util.cache_from_source(str(source)))
        py_compile.compile(str(planted), cfile=str(cache), doraise=True)
        data, stat = cache.read_bytes(), source.stat()
        cache.write_bytes(data[:8] + struct.pack("<II", int(stat.st_mtime) & 0xFFFFFFFF, stat.st_size & 0xFFFFFFFF) + data[16:])
        reason = self.assert_refused_alone(self.start(), "integrity")
        self.assertIn("多出 src/app/api/__pycache__/", reason)

    def test_6_a_module_for_another_platform_version_is_refused(self):
        self.build("2.0.0", platform_api="2.0")
        self.lock("logs-ops-kit@2.0.0")
        self.assertIn("2.0", self.assert_refused_alone(self.start(), "platform-api"))

    def test_7_a_module_whose_dependency_is_missing_is_refused(self):
        def change(_, contract):
            contract["consumes"]["db"] = ["db.machine-plans.read"]
        self.build("1.2.0", self.variant("dependency", change))
        self.lock("logs-ops-kit@1.2.0")
        self.assertIn("db.machine-plans.read", self.assert_refused_alone(self.start(), "dependency"))

    def test_8_a_module_that_would_replace_platform_code_is_refused(self):
        def change(target, _):
            (target / "src/backend/app/core/logging.py").write_text("def get_logger(name):\n    return None\n", encoding="utf-8")
        self.build("1.3.0", self.variant("shadow", change))
        self.lock("logs-ops-kit@1.3.0")
        self.assertIn("app.core.logging", self.assert_refused_alone(self.start(), "shadow"))

    def test_9_a_module_serving_a_route_no_entry_point_declares_is_refused(self):
        def change(_, contract):
            contract["entryPoints"] = [e for e in contract["entryPoints"] if e["key"] != "logs.cleanup"]
        self.build("1.4.0", self.variant("route", change))
        self.lock("logs-ops-kit@1.4.0")
        self.assertIn("DELETE /api/logs/cleanup", self.assert_refused_alone(self.start(), "route"))

    def test_10_a_module_with_tables_is_refused_while_the_schema_revision_cannot_be_read(self):
        def change(target, _):
            migration = target / "src/backend/app/schema_migrations/logs_ops_kit/0001_initial.py"
            migration.parent.mkdir(parents=True)
            migration.write_text('revision = "logs_ops_kit_0001"\n', encoding="utf-8")
        self.build("1.5.0", self.variant("schema", change))
        self.lock("logs-ops-kit@1.5.0")
        self.assertIn("結構版本", self.assert_refused_alone(self.start(), "schema"))


if __name__ == "__main__":
    unittest.main()
