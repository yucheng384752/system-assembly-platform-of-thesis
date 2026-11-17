"""Reading the records of a published form, through the common data entry (D209, contract 3.5).

Every read is limited to the caller's tenant and scopes; outside them a record answers 404 exactly like a missing one.
The caller's scopes come from the Kit that signs users in (app.form_data.access); without it nothing is readable.
"""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.form_data import entry
from app.form_data.access import NoAccess, request_access
from app.form_data.definition import Conflict, NotFound, Rejected

router = APIRouter(prefix="/api/form-records", tags=["form-records"])


def _answer(error):
    """One mapping of the entry's refusals to HTTP for every route of this file."""
    if isinstance(error, NoAccess):
        return HTTPException(403, str(error))
    if isinstance(error, NotFound):
        return HTTPException(404, str(error))
    if isinstance(error, Conflict):
        return HTTPException(409, str(error))
    return HTTPException(422, str(error))


def _values(row):
    return {key: (str(value) if value is not None and not isinstance(value, (str, int, bool)) else value)
            for key, value in row["values"].items()}


def _json(row):
    return {"id": str(row["id"]), "scope_code": row["scope_code"], "schema_version_id": str(row["schema_version_id"]),
            "created_at": row["created_at"].isoformat(), "updated_at": row["updated_at"].isoformat(),
            "values": _values(row), "extras": row["extras"]}


def _order(sort):
    """'lot' or '-lot' (descending), several separated by commas."""
    if not sort:
        return ()
    return tuple((part[1:], "desc") if part.startswith("-") else (part, "asc") for part in sort.split(","))


@router.get("/{station_id}")
async def list_form_records(station_id: UUID, request: Request, limit: int = Query(50), offset: int = Query(0),
                            sort: str | None = Query(None, max_length=500), db: AsyncSession = Depends(get_db)):
    try:
        access = await request_access(request, db)
        rows = await entry.list_records(db, access, station_id, order_by=_order(sort), limit=limit, offset=offset)
        total = await entry.count_records(db, access, station_id)
    except (NoAccess, NotFound, Rejected, Conflict) as error:
        raise _answer(error) from None
    return {"total": total, "limit": limit, "offset": offset, "records": [_json(row) for row in rows]}


@router.get("/{station_id}/{record_id}")
async def get_form_record(station_id: UUID, record_id: UUID, request: Request, db: AsyncSession = Depends(get_db)):
    try:
        access = await request_access(request, db)
        row = await entry.get_record(db, access, station_id, record_id)
    except (NoAccess, NotFound, Rejected, Conflict) as error:
        raise _answer(error) from None
    return _json(row)


@router.get("/{station_id}/{record_id}/items")
async def list_form_record_items(station_id: UUID, record_id: UUID, request: Request, db: AsyncSession = Depends(get_db)):
    """The items of one record, in the order of the file. A form without items answers 422, whatever the record."""
    try:
        access = await request_access(request, db)
        rows = await entry.list_items(db, access, station_id, record_id)
    except (NoAccess, NotFound, Rejected, Conflict) as error:
        raise _answer(error) from None
    return {"items": [{"id": str(row["id"]), "row_no": row["row_no"], "values": _values(row), "extras": row["extras"]}
                      for row in rows]}
