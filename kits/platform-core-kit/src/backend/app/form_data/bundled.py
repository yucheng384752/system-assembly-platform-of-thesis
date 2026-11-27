"""Forms a Kit ships with: published at installation through the same publish service as every other form
(contract 3.3; D209 decision 6). Nothing here creates a table itself.

A Kit puts a definition file in app/form_definitions/<name>.json:
{"code", "name", "recordFields": [...], "itemFields": [...] or null, "uniqueKeyFields": [...]}, fields in the single
format of contract 7.1 (fieldKey, sourceName, label, type). A definition holds field definitions only, never records.
"""
import json
from pathlib import Path

from sqlalchemy import func, select

from .definition import Rejected, read_definition
from .publish import publish

DIRECTORY = Path(__file__).resolve().parent.parent / "form_definitions"


def read_bundled(directory=DIRECTORY):
    """The definitions found, checked, in file name order. Rejected names the file that cannot be used."""
    found, codes = [], set()
    for path in sorted(Path(directory).glob("*.json")) if Path(directory).is_dir() else []:
        try:
            raw = json.loads(path.read_text(encoding="utf-8-sig"))
        except ValueError:
            raise Rejected(f"內附表單定義檔 {path.name} 不是有效的 JSON") from None
        if not isinstance(raw, dict) or set(raw) != {"code", "name", "recordFields", "itemFields", "uniqueKeyFields"}:
            raise Rejected(f"內附表單定義檔 {path.name} 的欄位須為 code、name、recordFields、itemFields、uniqueKeyFields")
        code, name = raw["code"], raw["name"]
        if not isinstance(code, str) or not 1 <= len(code.strip()) <= 20 or code != code.strip() \
                or not isinstance(name, str) or not 1 <= len(name) <= 100:
            raise Rejected(f"內附表單定義檔 {path.name} 的代碼或名稱不合規則")
        if code in codes:
            raise Rejected(f"內附表單的代碼重複：{code}")
        codes.add(code)
        try:
            read_definition(raw["recordFields"], raw["itemFields"], raw["uniqueKeyFields"])
        except Rejected as error:
            raise Rejected(f"內附表單定義檔 {path.name}：{error}") from None
        found.append(raw)
    return found


async def publish_bundled(sessions, tenant_id, directory=DIRECTORY):
    """Publish every bundled form for this tenant. sessions() gives a database session as an async context manager. Safe to run again: a form whose current version already has these
    fields is left alone; otherwise a new version is saved and published, under the rules of any later version.
    Returns the codes published by this call."""
    from app.models.station import Station, StationSchema

    published = []
    for form in read_bundled(directory):
        async with sessions() as db:
            station = (await db.execute(select(Station).where(
                Station.tenant_id == tenant_id, Station.code == form["code"]))).scalar_one_or_none()
            if station is None:
                station = Station(tenant_id=tenant_id, code=form["code"], name=form["name"],
                                  has_items=form["itemFields"] is not None)
                db.add(station)
                await db.flush()
            # A form the Composer delivered under this code is the site's (D229, app.form_data.delivered): a Kit's
            # definition is never published over it.
            if await db.scalar(select(StationSchema.id).where(StationSchema.station_id == station.id,
                                                              StationSchema.created_by == "composer-delivery").limit(1)) is not None:
                raise Rejected(f"內附表單「{form['name']}」（{form['code']}）的代碼已被設定交付包建立的表單使用，沒有發布")
            current = (await db.execute(select(StationSchema).where(
                StationSchema.station_id == station.id, StationSchema.status == "published"))).scalar_one_or_none()
            if current is not None and (current.record_fields, current.item_fields, current.unique_key_fields) == (
                    form["recordFields"], form["itemFields"], form["uniqueKeyFields"]):
                continue
            latest = await db.scalar(select(func.max(StationSchema.version)).where(StationSchema.station_id == station.id))
            schema = StationSchema(station_id=station.id, version=(latest or 0) + 1, status="draft", is_active=False,
                                   record_fields=form["recordFields"], item_fields=form["itemFields"],
                                   unique_key_fields=form["uniqueKeyFields"], created_by="system")
            db.add(schema)
            await db.flush()
            # publish commits the form, the draft and the table together, or nothing at all.
            await publish(db, tenant_id=tenant_id, schema_id=schema.id)
            published.append(form["code"])
    return published
