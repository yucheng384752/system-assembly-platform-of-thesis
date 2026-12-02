"""MEASUREMENT ONLY (D245): the self-check stand-in that `assemble-modular.mjs --measure-selfcheck` adds (selfcheck_modules.py).

Why it matters: M1 to M5 measure a backend that serves a loaded module. With D182 as it is, every route of a module is
undeclared and the gate answers 503 (test_cold_swap.py test_2), so nothing could be measured. The stand-in must let a correct
module pass and still fail loud for what the measurement must not hide: a refused module and a module changed after start.
It must also leave the formal self-check alone: D182 is unchanged and the user has not decided how it covers modules.

The patched lifespan and run_selfcheck of the assembled main.py run in a new process, as at a container start. The database is
replaced by a stub that reports a reachable, complete database (database findings are not what this test is about), and the
package check reads the assembled directory instead of /system/. Keys are made by the test and never stored.
    PREVIEW_PYTHON=<python> <python> -B -m unittest services/dll-poc/tests/test_measure_selfcheck.py -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

REPO = Path(__file__).resolve().parents[3]
MODULE_CLI = REPO / "services/dll-poc/module/module.mjs"
NODE = shutil.which("node")
TENANT = "00000000-0000-0000-0000-000000000001"
BASE_KITS = ["platform-core-kit", "entry-permission-kit", "station-data-link-kit", "upload-validation-kit",
             "import-pipeline-kit", "generic-forms-kit", "audit-edit-kit"]

# One start: the patched lifespan (entry directory with the modules, self-check at start), then the self-check run again
# after an optional change to a module file, as the gate re-runs it while it fails.
START = r"""
import asyncio, json, sys
from pathlib import Path
import app.main as m
from app import selfcheck
system, tamper = Path(sys.argv[1]), sys.argv[2]
static = selfcheck.static_findings
selfcheck.static_findings = lambda *a, **k: static(*a, roots=(("backend/", str(system / "backend") + "/"), ("kits/", str(system / "kits") + "/")), **k)
async def reachable(*_):
    return True, set(), {}, True
async def no_schema(*_):
    return None, None
async def nothing():
    return None
selfcheck.collect_database, selfcheck.collect_schema = reachable, no_schema
m.database.init_db, m.database.close_db = nothing, nothing
async def main():
    async with m.lifespan(m.app):
        at_start = m.SELFCHECK.result
        if tamper:
            Path(tamper).write_text(Path(tamper).read_text(encoding="utf-8") + "\n# changed after start\n", encoding="utf-8")
        again = await m.run_selfcheck()
    entries = sorted(f"{e['kitId']}:{e['key']}" for e in m.app.state.ep_directory.document["entryPoints"])
    print(json.dumps({"report": m.MODULES, "atStart": at_start, "again": again, "entries": entries}, ensure_ascii=False))
asyncio.run(main())
"""


def run(command, **kwargs):
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", **kwargs)
    if result.returncode != 0:
        raise AssertionError(f"{command[:3]} failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


@unittest.skipUnless(NODE, "needs node")
class MeasureSelfCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="dll-measure-")
        cls.root = Path(cls.tmp.name)
        recipe = cls.root / "recipe.json"
        recipe.write_text(json.dumps({"recipeVersion": "0.2.0", "name": "dll-poc-base", "sourceManifest": "form-analysis.kit-manifest.json",
                                      "database": {"engine": "postgresql"}, "enabledKits": BASE_KITS}), encoding="utf-8")
        env = dict(os.environ, PREVIEW_PYTHON=sys.executable)
        cls.system = cls.root / "system"
        run([NODE, str(REPO / "services/dll-poc/module/assemble-modular.mjs"), str(cls.system), "--recipe", str(recipe),
             "--measure-selfcheck"], env=env)
        cls.formal = cls.root / "formal"
        run([NODE, str(REPO / "services/dll-poc/module/assemble-modular.mjs"), str(cls.formal), "--recipe", str(recipe)], env=env)
        cls.keys = {}
        for name in ("root", "other"):
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            private, public = cls.root / f"{name}.key.pem", cls.root / f"{name}.pub.pem"
            private.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
            public.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
            cls.keys[name] = (private, public)
        cls.sequence = 0

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        self.modules = Path(tempfile.mkdtemp(dir=self.root, prefix="modules-"))
        run([NODE, str(MODULE_CLI), "build", "--kit", "logs-ops-kit", "--version", "1.0.0", "--modules", str(self.modules)])

    def lock(self, key="root"):
        type(self).sequence += 1
        run([NODE, str(MODULE_CLI), "lock", "--modules", str(self.modules), "--system", "dll-poc-base", "--sequence", str(self.sequence),
             "--key", str(self.keys[key][0]), "logs-ops-kit@1.0.0"])

    def start(self, tamper="", **extra):
        state = Path(tempfile.mkdtemp(dir=self.root, prefix="state-"))
        env = dict(os.environ, MODULES_DIR=str(self.modules), LICENSE_ROOT_KEY_FILE=str(self.keys["root"][1]),
                   SYSTEM_MANIFEST_FILE=str(self.system / "system-manifest.json"), SYSTEM_KITS_DIR=str(self.system / "kits"),
                   MODULES_STATE_DIR=str(state), SELFCHECK_FILE=str(state / "selfcheck.json"),
                   DATABASE_URL="postgresql+asyncpg://poc:poc@127.0.0.1:1/poc", DEFAULT_TENANT_ID=TENANT,
                   SECRET_KEY="poc-only-secret-key-0123456789abcdef", ENTRY_PERMISSION_JWT_SECRET="poc-only-jwt-secret-0123456789abcdef",
                   PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8", **extra)
        out = run([sys.executable, "-B", "-c", START, str(self.system), tamper], cwd=self.system / "backend", env=env)
        result = json.loads(out.strip().splitlines()[-1])
        result["shipped"] = json.loads((self.system / "permissions/entry_points.json").read_text(encoding="utf-8"))
        return result

    @staticmethod
    def checks(result):
        return [(f["kit"], f["check"]) for f in result["findings"]]

    def test_1_the_base_system_without_modules_passes(self):
        result = self.start()
        self.assertEqual(result["report"]["loaded"], [])
        self.assertEqual(result["atStart"]["status"], "passed", result["atStart"])

    def test_2_a_loaded_module_passes_with_its_entry_points_and_contract_added(self):
        self.lock()
        result = self.start()
        self.assertEqual([item["kit"] for item in result["report"]["loaded"]], ["logs-ops-kit"])
        self.assertEqual(result["atStart"]["status"], "passed", result["atStart"])
        self.assertTrue(any(e.startswith("logs-ops-kit:") for e in result["entries"]), "the middleware loaded the module's entry points")
        self.assertFalse(any(e["kitId"] == "logs-ops-kit" for e in result["shipped"]["entryPoints"]),
                         "the shipped permission directory is not changed: the merged one is written to MODULES_STATE_DIR")

    def test_3_a_refused_module_fails_the_self_check_unless_serving_the_base_was_chosen(self):
        self.lock(key="other")
        failed = self.start()
        self.assertEqual(failed["report"]["loaded"], [])
        self.assertEqual(failed["atStart"]["status"], "failed")
        # A list signed by another key is refused as a whole, so the finding names no single Kit.
        self.assertEqual([check for _, check in self.checks(failed["atStart"])], ["module-refused"])
        base = self.start(MODULES_REFUSAL="serve-base")
        self.assertEqual(base["atStart"]["status"], "passed", "serve-base serves the base system without the refused module")

    def test_4_a_module_file_changed_after_start_fails_the_next_self_check(self):
        self.lock()
        target = self.modules / "logs-ops-kit/1.0.0/src/app/api/routes_log_files.py"
        result = self.start(tamper=str(target))
        self.assertEqual(result["atStart"]["status"], "passed", result["atStart"])
        self.assertIn(("logs-ops-kit", "module-integrity"), [(f["kit"], f["check"]) for f in result["again"]])

    def test_5_only_the_measurement_variant_carries_the_stand_in(self):
        """The formal self-check (D182) is not touched: the variant only changes the assembled main.py, and only on request."""
        self.assertEqual((REPO / "services/package/templates/selfcheck.py").read_bytes(), (self.system / "backend/app/selfcheck.py").read_bytes())
        formal = (self.formal / "backend/app/main.py").read_text(encoding="utf-8")
        measured = (self.system / "backend/app/main.py").read_text(encoding="utf-8")
        self.assertNotIn("selfcheck_modules", formal)
        self.assertFalse((self.formal / "backend/app/selfcheck_modules.py").exists())
        self.assertEqual(measured.count("MEASUREMENT ONLY (D245)"), 3)
        manifest = json.loads((self.system / "system-manifest.json").read_text(encoding="utf-8"))
        self.assertIn("backend/app/selfcheck_modules.py", [f["path"] for f in manifest["files"]])
        self.assertTrue(any("MEASUREMENT ONLY" in note for note in manifest["notProvided"]))


if __name__ == "__main__":
    unittest.main()
