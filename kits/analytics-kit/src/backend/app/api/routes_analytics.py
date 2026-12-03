from __future__ import annotations

import csv
import io
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_tenant
from app.core.database import get_db
from app.core.db_capabilities import DB_CAPABILITIES
from app.form_data import entry
from app.form_data.access import NoAccess, request_access
from app.form_data.definition import NotFound
from app.models.core.form_table import FormTable
from app.models.core.tenant import Tenant

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])

MAX_RANGE_DAYS = 366
EXPORT_LIMIT = 5000
# 試算表軟體會把這些字元開頭的儲存格當成公式執行。
CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _csv_safe(value: Any) -> Any:
    """匯出的文字若以公式字元開頭，前面加單引號，讓試算表把它當成純文字。

    檔名等欄位是使用者上傳時決定的；不處理的話，管理者用試算表開啟匯出檔時公式會被執行。
    """
    if isinstance(value, str) and value.startswith(CSV_FORMULA_PREFIXES):
        return "'" + value
    return value
NUMERIC_TYPES = {"integer", "decimal", "float", "number"}


def _date_range(date_from: str | None, date_to: str | None) -> tuple[str, str]:
    try:
        end = date.fromisoformat(date_to) if date_to else date.today()
        start = date.fromisoformat(date_from) if date_from else end - timedelta(days=29)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD") from exc
    if start > end:
        raise HTTPException(status_code=422, detail="date_from must not be after date_to")
    if (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail="Date range must not exceed 366 days")
    return start.isoformat(), end.isoformat()


def _optional_dates(date_from: str | None, date_to: str | None) -> tuple[str | None, str | None]:
    try:
        start = date.fromisoformat(date_from) if date_from else None
        end = date.fromisoformat(date_to) if date_to else None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD") from exc
    if start and end and start > end:
        raise HTTPException(status_code=422, detail="date_from must not be after date_to")
    return start.isoformat() if start else None, end.isoformat() if end else None


def _bucket_start(value: str, granularity: str) -> str:
    current = date.fromisoformat(value)
    if granularity == "week":
        current -= timedelta(days=current.isoweekday() - 1)
    elif granularity == "month":
        current = current.replace(day=1)
    return current.isoformat()


def _rebucket(daily: list[dict[str, Any]], granularity: str) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for item in daily:
        key = _bucket_start(item["bucket_start"], granularity)
        bucket = grouped.setdefault(
            key,
            {"bucket_start": key, "count": 0, "sum": None, "avg": None, "value_count": 0},
        )
        bucket["count"] += item["count"]
        if item.get("sum") is not None:
            bucket["sum"] = (bucket["sum"] or 0.0) + item["sum"]
            bucket["value_count"] += item.get("value_count", 0)
    result = []
    for bucket in grouped.values():
        value_count = bucket.pop("value_count")
        bucket["avg"] = bucket["sum"] / value_count if value_count else None
        result.append(bucket)
    return result


def _number_value(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(str(value).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


async def _published_counts(form_id: str, tenant_id: Any, date_from: str, date_to: str, request: Request,
                            db: AsyncSession) -> list[dict[str, Any]] | None:
    """The records per day of a form published into a table of its own (D209, D222), through the common data entry:
    the caller's tenant and data scopes only, as on the record list of the form. None when the form has no such
    table, so the caller counts its older records as before."""
    station_id = uuid.UUID(form_id)
    if await db.scalar(select(FormTable.station_id).where(FormTable.station_id == station_id)) is None:
        return None
    try:
        access = await request_access(request, db)
    except NoAccess as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    if access.tenant_id != tenant_id:
        raise HTTPException(status_code=403, detail="登入的帳號與查詢的場域不一致")
    try:
        counts = await entry.count_by_day(db, access, station_id, date_from=date.fromisoformat(date_from),
                                          date_to=date.fromisoformat(date_to))
    except NotFound:
        # The form has a table of its own, so its older records are not its records: counting those instead would
        # answer with a chart of something else.
        raise HTTPException(status_code=409, detail="這張表單的發布資料不完整，無法統計，請洽管理者") from None
    return [{"bucket_date": found.isoformat(), "count": count} for found, count in counts]


@router.get("/trend")
async def trend(
    code: str,
    request: Request,
    field: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    granularity: Literal["day", "week", "month"] = "day",
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    date_from, date_to = _date_range(date_from, date_to)
    forms = await DB_CAPABILITIES["db.forms.list"](db=db, tenant_id=tenant.id)
    form = next((item for item in forms if item.get("code") == code), None)
    if not form:
        raise HTTPException(status_code=404, detail=f"Form '{code}' not found")
    if field:
        field_def = next(
            (item for item in (form.get("fields") or []) if (item.get("fieldKey") or item.get("name")) == field),
            None,
        )
        if not field_def or str(field_def.get("type", "")).lower() not in NUMERIC_TYPES:
            raise HTTPException(status_code=422, detail="field must reference a numeric field")

    counts = await _published_counts(form["id"], tenant.id, date_from, date_to, request, db)
    if counts is not None and field:
        # The sums below read the older record table. Answering them as empty would be a wrong chart, not a missing one.
        raise HTTPException(status_code=422, detail="已發布的表單目前只提供筆數趨勢，還不能指定數值欄位")
    if counts is None:
        counts = await DB_CAPABILITIES["db.records.trend"](
            db=db,
            tenant_id=tenant.id,
            station_code=code,
            date_from=date_from,
            date_to=date_to,
        )
    daily = [
        {
            "bucket_start": item["bucket_date"],
            "count": item["count"],
            "sum": None,
            "avg": None,
            "value_count": 0,
        }
        for item in counts
    ]
    if field:
        by_date = {item["bucket_start"]: item for item in daily}
        records = await DB_CAPABILITIES["db.records.search"](
            db=db,
            tenant_id=tenant.id,
            station_id=form["id"],
            date_from=date_from,
            date_to=date_to,
            limit=5000,
        )
        for record in records:
            value = _number_value((record.get("data") or {}).get(field))
            created_at = record.get("created_at")
            if value is None or not created_at:
                continue
            key = datetime.fromisoformat(created_at).date().isoformat()
            bucket = by_date.get(key)
            if not bucket:
                continue
            bucket["sum"] = (bucket["sum"] or 0.0) + value
            bucket["value_count"] += 1
        for bucket in daily:
            bucket["avg"] = bucket["sum"] / bucket["value_count"] if bucket["value_count"] else None

    buckets = daily if granularity == "day" else _rebucket(daily, granularity)
    for bucket in buckets:
        bucket.pop("value_count", None)
    return {"granularity": granularity, "field": field, "buckets": buckets}


UploadJobStatus = Literal["PENDING", "VALIDATED", "IMPORTED"]


@router.get("/upload-history")
async def upload_history(
    date_from: str | None = None,
    date_to: str | None = None,
    status: UploadJobStatus | None = None,
    page: int = 1,
    page_size: int = 50,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    date_from, date_to = _optional_dates(date_from, date_to)
    return await DB_CAPABILITIES["db.upload.jobs.list"](
        db=db,
        tenant_id=tenant.id,
        date_from=date_from,
        date_to=date_to,
        status=status,
        page=page,
        page_size=page_size,
    )


@router.get("/upload-history/export")
async def export_upload_history(
    date_from: str | None = None,
    date_to: str | None = None,
    status: UploadJobStatus | None = None,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
):
    date_from, date_to = _optional_dates(date_from, date_to)
    result = await DB_CAPABILITIES["db.upload.jobs.list"](
        db=db,
        tenant_id=tenant.id,
        date_from=date_from,
        date_to=date_to,
        status=status,
        page=1,
        page_size=EXPORT_LIMIT,
    )
    if result["total"] > EXPORT_LIMIT:
        raise HTTPException(status_code=422, detail="Too many rows to export; narrow the filters")

    output = io.StringIO(newline="")
    columns = [
        "created_at",
        "process_id",
        "filename",
        "status",
        "total_rows",
        "valid_rows",
        "invalid_rows",
        "actor",
    ]
    writer = csv.DictWriter(output, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(
        {key: _csv_safe(value) for key, value in item.items()} for item in result["items"]
    )
    content = output.getvalue().encode("utf-8-sig")
    return StreamingResponse(
        iter([content]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="upload-history.csv"'},
    )
