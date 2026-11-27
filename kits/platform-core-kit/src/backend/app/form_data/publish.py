"""Publishing a form version: the only action that creates or alters a form's table (contract 3.3, D209).

Everything happens in one transaction that this function commits itself, or rolls back as a whole. One publish per
form at a time (advisory lock); waiting for that lock or for the table lock is bounded, and running out of time is
reported instead of waited out.
"""
import hashlib
import json

from sqlalchemy import func, select, text, update
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError

from .definition import NotFound, Rejected, column_name, read_definition, table_names
from .tables import SQL_TYPES, build, new_columns
from .tiers import ENGINEER, classify, conditions, describe, fingerprint, tier_of

LOCK_TIMEOUT_MS = 5000
LOCK_NOT_AVAILABLE = "55P03"
ENGINEER_NEEDED = "這次的修改會改變資料表本身，需要工程師處理，無法在畫面上發布："


class Busy(RuntimeError):
    """Another publish or a long-running statement holds the form; nothing was changed. Try again."""


class Held(RuntimeError):
    """A tiered publish that cannot go ahead as asked (contract 13.5); nothing was changed. `check` is the impact check
    as it stands now. blocked: a reference would stop working; otherwise the check was not confirmed, or has changed
    since it was confirmed, and must be looked at again."""

    def __init__(self, message, check):
        super().__init__(message)
        self.check = check


async def _assess(db, tenant_id, station_id, draft, published, form):
    """The impact check of publishing draft over published (contract 13.4, 13.5). Read only.

    Counts are of the tenant's records in every scope, as numbers only, all in one pass over the table."""
    from app.core.db_capabilities import DB_CAPABILITIES

    changes = classify(published, draft)
    specs = {spec.key: spec for spec in read_definition(draft.record_fields, draft.item_fields, draft.unique_key_fields).record}
    names = {**{field["fieldKey"]: field.get("label") or field.get("name") or field["fieldKey"] for field in published.record_fields},
             **{key: spec.name for key, spec in specs.items()}}
    switched_off = sorted(change.key for change in changes if change.kind == "disable")
    blocked = await DB_CAPABILITIES["db.form-links.fields-in-use"](
        db=db, tenant_id=tenant_id, station_id=station_id, keys=switched_off) if switched_off else []
    counts = {}
    if any(change.tier == 2 for change in changes):
        record, _ = build(form.record_table, form.item_table, form.columns)
        counted = conditions(changes, specs, lambda key: record.c[column_name(key)])
        every = [index for index, change in enumerate(changes) if change.kind == "add_required"]
        columns = [func.count().filter(condition).label(f"c{index}") for index, condition in counted.items()]
        row = (await db.execute(select(func.count().label("n"), *columns).select_from(record)
                                .where(record.c.tenant_id == tenant_id))).one()
        counts = {index: getattr(row, f"c{index}") for index in counted} | {index: row.n for index in every}
    return {
        "tier": "blocked" if blocked else tier_of(changes),
        "changes": [{"field": change.key, "kind": change.kind, "tier": change.tier, "before": change.before,
                     "after": change.after, "text": describe(change, names), "records": counts.get(index)}
                    for index, change in enumerate(changes)],
        "blocked": [{**reference, "text": f"流程「{reference['flow_code']}」中 {reference['from_code']} 與 {reference['to_code']} "
                                          f"之間的關聯比對「{names.get(reference['field'], reference['field'])}」，"
                                          f"停用後新紀錄不會再相連"} for reference in blocked],
        "fingerprint": fingerprint(changes, blocked),
    }


async def _versions(db, schema_id, tenant_id):
    """(station_id, the draft, the published version or None, the form table or None) for an impact check."""
    from app.models.core.form_table import FormTable
    from app.models.station import Station, StationSchema

    draft = (await db.execute(select(StationSchema).join(Station, Station.id == StationSchema.station_id)
                              .where(StationSchema.id == schema_id, Station.tenant_id == tenant_id))).scalar_one_or_none()
    if draft is None:
        raise NotFound("找不到表單版本")
    published = (await db.execute(select(StationSchema).where(StationSchema.station_id == draft.station_id,
                                                              StationSchema.status == "published"))).scalar_one_or_none()
    form = (await db.execute(select(FormTable).where(FormTable.station_id == draft.station_id))).scalar_one_or_none()
    return draft.station_id, draft, published, form


async def check(db, *, tenant_id, schema_id):
    """The impact check of publishing this draft, without publishing it (contract 13.5). A first publish has no tier
    to speak of: {"tier": 1, "changes": [], ...}. Raises NotFound, or Rejected when the draft is not a definition."""
    station_id, draft, published, form = await _versions(db, schema_id, tenant_id)
    if published is None or form is None:
        return {"tier": 1, "changes": [], "blocked": [], "fingerprint": fingerprint([], [])}
    return await _assess(db, tenant_id, station_id, draft, published, form)


def lock_key(station_id):
    """The form as the signed 64-bit number an advisory lock takes."""
    return int.from_bytes(station_id.bytes[:8], "big", signed=True)


def _extension(existing, definition):
    """What a later publish adds, or Rejected: only new nullable fields are allowed (D209 decision 4)."""
    def added(part, specs, what):
        known = existing[part]
        offered = {spec.key: spec for spec in specs}
        for key, old in known.items():
            if key not in offered:
                raise Rejected(f"{what}欄位 {key} 已發布，不能刪除或改欄位鍵；需要不同的欄位時請新增一個")
            if offered[key].type != old["type"]:
                raise Rejected(f"{what}欄位 {key} 已發布，不能改型別；需要不同的型別時請新增一個欄位")
        return [spec for spec in specs if spec.key not in known]

    if (existing["items"] is None) != (definition.items is None):
        raise Rejected("表單發布後不能增加或移除明細")
    if list(definition.unique) != list(existing["unique"]):
        raise Rejected("表單發布後不能更改唯一鍵")
    return added("record", definition.record, "表單"), (
        added("items", definition.items, "明細") if definition.items is not None else [])


def header_fingerprint(schema):
    """The same hash the job import computes from a file's header row, over the columns this version reads."""
    names = [field.get("sourceName") or field["fieldKey"] for field in [*schema.record_fields, *(schema.item_fields or [])]]
    return hashlib.sha256("|".join(sorted(name.strip() for name in names if name and name.strip())).encode()).hexdigest()


async def _register_for_import(db, station_id, schema, first):
    """table_registry and schema_versions are derived from the published form (contract 3.1): import jobs point at
    them, nothing edits them. The code is unique across the deployment, so a code another published form already
    holds refuses the publish; a row nobody published under (the legacy seed of system_init) is taken over."""
    from app.models.core.form_table import FormTable
    from app.models.core.schema_registry import SchemaVersion, TableRegistry
    from app.models.station import Station

    station = (await db.execute(select(Station).where(Station.id == station_id))).scalar_one()
    if first and await db.scalar(select(FormTable.station_id).join(Station, Station.id == FormTable.station_id)
                                 .where(Station.code == station.code, Station.id != station_id).limit(1)) is not None:
        raise Rejected("這個表單代碼已被另一張已發布的表單登記，無法發布")
    registry = (await db.execute(select(TableRegistry).where(TableRegistry.table_code == station.code))).scalar_one_or_none()
    if registry is None:
        registry = TableRegistry(table_code=station.code, display_name=station.name)
        db.add(registry)
        await db.flush()
    schema_json = {"station_schema_id": str(schema.id), "fields": schema.record_fields, "item_fields": schema.item_fields,
                   "unique_key_fields": schema.unique_key_fields}
    fingerprint = header_fingerprint(schema)
    digest = hashlib.sha256(json.dumps(schema_json, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    # One row per set of headers: finding a form by a file's header row must never match the same form twice.
    version = (await db.execute(select(SchemaVersion).where(
        SchemaVersion.table_id == registry.id, SchemaVersion.header_fingerprint == fingerprint))).scalars().first()
    if version is None:
        db.add(SchemaVersion(table_id=registry.id, schema_hash=digest, header_fingerprint=fingerprint, schema_json=schema_json))
    else:
        version.schema_hash, version.schema_json = digest, schema_json


async def publish(db, *, tenant_id, schema_id, lock_timeout_ms=LOCK_TIMEOUT_MS, tiered=False, confirm=None, commit=True):
    """Make a draft version the form's current version, creating or extending its table.

    tiered: a client's change on the screen (D214, contract 13.4): a change an engineer must make is refused, a link a
    switched-off field would break holds the publish, and a second-tier change goes ahead only when confirm is the
    fingerprint of the impact check as it stands while the form is locked. A form a Kit ships with is published by
    the installation untiered, under D209 alone.

    Returns {"station_id", "record_table", "item_table", "added", "stamp", "check"} (check: the impact check at the
    moment of publishing, or None). Raises NotFound, Rejected, Held or Busy; after any of them the database is exactly
    as it was.

    commit=False: the caller owns the transaction (D229: the forms of a delivery are published together, once). Nothing
    is committed or rolled back here; the form's lock is held until the caller ends the transaction, and after an
    exception the caller must roll back.
    """
    from app.models.core.form_table import FormTable
    from app.models.station import Station, StationSchema

    try:
        station_id = await db.scalar(
            select(StationSchema.station_id).join(Station, Station.id == StationSchema.station_id)
            .where(StationSchema.id == schema_id, Station.tenant_id == tenant_id))
        if station_id is None:
            raise NotFound("找不到表單版本")
        await db.execute(text(f"SET LOCAL lock_timeout = {int(lock_timeout_ms)}"))
        await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key(station_id)})
        # Read only now: another publish may have finished while this one waited.
        schema = (await db.execute(select(StationSchema).where(StationSchema.id == schema_id)
                                   .with_for_update().execution_options(populate_existing=True))).scalar_one()
        if schema.status != "draft":
            raise Rejected("只有草稿可以發布")
        definition = read_definition(schema.record_fields, schema.item_fields, schema.unique_key_fields)
        form = (await db.execute(select(FormTable).where(FormTable.station_id == station_id)
                                 .with_for_update().execution_options(populate_existing=True))).scalar_one_or_none()
        assessed = None
        if tiered and form is not None:
            published = (await db.execute(select(StationSchema).where(
                StationSchema.station_id == station_id, StationSchema.status == "published"))).scalar_one()
            assessed = await _assess(db, tenant_id, station_id, schema, published, form)
            engineer = [change["text"] for change in assessed["changes"] if change["tier"] == ENGINEER]
            if engineer:
                raise Rejected(ENGINEER_NEEDED + "；".join(engineer))
            if assessed["blocked"]:
                raise Held("停用的欄位仍被關聯引用，這次沒有發布", assessed)
            if (assessed["tier"] == 2 or confirm is not None) and confirm != assessed["fingerprint"]:
                raise Held("影響檢查尚未確認，或確認之後內容已改變，請重新檢查後再發布", assessed)
        await _register_for_import(db, station_id, schema, form is None)
        connection = await db.connection()
        if form is None:
            record_table, item_table = table_names(station_id)
            if definition.items is None:
                item_table = None
            columns = new_columns(definition)
            record, _ = build(record_table, item_table, columns)
            # checkfirst off: a table that already carries the name is an error, never something to adopt.
            await connection.run_sync(lambda sync: record.metadata.create_all(sync, checkfirst=False))
            form = FormTable(station_id=station_id, record_table=record_table, item_table=item_table,
                             columns=columns, version=1)
            db.add(form)
            added = [spec.key for spec in definition.record]
        else:
            new_record, new_items = _extension(form.columns, definition)
            dialect = postgresql.dialect()
            for table, specs in ((form.record_table, new_record), (form.item_table, new_items)):
                for spec in specs:
                    # Both names are made by this module from a checked field key; the type is from a fixed list.
                    await db.execute(text(f'ALTER TABLE "{table}" ADD COLUMN "{column_name(spec.key)}" '
                                          f"{SQL_TYPES[spec.type]().compile(dialect=dialect)}"))
            merged = {"record": dict(form.columns["record"]),
                      "items": dict(form.columns["items"]) if form.columns["items"] is not None else None,
                      "unique": list(form.columns["unique"])}
            for part, specs in (("record", new_record), ("items", new_items)):
                for spec in specs:
                    merged[part][spec.key] = {"column": column_name(spec.key), "type": spec.type}
            form.columns = merged
            form.version = form.version + 1
            added = [spec.key for spec in new_record]
        # The earlier current version first, so the one-current-version index is never broken on the way.
        await db.execute(update(StationSchema).where(StationSchema.station_id == station_id, StationSchema.id != schema_id,
                                                     StationSchema.status == "published").values(status="retired"))
        await db.execute(update(StationSchema).where(StationSchema.station_id == station_id, StationSchema.id != schema_id)
                         .values(is_active=False))
        schema.status = "published"
        schema.is_active = True
        await db.flush()
        result = {"station_id": station_id, "record_table": form.record_table, "item_table": form.item_table,
                  "added": added, "stamp": form.version, "check": assessed}
        if commit:
            await db.commit()
        return result
    except DBAPIError as error:
        if commit:
            await db.rollback()
        code = getattr(error.orig, "sqlstate", None) or getattr(error.orig, "pgcode", None)
        if code == LOCK_NOT_AVAILABLE:
            raise Busy("表單正在被另一個發布或長時間的作業使用，這次沒有變更任何東西，請稍後再試") from None
        raise
    except BaseException:
        if commit:
            await db.rollback()
        raise
