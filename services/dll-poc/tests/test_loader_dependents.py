"""PoC-2 (D245): a module that is refused late (import error or route mismatch) provides nothing, so a module that
needed what it provided must not be added to the application either.

Runs module_loader.load_modules directly on two hand-made modules and a throwaway root key; no assembled system needed.
"""
import base64
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

LOADER = Path(__file__).resolve().parents[1] / "module" / "module_loader.py"

ROUTER = '''from fastapi import APIRouter
router = APIRouter()

@router.get("/{name}")
async def read():
    return {{}}
'''

RUN = r"""
import json, sys
from pathlib import Path
from fastapi import FastAPI
import module_loader
app = FastAPI()
report = module_loader.load_modules(app, sys.argv[1], root_public_key_pem=Path(sys.argv[2]).read_text(encoding="utf-8"),
                                    system_id="poc", base_capabilities={}, schema_heads={})
print(json.dumps({"loaded": [m["kit"] for m in report["loaded"]],
                  "refused": [[r["kit"], r["code"]] for r in report["refused"]],
                  "routes": sorted(r.path for r in app.routes if r.path.startswith("/api/")),
                  "imported": sorted(n for n in sys.modules if n.startswith("app.api.routes_"))}))
"""


def module(root, kit, name, *, provides=(), consumes=(), declared_path=None, source=None, spoil=None):
    """One module on disk; returns its entry for the module list."""
    target = root / kit / "1.0.0"
    (target / "src/app/api").mkdir(parents=True)
    (target / f"src/app/api/routes_{name}.py").write_text(source or ROUTER.format(name=name), encoding="utf-8")
    capability = lambda item: {"capability": item, "major": 1, "kind": "api"}
    document = {"format": "composer-kit-module", "formatVersion": 1, "kit": kit, "version": "1.0.0",
                "platformApi": {"major": 1, "minor": 0},
                "routers": [{"module": f"app.api.routes_{name}", "prefix": "/api", "tenantScoped": False}],
                "entryPoints": [{"key": name, "label": name, "access": "read", "defaultRoles": ["admin"],
                                 "routes": [{"method": "GET", "path": declared_path or f"/api/{name}"}]}],
                "provides": [capability(item) for item in provides], "consumes": [capability(item) for item in consumes],
                "schema": None}
    if spoil:
        spoil(document)
    (target / "module.json").write_text(json.dumps(document), encoding="utf-8")
    files = [{"path": path.relative_to(target).as_posix(), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
             for path in sorted(target.rglob("*")) if path.is_file()]
    return {"kit": kit, "version": "1.0.0", "files": files}


class Dependents(unittest.TestCase):
    def load(self, *entries_of):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        with tempfile.TemporaryDirectory(prefix="dll-poc-dep-") as tmp:
            tmp = Path(tmp)
            modules, base = tmp / "modules", tmp / "base"
            (base / "app/api").mkdir(parents=True)
            (base / "app/__init__.py").write_text("", encoding="utf-8")
            (base / "app/api/__init__.py").write_text("", encoding="utf-8")
            (base / "module_loader.py").write_bytes(LOADER.read_bytes())
            modules.mkdir()
            entries = [build(modules) for build in entries_of]
            lock = json.dumps({"format": "composer-kit-module-lock", "formatVersion": 1, "systemId": "poc", "sequence": 1,
                               "modules": entries}).encode("utf-8")
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)   # throwaway, never written with the private half
            signature = key.sign(lock, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256())
            (modules / "modules.lock.json").write_bytes(lock)
            (modules / "modules.lock.sig").write_text(base64.b64encode(signature).decode("ascii"), encoding="ascii")
            (tmp / "root.pem").write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM,
                                                                         serialization.PublicFormat.SubjectPublicKeyInfo))
            done = subprocess.run([sys.executable, "-B", "-c", RUN, str(modules), str(tmp / "root.pem")], cwd=base,
                                  capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(done.returncode, 0, done.stderr)
            return json.loads(done.stdout.strip().splitlines()[-1])

    def test_both_load_when_the_provider_is_sound(self):
        result = self.load(lambda root: module(root, "aa-kit", "aa", provides=["aa.read"]),
                           lambda root: module(root, "bb-kit", "bb", consumes=["aa.read"]))
        self.assertEqual(result["loaded"], ["aa-kit", "bb-kit"])
        self.assertEqual(result["routes"], ["/api/aa", "/api/bb"])

    def test_a_module_loses_its_place_when_its_provider_fails_the_route_check(self):
        # aa serves /api/aa but declares another path, so it is refused after import; bb needed what aa provided.
        for order in ("provider first", "dependent first"):
            with self.subTest(order):
                provider = lambda root: module(root, "aa-kit", "aa", provides=["aa.read"], declared_path="/api/other")
                dependent = lambda root: module(root, "bb-kit", "bb", consumes=["aa.read"])
                result = self.load(*((provider, dependent) if order == "provider first" else (dependent, provider)))
                self.assertEqual(result["loaded"], [])
                self.assertEqual(sorted(result["refused"]), [["aa-kit", "route"], ["bb-kit", "dependency"]])
                self.assertEqual(result["routes"], [], "nothing of either module is served")
                self.assertEqual(result["imported"], [], "the code of a refused module does not stay loaded")

    def test_a_module_loses_its_place_when_its_provider_cannot_be_imported(self):
        result = self.load(lambda root: module(root, "aa-kit", "aa", provides=["aa.read"], source="raise RuntimeError('broken')\n"),
                           lambda root: module(root, "bb-kit", "bb", consumes=["aa.read"]),
                           lambda root: module(root, "cc-kit", "cc"))
        self.assertEqual(result["loaded"], ["cc-kit"], "a module that needs nothing from the broken one still loads")
        self.assertEqual(sorted(result["refused"]), [["aa-kit", "import"], ["bb-kit", "dependency"]])
        self.assertEqual(result["routes"], ["/api/cc"])

    def test_a_module_may_import_its_provider_wherever_the_list_puts_it(self):
        # bb's code imports aa's: the same two sound modules must load whichever the list names first.
        importing = "from app.api.routes_aa import router as provider\n" + ROUTER.format(name="bb")
        provider = lambda root: module(root, "aa-kit", "aa", provides=["aa.read"])
        dependent = lambda root: module(root, "bb-kit", "bb", consumes=["aa.read"], source=importing)
        for order in ((provider, dependent), (dependent, provider)):
            with self.subTest("provider first" if order[0] is provider else "dependent first"):
                result = self.load(*order)
                self.assertEqual(sorted(result["loaded"]), ["aa-kit", "bb-kit"], result["refused"])
                self.assertEqual(result["routes"], ["/api/aa", "/api/bb"])

    def test_a_malformed_contract_refuses_that_module_and_the_start_goes_on(self):
        spoiled = {"provides without a name": lambda d: d.update(provides=[{}]),
                   "consumes without a version": lambda d: d.update(consumes=[{"capability": "x"}]),
                   "provides not a list": lambda d: d.update(provides="aa.read"),
                   "entry point without routes": lambda d: d["entryPoints"][0].pop("routes"),
                   "route without a path": lambda d: d["entryPoints"][0]["routes"][0].pop("path"),
                   "routers not a list": lambda d: d.update(routers=1),
                   "no routers": lambda d: d.update(routers=[]),
                   "router without a prefix": lambda d: d["routers"][0].pop("prefix"),
                   "schema without revisions": lambda d: d.update(schema={"branch": "aa"})}
        for name, spoil in spoiled.items():
            with self.subTest(name):
                result = self.load(lambda root: module(root, "aa-kit", "aa", spoil=spoil), lambda root: module(root, "cc-kit", "cc"))
                self.assertEqual(result["refused"], [["aa-kit", "contract"]])
                self.assertEqual(result["loaded"], ["cc-kit"], "the sound module is still served")
                self.assertEqual(result["imported"], ["app.api.routes_cc"], "the refused module was never imported")


if __name__ == "__main__":
    unittest.main()
