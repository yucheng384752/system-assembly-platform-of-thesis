"""Forms the Composer delivered with the system: published at installation, and never over what was changed on site (D229).

The assembler (services/package/delivered-forms.mjs) turns each form of the Composer flow document into a definition
file in app/form_definitions_delivered/<code>.json, in the format of the forms a Kit ships with (app.form_data.bundled):
{"code", "name", "recordFields", "itemFields", "uniqueKeyFields"}. They are published by the same publish service as
every other form (contract 3.3); nothing here creates a table itself.

Unlike a Kit's forms, a delivered form belongs to the site once it is installed: people may change it on the forms
screen. So every version this module saves is marked (created_by DELIVERED, reason_text the fingerprint of the
definition it came from), and running the installation again (an upgrade, D213) decides by that mark:

- no form with this code: create and publish it;
- the definition is the one last delivered: leave the form alone, whatever was changed on site;
- the definition changed and the form was not changed on site since: publish it as a new version, if every change is
  of the first tier (D214); a second-tier change needs a person to see and confirm its impact check, and an engineer's
  change (a field removed, a type changed, other keys) cannot be published over the form at all;
- otherwise (changed on site, a draft waiting, or the code taken by a form that was not delivered): a conflict.

Everything is checked first; when there is any conflict nothing is written and the installation fails with every form
named and why. Never skipped silently.
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

from sqlalchemy import select

from .bundled import read_bundled
from .definition import Rejected
from .publish import publish
from .tiers import classify, describe, tier_of

DIRECTORY = Path(__file__).resolve().parent.parent / "form_definitions_delivered"
DELIVERED = "composer-delivery"


def stamp(form):
    """What a delivered version records of the definition it came from: a SHA-256 of the definition, canonical JSON."""
    canonical = json.dumps({key: form[key] for key in ("name", "recordFields", "itemFields", "uniqueKeyFields")},
                           ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return "delivery sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def _plan(db, tenant_id, form):
    """("create" | "update" | None, reason of a conflict or None) for one delivered form. Reads only."""
    from app.models.station import Station, StationSchema

    station = (await db.execute(select(Station).where(
        Station.tenant_id == tenant_id, Station.code == form["code"]))).scalar_one_or_none()
    if station is None:
        return "create", None
    named = f"表單「{form['name']}」（{form['code']}）"
    versions = (await db.execute(select(StationSchema).where(StationSchema.station_id == station.id)
                                 .order_by(StationSchema.version))).scalars().all()
    delivered = [version for version in versions if version.created_by == DELIVERED]
    if not delivered:
        return None, f"{named}：系統裡已有這個代碼的表單，但不是由設定交付包建立的，交付包的定義沒有套用"
    last = delivered[-1]
    if last.reason_text == stamp(form):
        return None, None
    published = next((version for version in versions if version.status == "published"), None)
    if versions[-1].id != last.id or published is None or published.id != last.id:
        changed_by = versions[-1].created_by or "現場"
        return None, (f"{named}：設定交付包帶來了新的定義，但這張表單在現場已改過（版本 {versions[-1].version}，"
                      f"{changed_by}），交付包的定義沒有套用，現場的版本保留")
    shipped = SimpleNamespace(record_fields=form["recordFields"], item_fields=form["itemFields"],
                              unique_key_fields=form["uniqueKeyFields"])
    changes = classify(published, shipped)
    if tier_of(changes) != 1:
        names = {field["fieldKey"]: field.get("label") or field["fieldKey"] for field in form["recordFields"]}
        wanted = [describe(change, names) for change in changes if change.tier != 1]
        return None, (f"{named}：設定交付包的新定義有安裝時不能直接發布的變更（"
                      f"{'；'.join(wanted)}），需要在表單畫面上確認或由工程師處理")
    return "update", None


async def publish_delivered(sessions, tenant_id, directory=DIRECTORY):
    """Publish the delivered forms for this tenant under the rules above. sessions() gives a database session as an
    async context manager. Returns the codes published by this call; raises Rejected naming every conflict, having
    written nothing. A system delivered without forms has no such directory: nothing is read or written."""
    try:
        forms = read_bundled(directory)   # the same checks as a Kit's definitions; the assembler has run them already
    except Rejected as error:
        raise Rejected(f"設定交付包的表單定義無法使用：{error}") from None
    if not forms:
        return []
    from sqlalchemy import func
    from app.models.station import Station, StationSchema

    plans, conflicts = [], []
    async with sessions() as db:
        for form in forms:
            action, conflict = await _plan(db, tenant_id, form)
            if conflict:
                conflicts.append(conflict)
            elif action:
                plans.append(form)
    if conflicts:
        raise Rejected("設定交付包的表單無法套用，這次沒有寫入任何表單：" + "；".join(conflicts))
    published = []
    for form in plans:
        async with sessions() as db:
            station = (await db.execute(select(Station).where(
                Station.tenant_id == tenant_id, Station.code == form["code"]))).scalar_one_or_none()
            if station is None:
                station = Station(tenant_id=tenant_id, code=form["code"], name=form["name"],
                                  has_items=form["itemFields"] is not None)
                db.add(station)
                await db.flush()
            latest = await db.scalar(select(func.max(StationSchema.version)).where(StationSchema.station_id == station.id))
            schema = StationSchema(station_id=station.id, version=(latest or 0) + 1, status="draft", is_active=False,
                                   record_fields=form["recordFields"], item_fields=form["itemFields"],
                                   unique_key_fields=form["uniqueKeyFields"], created_by=DELIVERED,
                                   reason_text=stamp(form))
            db.add(schema)
            await db.flush()
            # publish commits the form, the draft and the table together, or nothing at all.
            await publish(db, tenant_id=tenant_id, schema_id=schema.id)
            published.append(form["code"])
    return published
