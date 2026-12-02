"""PoC-1 (D245): a patch made by the Composer side (Node) is accepted by the system side (Python) only when it is intact.

Why it matters: the system decides by fingerprints (D229). If the Composer side and the system computed a definition's
fingerprint differently, every patch would look like a site change or an unknown base, so the two must agree byte for
byte, on the real platform-core-kit code. And a patch that is not signed by the root key, or not for this system, or whose
definitions do not match what was signed, must never reach the database.

Needs the runtime packages pinned in services/preview/requirements.txt (no database) and Node:
    PREVIEW_PYTHON=<that python> <that python> -B -m unittest services/dll-poc/tests/test_patch_verify.py -v
"""
import copy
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
NODE = shutil.which("node")
SYSTEM = "dll-poc-base"


def run(command, **kwargs):
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", **kwargs)
    if result.returncode != 0:
        raise AssertionError(f"{command[:3]} failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


@unittest.skipUnless(NODE, "needs node")
class PatchAcrossLanguages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="dll-patch-")
        root = cls.root = Path(cls.tmp.name)
        recipe = root / "recipe.json"
        recipe.write_text(json.dumps({"recipeVersion": "0.2.0", "name": SYSTEM, "sourceManifest": "form-analysis.kit-manifest.json",
                                      "database": {"engine": "postgresql"},
                                      "enabledKits": ["platform-core-kit", "entry-permission-kit", "generic-forms-kit", "audit-edit-kit",
                                                      "station-data-link-kit", "upload-validation-kit", "import-pipeline-kit"]}), encoding="utf-8")
        run([NODE, str(REPO / "services/package/assemble-system.mjs"), str(root / "system"), "--recipe", str(recipe)],
            env=dict(os.environ, PREVIEW_PYTHON=sys.executable))
        os.environ.update({"DATABASE_URL": "postgresql+asyncpg://poc:poc@127.0.0.1:1/poc", "SECRET_KEY": "poc-only-secret-key-0123456789abcdef",
                           "ENTRY_PERMISSION_JWT_SECRET": "poc-only-jwt-secret-0123456789abcdef",
                           "DEFAULT_TENANT_ID": "00000000-0000-0000-0000-000000000001"})
        sys.path[:0] = [str(root / "system/backend"), str(REPO / "services/dll-poc/patch")]
        cls.keys = {}
        for name in ("root", "other"):
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)   # test keys, made here and never stored
            (root / f"{name}.key.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                                     serialization.NoEncryption()))
            cls.keys[name] = key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        # The same update as services/dll-poc/tests/patch.test.mjs, written by the Composer side's CLI.
        base = REPO / "fixtures/aov-merge/b/v5.valid.json"
        doc = json.loads(base.read_text(encoding="utf-8"))
        doc["forms"][0]["fields"][1]["name"] = "工單編號"
        doc["forms"][1]["fields"].append({"id": "new-field", "name": "備註", "type": "text", "required": False, "isKey": False})
        doc["forms"].append({"id": "new-form", "name": "新表單", "fields": [{"id": "lot", "name": "批號", "type": "text", "required": True, "isKey": True}]})
        (root / "v2.json").write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        cls.patch_file = root / "patch.json"
        run([NODE, str(REPO / "services/dll-poc/patch/recipe-patch.mjs"), str(base), str(root / "v2.json"), "--out", str(cls.patch_file),
             "--system", SYSTEM, "--key", str(root / "root.key.pem")])
        cls.bytes = cls.patch_file.read_bytes()
        cls.signature = Path(f"{cls.patch_file}.sig").read_text(encoding="ascii")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()
        sys.path[:] = [p for p in sys.path if not p.startswith(str(cls.root)) and not p.endswith("patch")]

    def test_the_composer_side_fingerprint_is_the_one_the_system_computes(self):
        from app.form_data import delivered
        patch = json.loads(self.bytes)
        self.assertEqual(len(patch["forms"]), 3)
        for item in patch["forms"]:
            self.assertEqual(item["targetStamp"], delivered.stamp(item["definition"]), item["code"])

    def test_an_intact_patch_is_accepted_with_every_definition_checked(self):
        import apply_patch
        patch = apply_patch.verify(self.bytes, self.signature, self.keys["root"], SYSTEM)
        self.assertEqual([(item["op"], form["code"]) for item, form in apply_patch.definitions(patch)],
                         [("update", "example-form"), ("update", "example-form-2"), ("add", "new-form")])

    def test_a_patch_signed_by_another_key_or_changed_after_signing_is_refused(self):
        import apply_patch
        from app.form_data.definition import Rejected
        with self.assertRaisesRegex(Rejected, "簽章不符"):
            apply_patch.verify(self.bytes, self.signature, self.keys["other"], SYSTEM)
        with self.assertRaisesRegex(Rejected, "簽章不符"):
            apply_patch.verify(self.bytes.replace("工單編號".encode(), "工單號碼".encode()), self.signature, self.keys["root"], SYSTEM)

    def test_a_patch_for_another_system_is_refused(self):
        import apply_patch
        from app.form_data.definition import Rejected
        with self.assertRaisesRegex(Rejected, "another"):
            apply_patch.verify(self.bytes, self.signature, self.keys["root"], "another")

    def test_definitions_that_do_not_match_their_fingerprint_or_the_system_rules_are_refused(self):
        import apply_patch
        from app.form_data.definition import Rejected
        patch = json.loads(self.bytes)
        changed = copy.deepcopy(patch)
        changed["forms"][0]["definition"]["recordFields"][0]["label"] = "簽章之後才改"
        with self.assertRaisesRegex(Rejected, "指紋不符"):
            apply_patch.definitions(changed)
        broken = copy.deepcopy(patch)
        broken["forms"][0]["definition"]["recordFields"][0]["type"] = "blob"
        with self.assertRaisesRegex(Rejected, "表單定義無法使用"):
            apply_patch.definitions(broken)


if __name__ == "__main__":
    unittest.main()
