"""PoC-1 (D245): a Recipe patch applied to a deployed system's forms on a real PostgreSQL, under the D229 rules.

Why it matters: an AoV update should reach a running system without a new package (no re-assembly, no image, no license),
but never at the cost of what the site changed. So a patch may only take a delivered form from the version it was made
from to the next one, through the same publish path an installation uses, all or nothing.

Runs in the services/dbtests harness (README there): copy this file, services/dll-poc/patch/apply_patch.py and
apply_main.py into the harness's dbtests/ directory, next to support.py. All data is synthetic.
"""
import copy
import json
import os
import secrets
import tempfile
from pathlib import Path

from app.form_data import delivered
from app.form_data.definition import Rejected

from apply_patch import apply_patch
from support import DbCase


def field(key, label, kind="string", **extra):
    return {"fieldKey": key, "sourceName": label, "label": label, "type": kind, "required": False, **extra}


def lot_form(code):
    return {"code": code, "name": "分條檢驗", "itemFields": None, "uniqueKeyFields": ["lot_no"], "recordFields": [
        {**field("lot_no", "批號"), "required": True}, field("grade", "等級", options=["A", "B"]), field("width", "寬度", "decimal", min="0")]}


def patch_of(*items, system="dbtests"):
    return {"format": "composer-recipe-patch", "formatVersion": 1, "systemId": system, "forms": list(items),
            "base": {"sha256": "0" * 64, "version": 6}, "target": {"sha256": "1" * 64, "version": 6}, "nodes": [], "edges": [], "notApplied": []}


def update(before, after):
    return {"op": "update", "code": after["code"], "name": after["name"], "baseStamp": delivered.stamp(before),
            "targetStamp": delivered.stamp(after), "definition": after}


def add(form):
    return {"op": "add", "code": form["code"], "name": form["name"], "baseStamp": None, "targetStamp": delivered.stamp(form), "definition": form}


class ApplyPatchTests(DbCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        tag = secrets.token_hex(4)
        self.v1 = lot_form("pa-" + tag)
        # v2: first-tier changes only (D214): a new label, a new option, a new optional field, a looser limit.
        self.v2 = copy.deepcopy(self.v1)
        self.v2["recordFields"][1]["label"] = "品質等級"
        self.v2["recordFields"][1]["options"] = ["A", "B", "C"]
        self.v2["recordFields"].append(field("operator", "作業員"))
        del self.v2["recordFields"][2]["min"]
        self.code = self.v1["code"]

    async def install(self, *forms):
        """What the system was installed with (D229), so the patch has a delivered version to start from."""
        for old in self.folder.glob("*.json"):
            old.unlink()
        for form in forms:
            (self.folder / f"{form['code']}.json").write_text(json.dumps(form, ensure_ascii=False), encoding="utf-8")
        return await delivered.publish_delivered(self.Session, self.tenant_id, self.folder)

    async def versions(self, code):
        return await self.sql("select v.version, v.status, v.created_by, v.reason_text, v.record_fields from station_schemas v "
                              "join stations s on s.id = v.station_id where s.tenant_id = :t and s.code = :c order by v.version",
                              t=self.tenant_id, c=code)

    async def test_an_aov_update_reaches_the_installed_form_as_a_new_delivered_version(self):
        await self.install(self.v1)
        result = await apply_patch(self.Session, self.tenant_id, patch_of(update(self.v1, self.v2)))
        self.assertEqual(result, {"published": [self.code], "unchanged": []})
        rows = await self.versions(self.code)
        self.assertEqual([(r.version, r.status, r.created_by) for r in rows],
                         [(1, "retired", "composer-delivery"), (2, "published", "composer-delivery")])
        # Marked as the delivery's, so the next installation or patch knows the site did not change it (D229).
        self.assertEqual(rows[1].reason_text, delivered.stamp(self.v2))
        self.assertEqual(rows[1].record_fields, self.v2["recordFields"])

    async def test_a_new_form_in_the_aov_is_created_and_published(self):
        await self.install(self.v1)
        new = lot_form("pn-" + secrets.token_hex(4))
        result = await apply_patch(self.Session, self.tenant_id, patch_of(add(new)))
        self.assertEqual(result["published"], [new["code"]])
        self.assertEqual([(r.version, r.status) for r in await self.versions(new["code"])], [(1, "published")])

    async def test_applying_the_same_patch_twice_changes_nothing_the_second_time(self):
        await self.install(self.v1)
        patch = patch_of(update(self.v1, self.v2))
        await apply_patch(self.Session, self.tenant_id, patch)
        self.assertEqual(await apply_patch(self.Session, self.tenant_id, patch), {"published": [], "unchanged": [self.code]})
        self.assertEqual(len(await self.versions(self.code)), 2)

    async def test_a_form_changed_on_site_is_never_overwritten_and_nothing_else_is_written(self):
        await self.install(self.v1)
        station = (await self.sql("select id from stations where tenant_id = :t and code = :c", t=self.tenant_id, c=self.code))[0].id
        site = copy.deepcopy(self.v1["recordFields"])
        site[2]["label"] = "現場改的寬度"
        _, schema_id = await self.draft(site, station_id=station, unique=self.v1["uniqueKeyFields"])
        await self.publish(schema_id)
        new = lot_form("pn-" + secrets.token_hex(4))
        with self.assertRaises(Rejected) as raised:
            await apply_patch(self.Session, self.tenant_id, patch_of(update(self.v1, self.v2), add(new)))
        self.assertIn("現場已改過", str(raised.exception))
        self.assertEqual(len(await self.versions(self.code)), 2)       # the site's version stays the published one
        self.assertEqual(await self.versions(new["code"]), [])          # all or nothing: the harmless form is not created

    async def test_a_second_tier_change_is_refused_because_nobody_confirms_its_impact(self):
        await self.install(self.v1)
        stricter = copy.deepcopy(self.v1)
        stricter["recordFields"][1]["required"] = True
        with self.assertRaises(Rejected) as raised:
            await apply_patch(self.Session, self.tenant_id, patch_of(update(self.v1, stricter)))
        self.assertIn("不能直接發布", str(raised.exception))
        self.assertEqual(len(await self.versions(self.code)), 1)

    async def test_a_patch_made_from_another_delivered_version_is_refused(self):
        """The site has v2 delivered; a patch made from v1 (an older copy of the AoV) must not be applied over it."""
        await self.install(self.v1)
        await apply_patch(self.Session, self.tenant_id, patch_of(update(self.v1, self.v2)))
        v3 = copy.deepcopy(self.v2)   # a first-tier change from what the site has, so only the base check can refuse it
        v3["name"] = "分條檢驗（新）"
        with self.assertRaises(Rejected) as raised:
            await apply_patch(self.Session, self.tenant_id, patch_of(update(self.v1, v3)))
        self.assertIn("不是從這套系統目前的交付版本產生的", str(raised.exception))
        self.assertEqual(len(await self.versions(self.code)), 2)

    async def test_a_patch_adding_a_form_the_delivery_already_made_is_refused(self):
        await self.install(self.v1)
        with self.assertRaises(Rejected) as raised:
            await apply_patch(self.Session, self.tenant_id, patch_of(add(self.v2)))
        self.assertIn("差異包把它當新表單", str(raised.exception))

    async def test_a_definition_that_does_not_match_its_fingerprint_is_refused_before_any_lock(self):
        await self.install(self.v1)
        item = update(self.v1, self.v2)
        item["definition"] = copy.deepcopy(item["definition"])
        item["definition"]["recordFields"][0]["label"] = "被改過"
        with self.assertRaises(Rejected) as raised:
            await apply_patch(self.Session, self.tenant_id, patch_of(item))
        self.assertIn("指紋不符", str(raised.exception))
        self.assertEqual(len(await self.versions(self.code)), 1)

    # ---- the M2 entry point: what an operator runs inside the backend container (patch/apply_main.py) -------------------

    async def entry_point(self, patch, *, key=None, system="dbtests"):
        """Runs apply_main.py as its own process, as `docker compose exec backend` does. The patch is signed by a key made
        here; the trusted root key, the system id and the tenant come from files and variables, as in the container."""
        import base64, subprocess, sys
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        signer = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        trusted = key or signer
        (self.folder / "root.pem").write_bytes(trusted.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
        (self.folder / "manifest.json").write_text(json.dumps({"systemId": system}), encoding="utf-8")
        data = json.dumps(patch, ensure_ascii=False).encode("utf-8")
        (self.folder / "p.json").write_bytes(data)
        (self.folder / "p.json.sig").write_text(base64.b64encode(signer.sign(data, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32),
                                                                            hashes.SHA256())).decode() + "\n", encoding="ascii")
        env = dict(os.environ, LICENSE_ROOT_KEY_FILE=str(self.folder / "root.pem"), SYSTEM_MANIFEST_FILE=str(self.folder / "manifest.json"),
                   DEFAULT_TENANT_ID=str(self.tenant_id), BACKEND_DIR="/work/backend")
        done = subprocess.run([sys.executable, "-B", str(Path(__file__).with_name("apply_main.py")), str(self.folder / "p.json")],
                              capture_output=True, text=True, encoding="utf-8", env=env)
        return done.returncode, json.loads(done.stdout.strip().splitlines()[-1])

    async def test_the_entry_point_applies_a_signed_patch_and_says_what_it_published(self):
        await self.install(self.v1)
        code, out = await self.entry_point(patch_of(update(self.v1, self.v2)))
        self.assertEqual((code, out["status"], out["published"]), (0, "applied", [self.code]), out)
        self.assertEqual(len(await self.versions(self.code)), 2)

    async def test_the_entry_point_refuses_a_patch_the_root_key_did_not_sign_and_writes_nothing(self):
        from cryptography.hazmat.primitives.asymmetric import rsa
        await self.install(self.v1)
        code, out = await self.entry_point(patch_of(update(self.v1, self.v2)), key=rsa.generate_private_key(public_exponent=65537, key_size=2048))
        self.assertEqual((code, out["status"]), (2, "rejected"), out)
        self.assertEqual(len(await self.versions(self.code)), 1)

    async def test_the_entry_point_refuses_a_patch_for_another_system(self):
        await self.install(self.v1)
        code, out = await self.entry_point(patch_of(update(self.v1, self.v2), system="another-system"))
        self.assertEqual((code, out["status"]), (2, "rejected"), out)
        self.assertEqual(len(await self.versions(self.code)), 1)

    async def test_the_entry_point_reports_a_conflict_as_rejected_with_the_reason(self):
        await self.install(self.v1)
        stricter = copy.deepcopy(self.v1)
        stricter["recordFields"][1]["required"] = True
        code, out = await self.entry_point(patch_of(update(self.v1, stricter)))
        self.assertEqual((code, out["status"]), (2, "rejected"), out)
        self.assertIn("不能直接發布", out["reason"])
