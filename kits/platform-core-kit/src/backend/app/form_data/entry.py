"""The common data entry: the one way any Kit reads or writes form records (contract 3.5, D209).

Every function takes an Access. There is no version without a tenant and scopes, and none of them commits: the
caller ends the transaction, so a record change and its audit entry stand or fall together.

A row is returned as {"id", "scope_code", "schema_version_id", "created_at", "updated_at", "values", "extras"}, with
"values" keyed by field key (contract 7.2). Fields added by a later version read as None on older records.
"""
import operator
import uuid
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone

from sqlalchemy import delete, func, insert, select, tuple_, update
from sqlalchemy.exc import IntegrityError

from .definition import Conflict, NotFound, Rejected, check_value, coerce
from .tables import CACHE

COMPARISONS = {"eq": operator.eq, "ne": operator.ne, "lt": operator.lt, "le": operator.le, "gt": operator.gt, "ge": operator.ge}
OPERATORS = (*COMPARISONS, "contains", "in", "is_null")
SORTABLE_FIXED = ("created_at", "updated_at")
MAX_PAGE = 500
BATCH = 1000  # records per key lookup and per multi-row insert of insert_records
TAKEN = "鍵已存在，無法寫入"
RACE = "寫入時另有資料同時寫入了相同的鍵，這一批都沒有寫入"


@dataclass(frozen=True)
class Access:
    """Who is asking.

    scopes: the scope codes the caller may write into and, unless all_scopes, read and change. For a caller with
    all_scopes this is every active scope, so the rule for a new record (below) is the same for everyone.
    all_scopes: reads and changes are not limited to `scopes`; such a caller also sees records with no scope.
    """
    tenant_id: uuid.UUID
    scopes: frozenset
    all_scopes: bool = False

    def __post_init__(self):
        if not isinstance(self.tenant_id, uuid.UUID) or not isinstance(self.scopes, frozenset) \
                or any(not isinstance(code, str) or not code for code in self.scopes) or not isinstance(self.all_scopes, bool):
            raise TypeError("Access needs a tenant UUID, a frozenset of scope codes and a boolean")


def _visible(table, access):
    """Tenant matches and the scope is one of the caller's. A record with no scope matches no list of scopes."""
    condition = table.c.tenant_id == access.tenant_id
    return condition if access.all_scopes else condition & table.c.scope_code.in_(sorted(access.scopes))


def _row(mapping, row):
    return {"id": row.id, "scope_code": row.scope_code, "schema_version_id": row.schema_version_id,
            "created_at": row.created_at, "updated_at": row.updated_at,
            "values": {key: getattr(row, mapping.column(key).name) for key in mapping.record_fields},
            "extras": row.extras}


def _values(specs, column, given, what, *, required=frozenset(), changing=False):
    """The given values as their columns store them, held to the published version (contract 13.3): its limits and
    options, and a field switched off takes no value. A change (changing) may not touch a field switched off at all,
    and may not empty a required field; a new record's required fields are checked by each way in, as before."""
    if not isinstance(given, dict):
        raise Rejected(f"{what}須為以欄位鍵為鍵的物件")
    unknown = sorted(set(given) - set(specs))
    if unknown:
        raise Rejected(f"{what}含有表單定義以外的欄位：{'、'.join(map(str, unknown))}")
    stored = {}
    for key, value in given.items():
        spec = specs[key]
        coerced = coerce(spec, value)
        if spec.disabled and (changing or coerced is not None):
            raise Rejected(f"「{spec.name}」已停用，不能寫入或修改")
        if changing and coerced is None and key in required:
            raise Rejected(f"「{spec.name}」是必填欄位，不能改成空值")
        check_value(spec, coerced)
        stored[column(key).name] = coerced
    return stored


def _extras(extras):
    if extras is None:
        return {}
    if not isinstance(extras, dict):
        raise Rejected("定義以外的欄位須為物件")
    return extras


def _conditions(mapping, filters):
    conditions = []
    for item in filters:
        try:
            key, op, value = item
        except (TypeError, ValueError):
            raise Rejected("篩選條件須為（欄位鍵、運算子、值）") from None
        spec = mapping.record_fields.get(key)
        if spec is None:
            # extras and the fixed columns are not filterable (D209 decision 5).
            raise Rejected(f"不能用 {key} 篩選：不是這張表單定義的欄位")
        if op not in OPERATORS:
            raise Rejected(f"不支援的篩選運算子：{op}")
        column = mapping.column(key)
        if op == "is_null":
            if not isinstance(value, bool):
                raise Rejected("is_null 的值須為布林")
            conditions.append(column.is_(None) if value else column.is_not(None))
        elif op == "in":
            if not isinstance(value, (list, tuple)) or not value:
                raise Rejected("in 的值須為非空清單")
            conditions.append(column.in_([coerce(spec, one) for one in value]))
        elif op == "contains":
            if spec.type != "string" or not isinstance(value, str) or value == "":
                raise Rejected("contains 只能用在文字欄位，且值須為非空文字")
            conditions.append(column.contains(value, autoescape=True))
        else:
            wanted = coerce(spec, value)
            if wanted is None:
                raise Rejected(f"{key} 的比較值不可為空；要找空值請用 is_null")
            if spec.type == "boolean" and op not in ("eq", "ne"):
                raise Rejected(f"{key} 是布林欄位，只能用 eq 或 ne 篩選")
            conditions.append(COMPARISONS[op](column, wanted))
    return conditions


def new_scope(access, scope_code):
    """Contract 3.4: a named scope must be the caller's; left out, it is filled in only when there is exactly one."""
    if scope_code is None:
        if len(access.scopes) == 1:
            return next(iter(access.scopes))
        raise Rejected("請指定資料範圍" if access.scopes else "沒有可用的資料範圍，無法新增")
    if scope_code not in access.scopes:
        raise Rejected("資料範圍不在允許的範圍內")
    return scope_code


async def count_records(db, access, station_id, *, filters=(), cache=CACHE):
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    return await db.scalar(select(func.count()).select_from(mapping.record)
                           .where(_visible(mapping.record, access), *_conditions(mapping, filters)))


async def count_by_day(db, access, station_id, *, date_from, date_to, cache=CACHE):
    """How many of the records the caller may see were created on each day from date_from to date_to, both included
    (dates, taken in UTC). [(date, count)] in order, only for days that have records."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    created = mapping.record.c.created_at
    day = func.date(func.timezone("UTC", created))
    # The range is compared on the column itself, so the days outside it are not read to be thrown away.
    start = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
    end = datetime.combine(date_to, time.min, tzinfo=timezone.utc) + timedelta(days=1)
    rows = (await db.execute(select(day, func.count()).where(_visible(mapping.record, access), created >= start, created < end)
                             .group_by(day).order_by(day))).all()
    return [(found, count) for found, count in rows]


async def list_records(db, access, station_id, *, filters=(), order_by=(), limit=50, offset=0, cache=CACHE):
    """One page of the records the caller may see. order_by: (field key or created_at/updated_at, "asc"|"desc")."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_PAGE:
        raise Rejected(f"每頁筆數須為 1 至 {MAX_PAGE}")
    if not isinstance(offset, int) or isinstance(offset, bool) or offset < 0:
        raise Rejected("起始位置不可為負")
    ordering = []
    for item in order_by:
        try:
            key, direction = item
        except (TypeError, ValueError):
            raise Rejected("排序須為（欄位鍵、asc 或 desc）") from None
        if key in mapping.record_fields:
            column = mapping.column(key)
        elif key in SORTABLE_FIXED:
            column = mapping.record.c[key]
        else:
            raise Rejected(f"不能用 {key} 排序：不是這張表單定義的欄位")
        if direction not in ("asc", "desc"):
            raise Rejected("排序方向須為 asc 或 desc")
        ordering.append(column.asc().nulls_last() if direction == "asc" else column.desc().nulls_last())
    # The id last, so two pages never share or skip a record when the sort values tie.
    rows = (await db.execute(select(mapping.record).where(_visible(mapping.record, access), *_conditions(mapping, filters))
                             .order_by(*ordering, mapping.record.c.id).limit(limit).offset(offset))).all()
    return [_row(mapping, row) for row in rows]


async def get_record(db, access, station_id, record_id, *, for_update=False, cache=CACHE):
    """for_update: lock the row until the caller's transaction ends, so a value read here to record what a change
    replaced cannot be changed by another session before that change is made (one change after the other)."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    query = select(mapping.record).where(mapping.record.c.id == record_id, _visible(mapping.record, access))
    row = (await db.execute(query.with_for_update() if for_update else query)).one_or_none()
    if row is None:
        raise NotFound("找不到紀錄")
    return _row(mapping, row)


def _new_rows(mapping, tenant_id, scope, values, extras, items):
    """The row of a new record and the rows of its items, checked against the form; Rejected when anything does not
    fit. Shared by insert_record and insert_records, so one record is judged the same way by both."""
    record = {"id": uuid.uuid4(), "tenant_id": tenant_id, "scope_code": scope,
              "schema_version_id": mapping.schema_version_id, "extras": _extras(extras),
              **_values(mapping.record_fields, mapping.column, values, "紀錄")}
    rows = []
    if items is not None:
        if mapping.items is None:
            raise Rejected("這張表單沒有明細")
        if not isinstance(items, list):
            raise Rejected("明細須為清單")
        for number, item in enumerate(items, start=1):
            if not isinstance(item, dict) or set(item) - {"values", "extras"}:
                raise Rejected(f"第 {number} 筆明細須為只含 values 與 extras 的物件")
            # Tenant and scope are the record's own: an item never belongs anywhere else (contract 3.2). Every item
            # names every column, because the rows are written in one statement.
            rows.append({"id": uuid.uuid4(), "record_id": record["id"], "row_no": number, "tenant_id": tenant_id,
                         "scope_code": scope, "extras": _extras(item.get("extras")),
                         **{mapping.item_column(key).name: None for key in mapping.item_fields},
                         **_values(mapping.item_fields, mapping.item_column, item.get("values", {}), f"第 {number} 筆明細")})
    return record, rows


async def insert_record(db, access, station_id, values, *, scope_code=None, extras=None, items=None, cache=CACHE):
    """A new record of the form's current version. items: [{"values": {...}, "extras": {...}}, ...] in row order."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    scope = new_scope(access, scope_code)
    record, rows = _new_rows(mapping, access.tenant_id, scope, values, extras, items)
    try:
        async with db.begin_nested():
            await db.execute(insert(mapping.record).values(record))
            if rows:
                await db.execute(insert(mapping.items), rows)
    except IntegrityError:
        # The same words whether the key sits in the caller's scope or in another (D209 decision 7).
        raise Conflict(TAKEN) from None
    return await get_record(db, Access(access.tenant_id, frozenset({scope})), station_id, record["id"], cache=cache)


def _key(mapping, record):
    """The record's unique key as the unique index compares it, or None when the index does not hold the record to
    one: the form has no unique key, or a part of it is empty (PostgreSQL does not hold such rows, contract 7.2)."""
    if not mapping.unique:
        return None
    key = tuple(record.get(mapping.column(name).name) for name in mapping.unique)
    return None if any(part is None for part in key) else key


async def insert_records(db, access, station_id, records, *, scope_code=None, cache=CACHE):
    """Many new records of the form's current version, all or nothing (D209 decision 7, D216).

    records: [{"values": {...}, "extras": {...} or None, "items": [...] or None}, ...] in the order of the file.
    Each record is judged as insert_record would judge it if the records were written one after another in one
    transaction: a value that does not fit is Rejected, and a key held by an earlier record of the same call or by a
    record already stored (in any scope of the tenant, as the unique index holds it) is a Conflict.

    Returns {} when every record was written, or {index: Rejected or Conflict} for the records that cannot be, in
    which case nothing is written. The keys are looked up once per BATCH records and the rows are written in
    multi-row statements, with no read-back, so the time does not grow with the size of the table (D216).
    Raises Conflict when, between that lookup and the write, another writer stored one of the keys: nothing of this
    call is written then, and which record lost the race is not known.
    """
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    try:
        scope = new_scope(access, scope_code)
    except Rejected as refused:
        return {index: refused for index in range(len(records))}
    problems, built, keys = {}, [], {}
    for index, given in enumerate(records):
        try:
            record, rows = _new_rows(mapping, access.tenant_id, scope, given.get("values"), given.get("extras"), given.get("items"))
        except Rejected as refused:
            problems[index] = refused
            continue
        key = _key(mapping, record)
        if key is not None:
            if key in keys:
                problems[index] = Conflict(TAKEN)
                continue
            keys[key] = index
        built.append((record, rows))
    if keys:
        columns = [mapping.column(name) for name in mapping.unique]
        wanted = list(keys)
        for start in range(0, len(wanted), BATCH):
            part = wanted[start:start + BATCH]
            held = columns[0].in_([key[0] for key in part]) if len(columns) == 1 else tuple_(*columns).in_(part)
            for row in await db.execute(select(*columns).where(mapping.record.c.tenant_id == access.tenant_id, held)):
                problems[keys[tuple(row)]] = Conflict(TAKEN)
    if problems:
        return dict(sorted(problems.items()))
    # Every row names every column, because each batch is written in one statement.
    empty = {mapping.column(key).name: None for key in mapping.record_fields}
    try:
        async with db.begin_nested():
            for start in range(0, len(built), BATCH):
                part = built[start:start + BATCH]
                await db.execute(insert(mapping.record), [{**empty, **record} for record, _ in part])
                items = [row for _, rows in part for row in rows]
                if items:
                    await db.execute(insert(mapping.items), items)
    except IntegrityError:
        raise Conflict(RACE) from None
    return {}


async def update_record(db, access, station_id, record_id, changes, *, cache=CACHE):
    """Change field values of a record the caller may see. The scope is not a field and cannot be changed here."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    if isinstance(changes, dict) and "scope_code" in changes:
        raise Rejected("資料範圍不能在這裡變更")
    new = _values(mapping.record_fields, mapping.column, changes, "修改內容", required=mapping.required, changing=True)
    if not new:
        raise Rejected("沒有要修改的欄位")
    try:
        async with db.begin_nested():
            row = (await db.execute(update(mapping.record)
                                    .where(mapping.record.c.id == record_id, _visible(mapping.record, access))
                                    .values(**new, updated_at=func.now()).returning(mapping.record))).one_or_none()
    except IntegrityError:
        raise Conflict("鍵已存在，無法寫入") from None
    if row is None:
        raise NotFound("找不到紀錄")
    return _row(mapping, row)


async def delete_record(db, access, station_id, record_id, *, cache=CACHE):
    """Remove a record the caller may see, with its items."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    gone = (await db.execute(delete(mapping.record).where(mapping.record.c.id == record_id, _visible(mapping.record, access))
                             .returning(mapping.record.c.id))).one_or_none()
    if gone is None:
        raise NotFound("找不到紀錄")


async def list_items(db, access, station_id, record_id, *, cache=CACHE):
    """The items of a record the caller may see, in row order: [{"id", "row_no", "values", "extras"}, ...]."""
    mapping = await cache.mapping(db, access.tenant_id, station_id)
    if mapping.items is None:
        raise Rejected("這張表單沒有明細")
    await get_record(db, access, station_id, record_id, cache=cache)
    rows = (await db.execute(select(mapping.items).where(mapping.items.c.record_id == record_id)
                             .order_by(mapping.items.c.row_no))).all()
    return [{"id": row.id, "row_no": row.row_no,
             "values": {key: getattr(row, mapping.item_column(key).name) for key in mapping.item_fields},
             "extras": row.extras} for row in rows]
