"""Publishing a form version: the only action that creates or alters a form's table (contract 3.3, D209).

Everything happens in one transaction that this function commits itself, or rolls back as a whole. One publish per
form at a time (advisory lock); waiting for that lock or for the table lock is bounded, and running out of time is
reported instead of waited out.
"""
from sqlalchemy import select, text, update
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError

from .definition import NotFound, Rejected, column_name, read_definition, table_names
from .tables import SQL_TYPES, build, new_columns

LOCK_TIMEOUT_MS = 5000
LOCK_NOT_AVAILABLE = "55P03"


class Busy(RuntimeError):
    """Another publish or a long-running statement holds the form; nothing was changed. Try again."""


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


async def publish(db, *, tenant_id, schema_id, lock_timeout_ms=LOCK_TIMEOUT_MS):
    """Make a draft version the form's current version, creating or extending its table.

    Returns {"station_id", "record_table", "item_table", "added", "stamp"}. Raises NotFound, Rejected or Busy; after
    any of them the database is exactly as it was.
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
                  "added": added, "stamp": form.version}
        await db.commit()
        return result
    except DBAPIError as error:
        await db.rollback()
        code = getattr(error.orig, "sqlstate", None) or getattr(error.orig, "pgcode", None)
        if code == LOCK_NOT_AVAILABLE:
            raise Busy("表單正在被另一個發布或長時間的作業使用，這次沒有變更任何東西，請稍後再試") from None
        raise
    except BaseException:
        await db.rollback()
        raise
