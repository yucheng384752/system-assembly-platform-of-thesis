"""Generic Forms API — schema-driven form types, record storage, and CSV upload."""
from __future__ import annotations

import io
import logging
import math
import os
import uuid
from datetime import datetime, timezone
from typing import Any

import pandas as pd
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete as sql_delete, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_tenant
from app.core.config import get_settings
from app.core.database import get_db, get_db_context
from app.core.db_capabilities import DB_CAPABILITIES, safe_identifier
from app.core.monitoring import report_user_action
from app.models.core.tenant import Tenant
from app.models.generic_record import GenericRecord
from app.models.station import Station, StationLink, StationSchema
from app.services.audit_events import write_audit_event_best_effort
from app.form_data import entry
from app.form_data.access import NoAccess, request_access
from app.form_data.definition import Conflict, NotFound, Rejected, read_definition
from app.form_data.publish import Busy, Held, check as publish_check, lock_key, publish
from app.form_data.rows import active, file_columns, former_names, plan, renamed, stored_only

router = APIRouter(tags=["Generic Forms"])
logger = logging.getLogger(__name__)

# What a row refused for a taken key says on the upload page. Only shown: whether a file was refused for taken keys
# alone is counted from the entry's Conflict, so changing these words changes nothing else.
KEY_TAKEN = "鍵已存在，無法匯入"
# The whole file refused because another upload took one of its keys while it was being written (D216).
RACE_TAKEN = "上傳時另有資料同時寫入了相同的鍵，整個檔案都沒有寫入。請重新整理紀錄清單，確認後再上傳。"
UNREADABLE = "無法讀取這個檔案，請確認是以 UTF-8 儲存的 CSV 檔"


def _unreadable(exc: Exception) -> HTTPException:
    """A file that cannot be read as CSV. The person is told what to check; the parser's own words, which mean
    nothing to them, go to the log with the kind of error, never the file's content."""
    logger.warning("An uploaded file could not be read as CSV: %s: %s", type(exc).__name__, exc)
    return HTTPException(status_code=422, detail=UNREADABLE)


# ── Pydantic models ──────────────────────────────────────────────────────────

class FieldDef(BaseModel):
    name: str
    type: str = "string"   # string | integer | decimal | date | datetime | boolean
    # Assigned by the system the first time a field is saved and kept by every later version (D209, contract 7.1).
    # The screen sends it back for fields it already knows; a new field leaves it out.
    field_key: str | None = Field(default=None, alias="fieldKey")
    label: str | None = None
    required: bool = False
    is_key: bool = False   # True → value used as lot_no_raw (record identifier)
    source_name: str | None = Field(
        default=None,
        alias="sourceName",
        description="CSV column header this field reads from, if different from `name`. Falls back to `name` when unset.",
    )
    # What a client may change on a published form (D214, contract 13.2). Limits are decimal text ("0.1"); they are
    # taken as given and checked by the definition, so a wrong one is told in the person's words, not the parser's.
    min: Any = None
    max: Any = None
    options: Any = None
    disabled: bool = False

    model_config = ConfigDict(populate_by_name=True)


class StationCreate(BaseModel):
    code: str
    name: str
    sort_order: int = 0


class SchemaIn(BaseModel):
    fields: list[FieldDef]
    reason_id: uuid.UUID


class InUse(BaseModel):
    fields: list[dict]
    item_fields: list[dict] | None = None
    unique_key_fields: list[str] | None = None


class StationRead(BaseModel):
    id: str
    code: str
    name: str
    sort_order: int
    schema_version: int | None = None
    fields: list[dict] | None = None
    # D209: the status of the version above (draft, published or retired) and the version records are written to.
    status: str | None = None
    published_version: int | None = None
    # Whether a record of this form carries items; they are read from /api/form-records/{id}/{record}/items.
    has_items: bool = False
    # The definition of the items (same field format as `fields`) and the field keys that identify a record. The
    # screen has no other way to name the columns of an item or to mark the key fields of a form a Kit ships with.
    item_fields: list[dict] | None = None
    unique_key_fields: list[str] | None = None
    # {version id: the record field keys of that version}, for every version records were written under (published or
    # retired). A record carries the id of its version; the edit window shows it the fields of that version only, since
    # an older record keeps the definition it was written with (D214, thread section 7).
    version_fields: dict[str, list[str]] | None = None
    # The version records are written to and an upload is checked against, for the upload page, the record list and
    # the edit window; `fields` above is the latest version, a draft included, for the editing screen only. None when
    # there is no such version: a form with drafts only cannot take records (D218, contract 14).
    in_use: InUse | None = None


class PublishIn(BaseModel):
    # The fingerprint of the impact check the person looked at (D214, contract 13.5). Needed for a second-tier change.
    confirm: str | None = None


class PublishResult(BaseModel):
    form_id: str
    version: int
    added_fields: list[str]
    # The impact check as it stood when the version was published, with the counts of that moment (contract 13.5).
    check: dict | None = None


class DataflowLinkIn(BaseModel):
    flow_code: str = "default"
    from_station_code: str
    to_station_code: str
    parent_column: str | None = None
    child_column: str | None = None
    sort_order: int = 0


class DataflowLinkRead(DataflowLinkIn):
    id: str


class UploadResult(BaseModel):
    total: int
    # Kept as it always was for callers that read it: records for a form without items, rows for one with items.
    imported: int
    # What was written, each in one sense whatever the form: records, and the item rows under them (0 without items).
    imported_records: int
    imported_items: int
    skipped: int
    errors: list[dict]
    # Columns of the file kept only as extras because the form was changed: a field switched off, or a field's former
    # import column name (D214, contract 13.3 and 13.4). [{"column", "message"}]; empty for every other upload.
    stored_only: list[dict] = []


class PreviewResult(BaseModel):
    total: int
    preview_rows: list[dict]
    errors: list[dict]
    duplicate_count: int
    valid_count: int


class CommitResult(BaseModel):
    total: int
    imported: int
    skipped: int
    error_count: int
    job_id: str | None = None


class JobStatus(BaseModel):
    job_id: str
    status: str
    total: int
    imported: int
    skipped: int
    error_count: int
    created_at: str
    finished_at: str | None = None
    message: str | None = None


# ── Helpers ──────────────────────────────────────────────────────────────────

def _to_station_read(station: Station, schema: StationSchema | None, published_version: int | None = None,
                     version_fields: dict[str, list[str]] | None = None,
                     in_use: StationSchema | None = None) -> StationRead:
    return StationRead(
        id=str(station.id),
        code=station.code,
        name=station.name,
        sort_order=station.sort_order,
        schema_version=schema.version if schema else None,
        fields=schema.record_fields if schema else None,
        status=schema.status if schema else None,
        published_version=published_version,
        has_items=bool(station.has_items),
        item_fields=schema.item_fields if schema else None,
        unique_key_fields=schema.unique_key_fields if schema else None,
        version_fields=version_fields,
        in_use=InUse(fields=in_use.record_fields or [], item_fields=in_use.item_fields,
                     unique_key_fields=in_use.unique_key_fields) if in_use else None,
    )


async def _version_fields(station_id: uuid.UUID, db: AsyncSession) -> dict[str, list[str]]:
    """The record field keys of each version that is or was published: the versions a record can carry."""
    rows = (await db.execute(select(StationSchema.id, StationSchema.record_fields).where(
        StationSchema.station_id == station_id, StationSchema.status.in_(("published", "retired"))))).all()
    return {str(row.id): [field["fieldKey"] for field in row.record_fields or [] if isinstance(field, dict) and field.get("fieldKey")]
            for row in rows}


_TYPE_LABELS = {
    "integer": "整數",
    "decimal": "數值",
    "float": "數值",
    "number": "數值",
    "boolean": "是否(是/否)",
    "date": "日期(YYYY-MM-DD)",
}


class CoerceError(ValueError):
    """The cell cannot be read as the field's declared type."""


def _coerce(value: Any, ftype: str) -> Any:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    s = str(value).strip()
    if not s:
        return None
    ftype_lower = ftype.lower()
    if ftype_lower == "integer":
        try:
            number = float(s)
            if not math.isfinite(number) or number != int(number):
                raise ValueError(s)
            return int(number)
        except (ValueError, TypeError, OverflowError):
            raise CoerceError(s)
    if ftype_lower in ("decimal", "float", "number"):
        try:
            number = float(s)
        except (ValueError, TypeError):
            raise CoerceError(s)
        if not math.isfinite(number):
            raise CoerceError(s)
        return number
    if ftype_lower == "boolean":
        normalized = s.lower()
        if normalized in {"true", "1", "yes", "y", "on"}:
            return True
        if normalized in {"false", "0", "no", "n", "off"}:
            return False
        raise CoerceError(s)
    if ftype_lower == "date":
        try:
            return datetime.fromisoformat(s).date().isoformat()
        except ValueError:
            raise CoerceError(s)
    return s


def _lot_no_norm(raw: str) -> int:
    """Convert key string to sortable integer (0 if non-numeric)."""
    cleaned = "".join(c for c in raw if c.isdigit())
    try:
        v = int(cleaned[:18]) if cleaned else 0
        return min(v, 9_223_372_036_854_775_807)   # BigInteger max
    except (ValueError, OverflowError):
        return 0


# ── Import helpers ────────────────────────────────────────────────────────────

def _threshold_bytes() -> int:
    try:
        return int(float(os.environ.get("GENERIC_FORMS_ASYNC_THRESHOLD_MB", "1")) * 1024 * 1024)
    except (ValueError, TypeError):
        return 1048576


async def _read_upload(file: UploadFile) -> bytes:
    """讀取上傳檔，最多讀到上限再多一個位元組；超過就回 413。

    不帶上限的 read() 會把整個檔案讀進記憶體，之後才有機會檢查大小。
    """
    settings = get_settings()
    content = await file.read(settings.max_upload_size_bytes + 1)
    if len(content) > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"檔案大小超過 {settings.max_upload_size_mb}MB 限制",
        )
    return content


def _parse_csv_content(content: bytes) -> tuple["pd.DataFrame | None", "HTTPException | None"]:
    try:
        df = pd.read_csv(io.BytesIO(content), encoding="utf-8-sig", dtype=str)
    except Exception as exc:
        return None, _unreadable(exc)
    df = df.replace(r"^\s*$", pd.NA, regex=True).dropna(how="all")
    return df, None


def _map_row(row_dict: dict, fields: list[dict]) -> tuple[dict, list[str]]:
    row_data: dict[str, Any] = {}
    row_errors: list[str] = []
    for field in fields:
        field_key = field.get("fieldKey") or field.get("name")
        source_name = field.get("sourceName") or field_key
        ftype = field.get("type", "string")
        try:
            coerced = _coerce(row_dict.get(source_name), ftype)
        except CoerceError as exc:
            label = _TYPE_LABELS.get(ftype.lower(), ftype)
            row_errors.append(f"'{source_name}' 的值「{exc}」不是有效的{label}")
            continue
        if field.get("required") and coerced is None:
            row_errors.append(f"'{source_name}' 為必填欄位")
        else:
            row_data[field_key] = coerced
    return row_data, row_errors


def _key_val_for(row_data: dict, key_fields: list[str]) -> str:
    if key_fields:
        val = "_".join(str(row_data.get(k) or "") for k in key_fields)
        return val if val.strip("_") else str(uuid.uuid4())
    return str(uuid.uuid4())


def _actor(request: Request) -> str | None:
    actor = (
        getattr(request.state, "auth_api_key_label", None)
        or getattr(request.state, "actor_user_id", None)
        or getattr(request.state, "auth_api_key_id", None)
    )
    return str(actor)[:100] if actor else None


async def _record_activity(
    request: Request, tenant_id: uuid.UUID, action: str, describe: str, status_code: int = 200, **metadata: Any
) -> None:
    """Write the operation to the operations log and to the audit events (both best effort)."""
    # tenant_id lets the operations log attribute the row; the tenant-scoped log viewer hides unattributed rows.
    report_user_action(action=action, describe=describe, tenant_id=tenant_id, **metadata)
    state = request.state
    await write_audit_event_best_effort(
        tenant_id=tenant_id,
        actor_api_key_id=getattr(state, "auth_api_key_id", None),
        actor_label_snapshot=_actor(request),
        request_id=getattr(state, "request_id", None),
        method=request.method,
        path=request.url.path,
        status_code=status_code,
        action=action,
        metadata={"describe": describe, **metadata},
        client_host=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )


# ponytail: in-memory, single-process only — upgrade to DB model if multi-worker/restart-safe needed
_import_jobs: dict[str, dict] = {}


async def _do_commit(
    job_id: str,
    content: bytes,
    station_id: uuid.UUID,
    schema_id: uuid.UUID,
    tenant_id: uuid.UUID,
    fields: list[dict],
    key_fields: list[str],
) -> None:
    _import_jobs[job_id]["status"] = "running"
    total = imported = skipped = error_count = 0
    try:
        df, exc = _parse_csv_content(content)
        if exc:
            _import_jobs[job_id].update(
                status="failed", message=exc.detail,
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
            return
        if df is None or df.empty:
            _import_jobs[job_id].update(status="done", finished_at=datetime.now(timezone.utc).isoformat())
            return
        total = len(df)
        seen_keys: set[str] = set()
        async with get_db_context() as db:
            for row in df.itertuples(index=False):
                row_data, row_errors = _map_row(row._asdict(), fields)
                if row_errors:
                    error_count += 1
                    continue
                key_val = _key_val_for(row_data, key_fields)[:50]
                if key_val in seen_keys:
                    skipped += 1
                    continue
                exists = (
                    await db.execute(
                        select(GenericRecord.id).where(
                            GenericRecord.tenant_id == tenant_id,
                            GenericRecord.station_id == station_id,
                            GenericRecord.lot_no_raw == key_val,
                        )
                    )
                ).scalar_one_or_none()
                if exists:
                    skipped += 1
                    continue
                seen_keys.add(key_val)
                db.add(GenericRecord(
                    tenant_id=tenant_id,
                    station_id=station_id,
                    schema_version_id=schema_id,
                    lot_no_raw=key_val[:50],
                    lot_no_norm=_lot_no_norm(key_val),
                    data=row_data,
                ))
                imported += 1
        _import_jobs[job_id].update(
            status="done",
            total=total, imported=imported, skipped=skipped, error_count=error_count,
            finished_at=datetime.now(timezone.utc).isoformat(),
        )
    except Exception:
        _import_jobs[job_id].update(status="failed", finished_at=datetime.now(timezone.utc).isoformat())
        raise


async def _get_station(code: str, tenant_id: uuid.UUID, db: AsyncSession) -> Station:
    station = (
        await db.execute(
            select(Station).where(
                Station.tenant_id == tenant_id,
                Station.code == code.strip(),
            )
        )
    ).scalar_one_or_none()
    if not station:
        raise HTTPException(status_code=404, detail=f"找不到表單 {code}")
    return station


async def _latest_schema(station_id: uuid.UUID, db: AsyncSession) -> StationSchema | None:
    return (await db.execute(select(StationSchema).where(StationSchema.station_id == station_id)
                             .order_by(StationSchema.version.desc()).limit(1))).scalar_one_or_none()


async def _published_version(station_id: uuid.UUID, db: AsyncSession) -> int | None:
    return await db.scalar(select(StationSchema.version).where(StationSchema.station_id == station_id,
                                                               StationSchema.status == "published"))


async def _in_use_schema(station: Station, db: AsyncSession) -> StationSchema | None:
    """The version records are written to, chosen as the upload chooses it (upload_csv): the published version of a
    form with its own table, otherwise the active version the older routes read. None for a form with drafts only."""
    if await _has_form_table(station.id, db):
        return (await db.execute(select(StationSchema).where(StationSchema.station_id == station.id,
                                                             StationSchema.status == "published"))).scalar_one_or_none()
    return await _active_schema(station.id, db)


async def _has_form_table(station_id: uuid.UUID, db: AsyncSession) -> bool:
    from app.models.core.form_table import FormTable
    return await db.scalar(select(FormTable.station_id).where(FormTable.station_id == station_id)) is not None


async def _refuse_published(station: Station, db: AsyncSession) -> None:
    """The routes that read or write GenericRecord must not touch a form published into its own table (D209):
    its records live there, within the caller's data scopes, and nowhere else."""
    if await _has_form_table(station.id, db):
        raise HTTPException(status_code=409, detail="此表單已發布，紀錄請在「上傳資料」頁上傳，"
                                                    "並在「紀錄查詢」頁查看")


def _assign_keys(fields: list[FieldDef], earlier: list[StationSchema]) -> list[str]:
    """A field key per field: the one it already has, else the one its name had in an earlier version, else the next
    free field_<n>. Keys never change, so a later version can be published (only new fields may be added)."""
    known_keys, by_name, numbers = set(), {}, [0]
    for version in earlier:
        for field in version.record_fields or []:
            key = field.get("fieldKey")
            if not isinstance(key, str):
                continue
            known_keys.add(key)
            by_name.setdefault(field.get("name"), key)
            if key.startswith("field_") and key[6:].isdigit():
                numbers.append(int(key[6:]))
    next_number = max(numbers) + 1
    keys = []
    for field in fields:
        if field.field_key is not None and field.field_key not in known_keys:
            raise HTTPException(status_code=422, detail=f"欄位「{field.name}」的欄位鍵 {field.field_key} 不屬於這張表單")
        key = field.field_key or by_name.get(field.name)
        if key is None:
            key = f"field_{next_number}"
            next_number += 1
        keys.append(key)
    # Two fields with one key (the same name twice) are refused by read_definition right after.
    return keys


async def _active_schema(station_id: uuid.UUID, db: AsyncSession) -> StationSchema | None:
    return (
        await db.execute(
            select(StationSchema)
            .where(StationSchema.station_id == station_id, StationSchema.is_active == True)
            .order_by(StationSchema.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


def _flow_codes(link: StationLink) -> list[str]:
    codes = (link.link_config or {}).get("flowCodes")
    return [str(code) for code in codes] if isinstance(codes, list) else ["default"]


def _would_create_cycle(links: list[StationLink], flow_code: str, from_id: uuid.UUID, to_id: uuid.UUID) -> bool:
    graph: dict[uuid.UUID, list[uuid.UUID]] = {}
    for link in links:
        if flow_code in _flow_codes(link):
            graph.setdefault(link.from_station_id, []).append(link.to_station_id)
    graph.setdefault(from_id, []).append(to_id)
    stack = [to_id]
    seen: set[uuid.UUID] = set()
    while stack:
        current = stack.pop()
        if current == from_id:
            return True
        if current not in seen:
            seen.add(current)
            stack.extend(graph.get(current, []))
    return False


def _to_dataflow_link(link: StationLink, stations: dict[uuid.UUID, Station], flow_code: str) -> DataflowLinkRead:
    mappings = (link.link_config or {}).get("keyMappings", {})
    mapping = mappings.get(flow_code, {}) if isinstance(mappings, dict) else {}
    return DataflowLinkRead(
        id=str(link.id), flow_code=flow_code,
        from_station_code=stations[link.from_station_id].code,
        to_station_code=stations[link.to_station_id].code,
        parent_column=mapping.get("parentColumn"), child_column=mapping.get("childColumn"),
        sort_order=link.sort_order,
    )


# ── Routes ───────────────────────────────────────────────────────────────────

@router.get("/dataflows/links", response_model=list[DataflowLinkRead])
async def list_dataflow_links(
    flow_code: str = "default",
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    stations = (await db.execute(select(Station).where(Station.tenant_id == tenant.id))).scalars().all()
    station_map = {station.id: station for station in stations}
    links = (await db.execute(select(StationLink).where(StationLink.tenant_id == tenant.id))).scalars().all()
    return [_to_dataflow_link(link, station_map, flow_code) for link in links if flow_code in _flow_codes(link)]


@router.post("/dataflows/links", response_model=DataflowLinkRead)
@router.put("/dataflows/links", response_model=DataflowLinkRead)
async def upsert_dataflow_link(
    body: DataflowLinkIn,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    flow_code = body.flow_code.strip()
    if not flow_code:
        raise HTTPException(status_code=422, detail="請填寫資料流代碼")
    from_station = await _get_station(body.from_station_code, tenant.id, db)
    to_station = await _get_station(body.to_station_code, tenant.id, db)
    if from_station.id == to_station.id:
        raise HTTPException(status_code=422, detail="關聯的上游與下游不能是同一張表單")
    # A form published into its own table is linked through form_links only (D209, contract section 11).
    if await _has_form_table(from_station.id, db) or await _has_form_table(to_station.id, db):
        raise HTTPException(status_code=409, detail="已發布的表單之間的關聯不在這裡設定，請洽管理者")
    links = (await db.execute(select(StationLink).where(StationLink.tenant_id == tenant.id))).scalars().all()
    existing = next((link for link in links if link.from_station_id == from_station.id and link.to_station_id == to_station.id), None)
    already_in_flow = existing is not None and flow_code in _flow_codes(existing)
    if not already_in_flow and _would_create_cycle(links, flow_code, from_station.id, to_station.id):
        raise HTTPException(status_code=409, detail=f"這條關聯會讓資料流「{flow_code}」形成循環")
    link = existing or StationLink(
        tenant_id=tenant.id, from_station_id=from_station.id, to_station_id=to_station.id,
        link_type="sequential", link_config={}, sort_order=body.sort_order,
    )
    config = dict(link.link_config or {})
    config["flowCodes"] = sorted(set(_flow_codes(link) if existing else []) | {flow_code})
    mappings = dict(config.get("keyMappings") or {})
    mappings[flow_code] = {"parentColumn": body.parent_column, "childColumn": body.child_column}
    config["keyMappings"] = mappings
    link.link_config = config
    link.sort_order = body.sort_order
    if not existing:
        db.add(link)
    await db.commit()
    await db.refresh(link)
    return _to_dataflow_link(link, {from_station.id: from_station, to_station.id: to_station}, flow_code)


@router.delete("/dataflows/links/{from_code}/{to_code}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataflow_link(
    from_code: str,
    to_code: str,
    flow_code: str = "default",
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    from_station = await _get_station(from_code, tenant.id, db)
    to_station = await _get_station(to_code, tenant.id, db)
    link = (await db.execute(select(StationLink).where(
        StationLink.tenant_id == tenant.id,
        StationLink.from_station_id == from_station.id,
        StationLink.to_station_id == to_station.id,
    ))).scalar_one_or_none()
    if not link or flow_code not in _flow_codes(link):
        raise HTTPException(status_code=404, detail="找不到這條關聯")
    remaining = [code for code in _flow_codes(link) if code != flow_code]
    if not remaining:
        await db.delete(link)
    else:
        config = dict(link.link_config or {})
        config["flowCodes"] = remaining
        mappings = dict(config.get("keyMappings") or {})
        mappings.pop(flow_code, None)
        config["keyMappings"] = mappings
        link.link_config = config
    await db.commit()

@router.get("/forms", response_model=list[StationRead])
async def list_forms(
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """List all form types for the current tenant."""
    stations = (
        await db.execute(
            select(Station)
            .where(Station.tenant_id == tenant.id)
            .order_by(Station.sort_order, Station.code)
        )
    ).scalars().all()

    result = []
    for st in stations:
        # The latest version, draft or not, is what the design screen edits; records go to the one in use.
        schema = await _latest_schema(st.id, db)
        result.append(_to_station_read(st, schema, await _published_version(st.id, db), await _version_fields(st.id, db),
                                       await _in_use_schema(st, db)))
    return result


@router.post("/forms", response_model=StationRead, status_code=status.HTTP_201_CREATED)
async def create_form(
    body: StationCreate,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Create a new form type (station)."""
    code = body.code.strip()
    if not code:
        raise HTTPException(status_code=422, detail="請填寫表單代號")

    existing = (
        await db.execute(
            select(Station).where(Station.tenant_id == tenant.id, Station.code == code)
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail=f"表單代號 {code} 已存在")

    station = Station(
        tenant_id=tenant.id,
        code=code,
        name=body.name.strip() or code,
        sort_order=body.sort_order,
        has_items=False,
    )
    db.add(station)
    await db.commit()
    await db.refresh(station)
    await _record_activity(request, tenant.id, "forms.create", f"form={code}", 201, form_code=code)
    return _to_station_read(station, None)


@router.delete("/forms/{code}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_form(
    code: str,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Delete a form type that is still a draft, with its older-style records.

    A form published into its own table is never deleted (decided 2026-11-18, option B of the handover list): its
    records live in that table, and removing only the form would leave the table and its records behind with nothing
    pointing at them. A form that ships with a Kit is the Kit's, not the screen's, and is refused too. Published is
    told by form_tables, as the two older routes tell it."""
    station = await _get_station(code, tenant.id, db)
    if station.has_items:
        raise HTTPException(status_code=409, detail="這張表單由系統提供，不能刪除")
    if await _has_form_table(station.id, db):
        raise HTTPException(status_code=409, detail="這張表單已發布，紀錄都保存在系統中，不能刪除")

    # Delete records (no ORM cascade to GenericRecord)
    await db.execute(
        sql_delete(GenericRecord).where(
            GenericRecord.station_id == station.id,
            GenericRecord.tenant_id == tenant.id,
        )
    )
    # Delete schemas
    await db.execute(
        sql_delete(StationSchema).where(StationSchema.station_id == station.id)
    )
    await db.execute(
        sql_delete(StationLink).where(
            StationLink.tenant_id == tenant.id,
            or_(StationLink.from_station_id == station.id, StationLink.to_station_id == station.id),
        )
    )
    # Delete station
    await db.execute(sql_delete(Station).where(Station.id == station.id))
    await db.commit()
    await _record_activity(request, tenant.id, "forms.delete", f"form={code}", 204, form_code=code)


@router.put("/forms/{code}/schema", response_model=StationRead)
async def set_schema(
    code: str,
    body: SchemaIn,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Save a new draft version of the form (D209). Nothing changes for records until the draft is published."""
    station = await _get_station(code, tenant.id, db)
    if station.has_items:
        # This route can only describe the fields of a record. A draft saved here would drop the items, and such a
        # draft can never be published (contract 9, point 4: a later version may not add or remove items).
        raise HTTPException(status_code=409, detail="這張表單帶有明細，欄位定義由系統提供，不能在畫面上修改")
    reason = await DB_CAPABILITIES["db.edit-reasons.validate"](
        db=db, tenant_id=tenant.id, reason_id=body.reason_id
    )
    # The form's publish lock before its versions are read (D229): an installation publishing a delivered definition
    # holds it while it decides and writes, so a draft saved meanwhile is either seen by it or saved after it.
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key(station.id)})
    earlier = (await db.execute(select(StationSchema).where(StationSchema.station_id == station.id))).scalars().all()
    max_ver = max((version.version for version in earlier), default=0)

    keys = _assign_keys(body.fields, earlier)
    key_fields = [key for key, f in zip(keys, body.fields) if f.is_key]
    # One field format (contract 7.1): fieldKey, sourceName (the column of an import file), label. name and is_key stay
    # for the screen and the readers that have not moved to the new model yet.
    field_dicts = [{"fieldKey": key, "name": f.name, "label": f.label or f.name, "type": f.type, "required": f.required,
                    "is_key": f.is_key, "sourceName": f.source_name or f.name,
                    # Only what was set, so a definition without limits reads as it always did; an empty box is no limit.
                    **{name: value for name, value in (("min", f.min), ("max", f.max), ("options", f.options))
                       if value is not None and value != ""},
                    **({"disabled": True} if f.disabled else {})} for key, f in zip(keys, body.fields)]
    try:
        read_definition(field_dicts, None, key_fields)
    except Rejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    actor = _actor(request)

    schema = StationSchema(
        station_id=station.id,
        version=max_ver + 1,
        status="draft",
        # Records keep going to the published version; publishing turns this one on.
        is_active=False,
        record_fields=field_dicts,
        item_fields=None,
        unique_key_fields=key_fields,
        csv_signature_columns=[(f.source_name or f.name) for f in body.fields],
        csv_filename_pattern=None,
        csv_field_mapping={f.name: (f.source_name or f.name) for f in body.fields},
        reason_id=body.reason_id,
        reason_text=reason["label"],
        created_by=actor,
    )
    db.add(schema)
    await db.commit()
    await db.refresh(schema)
    await _record_activity(
        request, tenant.id, "forms.schema.save", f"form={code} version={schema.version}",
        form_code=code, version=schema.version, reason=reason["label"],
    )
    # The screen replaces the form with this answer, so it carries the version in use as the list does: a draft saved
    # here must not show on the upload page (D218).
    return _to_station_read(station, schema, await _published_version(station.id, db), await _version_fields(station.id, db),
                            await _in_use_schema(station, db))


async def _draft_of(code: str, tenant: Tenant, db: AsyncSession) -> tuple[Station, StationSchema]:
    station = await _get_station(code, tenant.id, db)
    draft = await _latest_schema(station.id, db)
    if draft is None or draft.status != "draft":
        raise HTTPException(status_code=409, detail="沒有尚未發布的版本")
    return station, draft


@router.get("/forms/{code}/publish-check")
async def check_publish(
    code: str,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """What publishing the latest draft would do, by tier, with the older records that would no longer fit and the
    links that would stop working (D214, contract 13.5). Reads only; the fingerprint is what a publish confirms."""
    station, draft = await _draft_of(code, tenant, db)
    try:
        return await publish_check(db, tenant_id=tenant.id, schema_id=draft.id)
    except Rejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except NotFound:
        raise HTTPException(status_code=404, detail=f"找不到表單 {code}") from None


@router.post("/forms/{code}/publish", response_model=PublishResult)
async def publish_form(
    code: str,
    request: Request,
    body: PublishIn | None = None,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Publish the latest draft: the only action that creates or alters the form's table (D209, contract 3.3), by tier
    (D214, contract 13.4): a second-tier change needs the fingerprint of its impact check in `confirm`."""
    station, draft = await _draft_of(code, tenant, db)
    version = draft.version
    try:
        result = await publish(db, tenant_id=tenant.id, schema_id=draft.id, tiered=True,
                               confirm=body.confirm if body is not None else None)
    except Rejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except Held as exc:
        # The screen shows the check it is given here, so the person sees what holds the publish as it stands now.
        raise HTTPException(status_code=409, detail={"message": str(exc), "check": exc.check}) from None
    except Busy as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    except NotFound:
        raise HTTPException(status_code=404, detail=f"找不到表單 {code}") from None
    check = result["check"]
    impact = ({"tier": check["tier"], "changes": [{"field": c["field"], "kind": c["kind"], "tier": c["tier"],
                                                   "records": c["records"]} for c in check["changes"]]}
              if check is not None else {})
    await _record_activity(request, tenant.id, "forms.publish", f"form={code} version={version}",
                           form_code=code, version=version, added=result["added"], **impact)
    return PublishResult(form_id=str(station.id), version=version, added_fields=result["added"], check=check)


async def _list_domain_records(
    code: str,
    schema: "StationSchema | None",
    tenant: Tenant,
    page: int,
    page_size: int,
    db: AsyncSession,
) -> dict:
    """Read records directly from a domain physical table (e.g. daihui_entry)."""
    from sqlalchemy import text as _text
    fields: list[dict] = schema.record_fields if schema else []
    field_keys = [
        f.get("fieldKey") or f.get("name")
        for f in fields
        if f.get("fieldKey") or f.get("name")
    ]
    lot_field_key = next(
        (f.get("fieldKey") or f.get("name") for f in fields if f.get("role") == "lot"),
        None,
    )
    offset = max(0, (page - 1) * page_size)
    tid = str(tenant.id)

    try:
        total = (
            await db.execute(
                _text(f'SELECT COUNT(*) FROM "{safe_identifier(code)}" WHERE "_tenant_id" = :tid'),
                {"tid": tid},
            )
        ).scalar() or 0
    except Exception:
        total = 0

    safe_keys = [k for k in field_keys if k.replace("_", "").isalnum()]
    if not safe_keys:
        return {"total": total, "page": page, "page_size": page_size, "records": []}

    try:
        col_sql = ", ".join(f'"{k}"' for k in safe_keys)
        field_keys = safe_keys
        raw_rows = (
            await db.execute(
                _text(
                    f'SELECT {col_sql}, "_import_job_id", "_row_index", "_imported_at" '
                    f'FROM "{safe_identifier(code)}" WHERE "_tenant_id" = :tid '
                    f'ORDER BY "_imported_at" DESC NULLS LAST OFFSET :offset LIMIT :lim'
                ),
                {"tid": tid, "offset": offset, "lim": page_size},
            )
        ).mappings().all()
    except Exception:
        raw_rows = []

    records = []
    for r in raw_rows:
        data = {k: r.get(k) for k in field_keys}
        lot_raw = str(r[lot_field_key]) if lot_field_key and r.get(lot_field_key) is not None else str(r.get("_row_index", ""))
        imported_at = r.get("_imported_at")
        records.append({
            "id": f'{r.get("_import_job_id", "")}_{r.get("_row_index", "")}',
            "lot_no_raw": lot_raw,
            "data": data,
            "created_at": imported_at.isoformat() if imported_at and hasattr(imported_at, "isoformat") else (str(imported_at) if imported_at else None),
        })

    return {"total": total, "page": page, "page_size": page_size, "records": records}


@router.get("/forms/{code}/records")
async def list_records(
    code: str,
    page: int = 1,
    page_size: int = 50,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """List records for a form type (paginated)."""
    station = await _get_station(code, tenant.id, db)
    await _refuse_published(station, db)
    schema = await _active_schema(station.id, db)

    # Domain-backed tables (registered in table_registry) store rows in the physical table,
    # not GenericRecord. Check table_registry so this works for any client/project name.
    from app.models.core.schema_registry import TableRegistry
    is_domain = (
        await db.execute(select(TableRegistry.id).where(TableRegistry.table_code == code).limit(1))
    ).scalar_one_or_none() is not None
    if is_domain:
        return await _list_domain_records(code, schema, tenant, page, page_size, db)

    offset = max(0, (page - 1) * page_size)
    total = (
        await db.execute(
            select(func.count(GenericRecord.id)).where(
                GenericRecord.tenant_id == tenant.id,
                GenericRecord.station_id == station.id,
            )
        )
    ).scalar() or 0

    rows = (
        await db.execute(
            select(GenericRecord)
            .where(
                GenericRecord.tenant_id == tenant.id,
                GenericRecord.station_id == station.id,
            )
            .order_by(GenericRecord.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )
    ).scalars().all()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "records": [
            {
                "id": str(r.id),
                "lot_no_raw": r.lot_no_raw,
                "data": r.data,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
    }


@router.get("/forms/{code}/upload-scopes")
async def list_upload_scopes(
    code: str,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """The scopes the caller may upload records of this form into, so the upload page can ask which one when there
    are several (contract 3.4). Only the caller's own: a scope of another unit is never named."""
    await _get_station(code, tenant.id, db)
    try:
        access = await request_access(request, db)
    except NoAccess as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    return {"scopes": sorted(access.scopes)}


@router.post("/forms/{code}/upload", response_model=UploadResult)
async def upload_csv(
    code: str,
    request: Request,
    file: UploadFile = File(...),
    allow_duplicate: bool = Form(False),
    dry_run: bool = Form(False),
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Upload a CSV and import rows using the form's active schema.

    dry_run (published forms only, D220): the file is judged exactly as an upload judges it, by the same code, and
    nothing is written. The upload page shows the answer before the person confirms."""
    station = await _get_station(code, tenant.id, db)
    if await _has_form_table(station.id, db):
        return await _upload_published(station, request, file, allow_duplicate, db, dry_run)
    if dry_run:
        # This path skips rows instead of refusing the file, so it has no answer that would hold for the real upload.
        raise HTTPException(status_code=422, detail="這張表單尚未發布到自己的資料表，不能用這種方式預先檢查")
    schema = await _active_schema(station.id, db)
    if not schema:
        # Read by the person on the upload page: what to do next, in their words, and no route.
        how = ("這張表單由系統提供，請洽管理者。" if station.has_items
               else "請先在「欄位定義」頁儲存欄位定義，再按「發布」。")
        raise HTTPException(status_code=422, detail="這張表單尚未發布，還不能上傳資料。" + how)

    content = await _read_upload(file)
    try:
        df = pd.read_csv(io.BytesIO(content), encoding="utf-8-sig", dtype=str)
    except Exception as exc:
        raise _unreadable(exc) from None

    df = df.replace(r"^\s*$", pd.NA, regex=True).dropna(how="all")
    if df.empty:
        return UploadResult(total=0, imported=0, imported_records=0, imported_items=0, skipped=0, errors=[])

    fields: list[dict] = schema.record_fields or []

    # Reject upload when no CSV column matches any schema field
    if fields:
        csv_columns = set(df.columns)
        schema_source_names = {f.get("sourceName") or f.get("name") for f in fields if f.get("sourceName") or f.get("name")}
        if not csv_columns & schema_source_names:
            raise HTTPException(
                status_code=422,
                detail=f"檔案的欄名都對不上這張表單。應有的欄名：{'、'.join(sorted(schema_source_names))}；"
                       f"檔案中的欄名：{'、'.join(sorted(csv_columns))}",
            )

    # Support both API-created format (name/is_key) and bootstrap format (fieldKey/sourceName/role)
    key_fields = [
        f.get("fieldKey") or f.get("name")
        for f in fields
        if f.get("is_key") or f.get("role") == "lot"
    ]

    imported = 0
    skipped = 0
    errors: list[dict] = []

    for row_idx, row in enumerate(df.itertuples(index=False)):
        row_data, row_errors = _map_row(row._asdict(), fields)

        if row_errors:
            errors.append({"row": row_idx + 1, "errors": row_errors})
            continue

        key_val = (
            "_".join(str(row_data.get(k) or "") for k in key_fields if k)
            if key_fields
            else str(uuid.uuid4())
        )
        if not key_val.strip("_"):
            key_val = str(uuid.uuid4())

        if not allow_duplicate:
            exists = (
                await db.execute(
                    select(GenericRecord.id).where(
                        GenericRecord.tenant_id == tenant.id,
                        GenericRecord.station_id == station.id,
                        GenericRecord.lot_no_raw == key_val[:50],
                    )
                )
            ).scalar_one_or_none()
            if exists:
                skipped += 1
                continue

        db.add(
            GenericRecord(
                tenant_id=tenant.id,
                station_id=station.id,
                schema_version_id=schema.id,
                lot_no_raw=key_val[:50],
                lot_no_norm=_lot_no_norm(key_val),
                data=row_data,
            )
        )
        imported += 1

    await db.commit()
    await _record_activity(
        request, tenant.id, "forms.upload", f"form={code} imported={imported} skipped={skipped} errors={len(errors)}",
        form_code=code, imported=imported, skipped=skipped, error_count=len(errors),
    )
    return UploadResult(total=len(df), imported=imported, imported_records=imported, imported_items=0,
                        skipped=skipped, errors=errors[:10])


async def _upload_published(station: Station, request: Request, file: UploadFile, allow_duplicate: bool,
                            db: AsyncSession, dry_run: bool = False) -> UploadResult:
    """A file into a published form, through the common data entry (D209).

    All or nothing: a value that does not fit its field or a key that is already taken refuses the whole file and lists
    the rows, so a file is never half imported and nothing is skipped or overwritten (decision 7). Columns the form does
    not define are kept in extras. The scope is the one named in the form field scope_code, or the caller's only one.

    A form whose records carry items takes the same file the job import takes: rows with the same unique key are one
    record and each row one of its items (contract section 11, point 1). Never a record without its items.

    dry_run: everything above is done, then undone instead of committed, and no activity is recorded. The answer is
    the one the upload would give at this moment; another upload may still take a key before the person confirms.
    """
    if allow_duplicate:
        raise HTTPException(status_code=422, detail="已發布的表單不接受重複的紀錄")
    scope_code = (await request.form()).get("scope_code") or None
    content = await _read_upload(file)
    try:
        df = pd.read_csv(io.BytesIO(content), encoding="utf-8-sig", dtype=str)
    except Exception as exc:
        raise _unreadable(exc) from None
    df = df.replace(r"^\s*$", pd.NA, regex=True).dropna(how="all")
    schema = (await db.execute(select(StationSchema).where(StationSchema.station_id == station.id,
                                                           StationSchema.status == "published"))).scalar_one()
    # A field switched off is not read (contract 13.3); its column, and the former name of a renamed field's column,
    # are kept in extras and listed in the answer, never dropped without a word (13.4).
    fields = active(schema.record_fields)
    # A header that differs from a field's column name only by spaces around it is that column (see file_columns).
    df.columns = file_columns(df.columns, schema.record_fields, schema.item_fields)
    former = former_names(schema.record_fields, await _earlier_fields(station.id, schema, db))
    columns = {field["sourceName"]: field["fieldKey"] for field in fields}
    absent = [f for f in fields if f.get("required") and f["sourceName"] not in df.columns]
    if absent:
        present = set(df.columns)
        raise HTTPException(status_code=422, detail="檔案缺少必填欄位：" + "、".join(
            f["sourceName"] + renamed(f, former, present) for f in sorted(absent, key=lambda f: f["sourceName"])))
    kept_only = stored_only(schema.record_fields, schema.item_fields, former, df.columns)
    try:
        access = await request_access(request, db)
    except NoAccess as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    errors: list[dict] = []
    # Rows refused because their key is taken, counted from the entry's Conflict and never from the words shown.
    taken = 0
    written_records, written_items = len(df), 0
    rows = [(number, {column: (None if pd.isna(value) else value) for column, value in row.items()})
            for number, row in enumerate(df.to_dict(orient="records"), start=1)]
    try:
        if schema.item_fields is not None:
            errors, taken, written_records, written_items = await _insert_with_items(db, access, station, schema, rows,
                                                                                     scope_code, former)
        else:
            candidates: list[tuple[int, dict]] = []
            for number, clean in rows:
                values = {columns[column]: value for column, value in clean.items() if column in columns}
                required = [f["sourceName"] for f in fields if f.get("required") and values.get(f["fieldKey"]) is None]
                if required:
                    errors.append({"row": number, "errors": [f"'{name}' 為必填欄位" for name in required]})
                    continue
                extras = {column: value for column, value in clean.items() if column not in columns and value is not None}
                candidates.append((number, {"values": values, "extras": extras, "items": None}))
            # The whole file in one call (D216): every row is still judged and named, and a refused file writes nothing.
            problems = await entry.insert_records(db, access, station.id, [record for _, record in candidates],
                                                  scope_code=scope_code)
            for index, problem in problems.items():
                taken += isinstance(problem, Conflict)
                errors.append({"row": candidates[index][0],
                               "errors": [KEY_TAKEN if isinstance(problem, Conflict) else str(problem)]})
            errors.sort(key=lambda error: error["row"])
    except NotFound:
        raise HTTPException(status_code=404, detail=f"找不到表單 {station.code}") from None
    except Conflict:
        # Another upload stored one of these keys between the check and the write. The rows cannot be named, but the
        # person must know nothing was written, so that sending the file again cannot leave it half in (D216).
        await db.rollback()
        raise HTTPException(status_code=409, detail=RACE_TAKEN) from None
    if errors:
        await db.rollback()
        raise HTTPException(status_code=409 if taken == len(errors) else 422,
                            detail={"message": f"{len(errors)} 列無法匯入，整個檔案都沒有寫入", "errors": errors})
    if dry_run:
        await db.rollback()
        return UploadResult(total=len(df), imported=0, imported_records=written_records, imported_items=written_items,
                            skipped=0, errors=[], stored_only=kept_only)
    await db.commit()
    await _record_activity(request, station.tenant_id, "forms.upload", f"form={station.code} imported={len(df)}",
                           form_code=station.code, imported=len(df), skipped=0, error_count=0)
    return UploadResult(total=len(df), imported=len(df), imported_records=written_records, imported_items=written_items,
                        skipped=0, errors=[], stored_only=kept_only)


async def _earlier_fields(station_id: uuid.UUID, current: StationSchema, db: AsyncSession) -> list[list[dict]]:
    """The record fields of the form's other versions, newest first: where a renamed column's former name is found."""
    return list((await db.execute(select(StationSchema.record_fields).where(
        StationSchema.station_id == station_id, StationSchema.id != current.id)
        .order_by(StationSchema.version.desc()))).scalars())


async def _insert_with_items(db: AsyncSession, access: Any, station: Station, schema: StationSchema,
                             rows: list[tuple[int, dict]], scope_code: str | None,
                             former: dict | None = None) -> tuple[list[dict], int, int, int]:
    """The rows of a file into a form whose records carry items, grouped by the rule of app.form_data.rows (the one
    the job import uses). Returns the rows that cannot be written, as the upload answers them, and how many of them
    were refused because their key is taken, then the records and item rows the file makes; the caller writes nothing
    when there is any error. Rows that cannot be read are answered
    before anything is tried, as the job import does."""
    records, unreadable = plan(schema.record_fields, schema.item_fields, list(schema.unique_key_fields or []), rows, former)
    if unreadable:
        return [{"row": number, "errors": [f"'{e['field']}' {e['message']}" if e["field"] else e["message"] for e in found]}
                for number, found in sorted(unreadable.items())], 0, 0, 0
    errors: list[dict] = []
    taken = 0
    problems = await entry.insert_records(db, access, station.id, records, scope_code=scope_code)
    for index, problem in problems.items():
        numbers = records[index]["rows"]
        if isinstance(problem, Conflict):
            errors += [{"row": number, "errors": [KEY_TAKEN]} for number in numbers]
            taken += len(numbers)
        else:
            errors += [{"row": number, "errors": [str(problem)]} for number in numbers]
    return (sorted(errors, key=lambda error: error["row"]), taken, len(records),
            sum(len(record["items"] or []) for record in records))


@router.delete("/forms/{code}/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_record(
    code: str,
    record_id: uuid.UUID,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Delete a single record."""
    station = await _get_station(code, tenant.id, db)
    await _refuse_published(station, db)
    deleted = await db.execute(
        sql_delete(GenericRecord).where(
            GenericRecord.id == record_id,
            GenericRecord.tenant_id == tenant.id,
            GenericRecord.station_id == station.id,
        )
    )
    if deleted.rowcount == 0:
        raise HTTPException(status_code=404, detail="找不到紀錄")
    await db.commit()
    await _record_activity(
        request, tenant.id, "forms.record.delete", f"form={code} record={record_id}", 204,
        form_code=code, record_id=str(record_id),
    )


@router.post("/forms/{code}/import/preview", response_model=PreviewResult)
async def import_preview(
    code: str,
    file: UploadFile = File(...),
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Dry-run CSV import: validate rows and report duplicates without writing to DB."""
    station = await _get_station(code, tenant.id, db)
    await _refuse_published(station, db)
    schema = await _active_schema(station.id, db)
    if not schema:
        raise HTTPException(422, "這張表單還沒有欄位定義，請先在「欄位定義」頁儲存欄位定義")

    content = await _read_upload(file)
    df, exc = _parse_csv_content(content)
    if exc:
        raise exc
    if df.empty:
        return PreviewResult(total=0, preview_rows=[], errors=[], duplicate_count=0, valid_count=0)

    fields: list[dict] = schema.record_fields or []
    key_fields = [
        f.get("fieldKey") or f.get("name")
        for f in fields
        if f.get("is_key") or f.get("role") == "lot"
    ]

    valid_rows: list[tuple[dict, str]] = []
    errors: list[dict] = []
    for row_idx, row in enumerate(df.itertuples(index=False)):
        row_data, row_errors = _map_row(row._asdict(), fields)
        if row_errors:
            errors.append({"row": row_idx + 1, "errors": row_errors})
        else:
            valid_rows.append((row_data, _key_val_for(row_data, key_fields)))

    duplicate_count = 0
    new_rows: list[dict] = []
    for row_data, key_val in valid_rows:
        exists = (
            await db.execute(
                select(GenericRecord.id).where(
                    GenericRecord.tenant_id == tenant.id,
                    GenericRecord.station_id == station.id,
                    GenericRecord.lot_no_raw == key_val[:50],
                )
            )
        ).scalar_one_or_none()
        if exists:
            duplicate_count += 1
        else:
            new_rows.append(row_data)

    return PreviewResult(
        total=len(df),
        preview_rows=new_rows[:10],
        errors=errors,
        duplicate_count=duplicate_count,
        valid_count=len(valid_rows) - duplicate_count,
    )


@router.post("/forms/{code}/import/commit", response_model=CommitResult)
async def import_commit(
    code: str,
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Commit CSV import. Sync for files < GENERIC_FORMS_ASYNC_THRESHOLD_MB (default 1 MB), async otherwise."""
    station = await _get_station(code, tenant.id, db)
    await _refuse_published(station, db)
    schema = await _active_schema(station.id, db)
    if not schema:
        raise HTTPException(422, "這張表單還沒有欄位定義，請先在「欄位定義」頁儲存欄位定義")

    content = await _read_upload(file)
    fields: list[dict] = schema.record_fields or []
    key_fields = [
        f.get("fieldKey") or f.get("name")
        for f in fields
        if f.get("is_key") or f.get("role") == "lot"
    ]

    if len(content) >= _threshold_bytes():
        job_id = str(uuid.uuid4())
        _import_jobs[job_id] = {
            "tenant_id": tenant.id,
            "status": "pending",
            "total": 0, "imported": 0, "skipped": 0, "error_count": 0,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "finished_at": None,
        }
        background_tasks.add_task(
            _do_commit, job_id, content, station.id, schema.id, tenant.id, fields, key_fields
        )
        return CommitResult(total=0, imported=0, skipped=0, error_count=0, job_id=job_id)

    df, exc = _parse_csv_content(content)
    if exc:
        raise exc
    if df.empty:
        return CommitResult(total=0, imported=0, skipped=0, error_count=0)

    imported = skipped = error_count = 0
    seen_keys: set[str] = set()
    for row in df.itertuples(index=False):
        row_data, row_errors = _map_row(row._asdict(), fields)
        if row_errors:
            error_count += 1
            continue
        key_val = _key_val_for(row_data, key_fields)[:50]
        if key_val in seen_keys:
            skipped += 1
            continue
        exists = (
            await db.execute(
                select(GenericRecord.id).where(
                    GenericRecord.tenant_id == tenant.id,
                    GenericRecord.station_id == station.id,
                    GenericRecord.lot_no_raw == key_val,
                )
            )
        ).scalar_one_or_none()
        if exists:
            skipped += 1
            continue
        seen_keys.add(key_val)
        db.add(GenericRecord(
            tenant_id=tenant.id,
            station_id=station.id,
            schema_version_id=schema.id,
            lot_no_raw=key_val,
            lot_no_norm=_lot_no_norm(key_val),
            data=row_data,
        ))
        imported += 1
    await db.commit()
    await _record_activity(
        request, tenant.id, "forms.import", f"form={code} imported={imported} skipped={skipped} errors={error_count}",
        form_code=code, imported=imported, skipped=skipped, error_count=error_count,
    )
    return CommitResult(total=len(df), imported=imported, skipped=skipped, error_count=error_count)


@router.get("/forms/{code}/import-jobs/{job_id}", response_model=JobStatus)
async def get_import_job(
    code: str,
    job_id: str,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    """Get status of an async import job."""
    # Verify the station exists and belongs to this tenant
    await _get_station(code, tenant.id, db)
    job = _import_jobs.get(job_id)
    # 404 (not 403) for a job owned by another tenant, so we don't confirm the job_id exists at all.
    if not job or job.get("tenant_id") != tenant.id:
        raise HTTPException(404, f"找不到匯入工作 {job_id}")
    return JobStatus(
        job_id=job_id,
        status=job["status"],
        total=job.get("total", 0),
        imported=job.get("imported", 0),
        skipped=job.get("skipped", 0),
        error_count=job.get("error_count", 0),
        created_at=job["created_at"],
        finished_at=job.get("finished_at"),
        message=job.get("message"),
    )
