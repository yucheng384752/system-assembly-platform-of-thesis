"""PoC-1 (D245), system side: apply a signed Recipe patch to the forms of a deployed system, without re-assembly.

Not part of any system package. It runs inside an assembled backend (PYTHONPATH = <system>/backend) and reuses the
platform-core-kit publish path of the delivered forms (form_data/delivered.py, D229) unchanged:

- the patch must be signed by the trusted root key (RSA-PSS-SHA256 as licenses, exact bytes) and name this system;
- every definition must pass the same checks as a Kit's form definitions (form_data/bundled.read_bundled) and match the
  fingerprint the patch records for it;
- for each form, delivered._plan takes the code lock and the publish lock and applies the D229 rules (changed on site,
  a second-tier change, a code held by another form: conflict); then, under those locks, one rule more: the last version
  the delivery made must be the one the patch was made from (baseStamp). A patch made from another delivered version is
  a conflict, never applied over it;
- all of it in one transaction; any conflict writes nothing and names every form and why.

The functions with a leading underscore in delivered.py are used on purpose: the PoC must not change kits/ (thread rule),
and copying them would make two versions of the D229 rules. A formal version would move this into delivered.py
(docs/dll-adaptation.md section 9).
"""
import base64
import json
import tempfile
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.form_data import delivered
from app.form_data.bundled import read_bundled
from app.form_data.definition import NotFound, Rejected
from app.form_data.publish import LOCK_NOT_AVAILABLE, LOCK_TIMEOUT_MS, Busy


def verify(patch_bytes, signature_text, root_public_key_pem, system_id):
    """The patch as a dict, or Rejected saying why it cannot be used. Nothing is read from an unverified patch."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    try:
        key = serialization.load_pem_public_key(root_public_key_pem.encode("utf-8"))
        if not isinstance(key, rsa.RSAPublicKey) or key.key_size < 2048:
            raise ValueError("the root key must be RSA of at least 2048 bits, as license.py requires")
        key.verify(base64.b64decode(signature_text.strip(), validate=True), patch_bytes,
                   padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256())
    except (InvalidSignature, ValueError, TypeError):
        raise Rejected("差異包的簽章不符，沒有套用任何變更") from None
    try:
        patch = json.loads(patch_bytes.decode("utf-8"))
    except ValueError:
        raise Rejected("差異包無法讀取，沒有套用任何變更") from None
    if not isinstance(patch, dict) or patch.get("format") != "composer-recipe-patch" or patch.get("formatVersion") != 1:
        raise Rejected("不是第 1 版的差異包，沒有套用任何變更")
    if patch.get("systemId") != system_id:
        raise Rejected(f"差異包是給 {patch.get('systemId')} 的，本系統是 {system_id}，沒有套用任何變更")
    return patch


def definitions(patch):
    """[(item, form)] for every form of the patch, each form checked like a Kit's definition and against its fingerprint."""
    items = patch.get("forms")
    if not isinstance(items, list):
        raise Rejected("差異包沒有表單清單")
    with tempfile.TemporaryDirectory() as folder:
        for item in items:
            code = item.get("code") if isinstance(item, dict) else None
            definition = item.get("definition") if isinstance(item, dict) else None
            if not isinstance(definition, dict) or definition.get("code") != code or not isinstance(code, str):
                raise Rejected(f"差異包的表單 {code} 內容不完整")
            (Path(folder) / f"{code}.json").write_text(json.dumps(definition, ensure_ascii=False), encoding="utf-8")
        try:
            checked = {form["code"]: form for form in read_bundled(folder)}
        except Rejected as error:
            raise Rejected(f"差異包的表單定義無法使用：{error}") from None
    out = []
    for item in sorted(items, key=lambda entry: entry["code"]):   # one lock order, as publish_delivered
        form = checked[item["code"]]
        if delivered.stamp(form) != item.get("targetStamp"):
            raise Rejected(f"{delivered._named(form)}：定義與差異包記錄的指紋不符")
        if item.get("op") not in ("add", "update") or (item["op"] == "add") != (item.get("baseStamp") is None):
            raise Rejected(f"{delivered._named(form)}：差異包的動作不正確")
        out.append((item, form))
    return out


async def _last_delivered_stamp(db, tenant_id, code):
    from app.models.station import Station, StationSchema
    return await db.scalar(select(StationSchema.reason_text).join(Station, Station.id == StationSchema.station_id).where(
        Station.tenant_id == tenant_id, Station.code == code, StationSchema.created_by == delivered.DELIVERED)
        .order_by(StationSchema.version.desc()).limit(1))


async def apply_patch(sessions, tenant_id, patch, lock_timeout_ms=LOCK_TIMEOUT_MS):
    """{"published": [codes], "unchanged": [codes]} or Rejected / Busy having written nothing."""
    forms = definitions(patch)
    current = None
    async with sessions() as db:
        try:
            await db.execute(text(f"SET LOCAL lock_timeout = {int(lock_timeout_ms)}"))
            plans, conflicts, unchanged = [], [], []
            for item, form in forms:
                current = form
                named = delivered._named(form)
                action, conflict = await delivered._plan(db, tenant_id, form)   # takes the locks, applies D229
                if conflict:
                    conflicts.append(conflict)
                    continue
                last = await _last_delivered_stamp(db, tenant_id, form["code"])
                if action is None:
                    unchanged.append(form["code"])   # the target is already the last delivered version
                elif item["op"] == "add" and action != "create":
                    conflicts.append(f"{named}：差異包把它當新表單，但系統裡已有交付建立的版本")
                elif item["op"] == "update" and action != "update":
                    conflicts.append(f"{named}：差異包要修改它，但系統裡沒有這張表單")
                elif item["op"] == "update" and last != item["baseStamp"]:
                    conflicts.append(f"{named}：差異包不是從這套系統目前的交付版本產生的，沒有套用")
                else:
                    plans.append((form, action))
            if conflicts:
                raise Rejected("差異包無法套用，這次沒有寫入任何表單：" + "；".join(conflicts))
            for form, action in plans:
                current = form
                try:
                    await delivered._write(db, tenant_id, form, action)
                except (Rejected, NotFound) as error:
                    raise Rejected(f"差異包無法套用，這次沒有寫入任何表單：{delivered._named(form)}：{error}") from None
            await db.commit()
        except (DBAPIError, Busy) as error:
            await db.rollback()
            code = getattr(getattr(error, "orig", None), "sqlstate", None) or getattr(getattr(error, "orig", None), "pgcode", None)
            if isinstance(error, Busy) or code == LOCK_NOT_AVAILABLE:
                raise Busy(f"{delivered._named(current)}正在被使用，等候逾時；這次沒有寫入任何表單，請稍後再執行一次") from None
            raise
        except BaseException:
            await db.rollback()
            raise
    return {"published": [form["code"] for form, _ in plans], "unchanged": unchanged}
