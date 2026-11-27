"""Forms the Composer delivered with the system: published at installation, and never over what was changed on site (D229).

The assembler (services/package/delivered-forms.mjs) turns each form of the Composer flow document into a definition
file in app/form_definitions_delivered/<code>.json, in the format of the forms a Kit ships with (app.form_data.bundled):
{"code", "name", "recordFields", "itemFields", "uniqueKeyFields"}. They are published by the same publish service as
every other form (contract 3.3); nothing here creates a table itself.

Unlike a Kit's forms, a delivered form belongs to the site once it is installed: people may change it on the forms
screen. So every version this module saves is marked (created_by DELIVERED, reason_text the fingerprint of the
definition it came from, the form's name included), and running the installation again (an upgrade, D213) decides by
that mark:

- no form with this code: create and publish it;
- the definition is the one last delivered: leave the form alone, whatever was changed on site;
- the definition changed and the form was not changed on site since (no other version, no draft, the same name):
  publish it as a new version and take the new name, if every change is of the first tier (D214); a second-tier change
  needs a person to see and confirm its impact check, and an engineer's change (a field removed, a type changed, other
  keys) cannot be published over the form at all;
- otherwise (changed on site, a draft waiting, the code taken by a form that was not delivered, here or in another
  tenant of the deployment): a conflict.

All of it happens in one transaction: every form's code is locked (and an existing form's publish lock taken, the one
the forms screen takes) before its state is read, so what is decided is what is written; the forms are written only
when none is in conflict, and committed together once. Any conflict or refusal rolls everything back and fails the
installation naming every form and why. Never skipped silently.
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError

from .bundled import DIRECTORY as BUNDLED, read_bundled
from .definition import NotFound, Rejected
from .publish import LOCK_NOT_AVAILABLE, LOCK_TIMEOUT_MS, Busy, lock_key, publish
from .tiers import classify, describe, tier_of

DIRECTORY = Path(__file__).resolve().parent.parent / "form_definitions_delivered"
DELIVERED = "composer-delivery"


def stamp(form):
    """What a delivered version records of the definition it came from: a SHA-256 of the definition, canonical JSON."""
    canonical = json.dumps({key: form[key] for key in ("name", "recordFields", "itemFields", "uniqueKeyFields")},
                           ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return "delivery sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def code_lock(code):
    """A form code as the signed 64-bit number of an advisory lock: two installations never decide on one code at once."""
    return int.from_bytes(hashlib.sha256(("delivered-form:" + code).encode("utf-8")).digest()[:8], "big", signed=True)


def _named(form):
    return f"表單「{form['name']}」（{form['code']}）"


def _read(directory):
    try:
        return read_bundled(directory)   # the same checks as a Kit's definitions; the assembler has run them already
    except Rejected as error:
        raise Rejected(f"設定交付包的表單定義無法使用：{error}") from None


def check_overlap(bundled_directory=BUNDLED, delivered_directory=DIRECTORY):
    """Rejected when a delivered form has the code of a form a selected Kit ships with. Run before any form is
    published: otherwise the Kit's definition would be published over the delivered form (or the other way round)."""
    kit = {form["code"]: form for form in read_bundled(bundled_directory)}
    both = [form for form in _read(delivered_directory) if form["code"] in kit]
    if both:
        raise Rejected("設定交付包的表單與功能內附的表單代碼相同，這次沒有寫入任何表單：" + "；".join(
            f"{_named(form)} 與內附的「{kit[form['code']]['name']}」" for form in both))


async def _lock(db, key):
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


async def _plan(db, tenant_id, form):
    """("create" | "update" | None, conflict or None) for one delivered form, with its locks taken. Reads only."""
    from app.models.core.form_table import FormTable
    from app.models.station import Station, StationSchema

    named = _named(form)
    await _lock(db, code_lock(form["code"]))
    station = (await db.execute(select(Station).where(
        Station.tenant_id == tenant_id, Station.code == form["code"]))).scalar_one_or_none()
    # A code is unique across the deployment (the publish registers it for import jobs): a form of another tenant
    # that holds it would refuse the publish halfway, so it is a conflict before anything is written.
    taken = await db.scalar(select(Station.id).join(FormTable, FormTable.station_id == Station.id).where(
        Station.code == form["code"], Station.tenant_id != tenant_id).limit(1))
    if taken is not None:
        return None, f"{named}：這個代碼已被同一套系統裡另一個租戶的已發布表單使用"
    if station is None:
        return "create", None
    # The lock the forms screen takes to save a draft or publish: no one changes this form until the installation has
    # decided and written. Everything about the form is read again once it is held (a rename committed while the
    # installation waited included).
    await _lock(db, lock_key(station.id))
    station = (await db.execute(select(Station).where(Station.id == station.id)
                                .execution_options(populate_existing=True))).scalar_one()
    versions = (await db.execute(select(StationSchema).where(StationSchema.station_id == station.id)
                                 .order_by(StationSchema.version).execution_options(populate_existing=True))).scalars().all()
    delivered = [version for version in versions if version.created_by == DELIVERED]
    if not delivered:
        return None, f"{named}：系統裡已有這個代碼的表單，但不是由設定交付包建立的，交付包的定義沒有套用"
    last = delivered[-1]
    if last.reason_text == stamp(form):
        return None, None
    published = next((version for version in versions if version.status == "published"), None)
    renamed = stamp({"name": station.name, "recordFields": last.record_fields, "itemFields": last.item_fields,
                     "uniqueKeyFields": last.unique_key_fields}) != last.reason_text
    if versions[-1].id != last.id or published is None or published.id != last.id or renamed:
        what = f"名稱改為「{station.name}」" if renamed and versions[-1].id == last.id else \
            f"版本 {versions[-1].version}，{versions[-1].created_by or '現場'}"
        return None, (f"{named}：設定交付包帶來了新的定義，但這張表單在現場已改過（{what}），"
                      f"交付包的定義沒有套用，現場的版本保留")
    shipped = SimpleNamespace(record_fields=form["recordFields"], item_fields=form["itemFields"],
                              unique_key_fields=form["uniqueKeyFields"])
    changes = classify(published, shipped)
    if tier_of(changes) != 1:
        names = {field["fieldKey"]: field.get("label") or field["fieldKey"] for field in form["recordFields"]}
        wanted = [describe(change, names) for change in changes if change.tier != 1]
        return None, (f"{named}：設定交付包的新定義有安裝時不能直接發布的變更（"
                      f"{'；'.join(wanted)}），需要在表單畫面上確認或由工程師處理")
    return "update", None


async def _write(db, tenant_id, form, action):
    """Save and publish one delivered form inside the caller's transaction (its locks are already held)."""
    from app.models.station import Station, StationSchema

    station = (await db.execute(select(Station).where(
        Station.tenant_id == tenant_id, Station.code == form["code"]))).scalar_one_or_none()
    if action == "create" and station is not None:
        # Made on the screen after the installation looked (creating a form takes no publish lock): it is not the
        # delivery's, and a delivered version is never put on it.
        raise Rejected("系統裡剛建立了這個代碼的表單，不是由設定交付包建立的，交付包的定義沒有套用")
    if station is None:
        station = Station(tenant_id=tenant_id, code=form["code"], name=form["name"], has_items=form["itemFields"] is not None)
        db.add(station)
    else:
        station.name = form["name"]   # a new name of the delivered definition, decided above to be no site change
    await db.flush()
    latest = await db.scalar(select(func.max(StationSchema.version)).where(StationSchema.station_id == station.id))
    schema = StationSchema(station_id=station.id, version=(latest or 0) + 1, status="draft", is_active=False,
                           record_fields=form["recordFields"], item_fields=form["itemFields"],
                           unique_key_fields=form["uniqueKeyFields"], created_by=DELIVERED, reason_text=stamp(form))
    db.add(schema)
    await db.flush()
    await publish(db, tenant_id=tenant_id, schema_id=schema.id, commit=False)


async def publish_delivered(sessions, tenant_id, directory=DIRECTORY, lock_timeout_ms=LOCK_TIMEOUT_MS):
    """Publish the delivered forms for this tenant under the rules above. sessions() gives a database session as an
    async context manager. Returns the codes published; raises Rejected naming every conflict, or the form a publish
    refused, having written nothing. A system delivered without forms has no such directory: nothing is read or written."""
    forms = sorted(_read(directory), key=lambda form: form["code"])   # one lock order for every installation
    if not forms:
        return []
    current = None   # the form being looked at, named when its lock cannot be had in time
    async with sessions() as db:
        try:
            await db.execute(text(f"SET LOCAL lock_timeout = {int(lock_timeout_ms)}"))
            plans, conflicts = [], []
            for form in forms:
                current = form
                action, conflict = await _plan(db, tenant_id, form)
                if conflict:
                    conflicts.append(conflict)
                elif action:
                    plans.append((form, action))
            if conflicts:
                raise Rejected("設定交付包的表單無法套用，這次沒有寫入任何表單：" + "；".join(conflicts))
            for form, action in plans:
                current = form
                try:
                    await _write(db, tenant_id, form, action)
                except (Rejected, NotFound) as error:
                    raise Rejected(f"設定交付包的表單無法套用，這次沒有寫入任何表單：{_named(form)}：{error}") from None
            await db.commit()
        except (DBAPIError, Busy) as error:
            await db.rollback()
            code = getattr(getattr(error, "orig", None), "sqlstate", None) or getattr(getattr(error, "orig", None), "pgcode", None)
            if isinstance(error, Busy) or code == LOCK_NOT_AVAILABLE:
                raise Busy(f"{_named(current)}正在被使用（例如有人正在表單畫面上儲存或發布，或另一次安裝正在進行），"
                           "等候逾時；這次沒有寫入任何表單，請稍後再執行一次") from None
            raise
        except BaseException:
            await db.rollback()
            raise
    return [form["code"] for form, _ in plans]
