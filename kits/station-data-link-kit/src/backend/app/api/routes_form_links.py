"""Setting up links between published forms and reading the records a link connects (contract 3.6, D209).

Settings belong to the tenant. Records are read through the common data entry, so both ends of a link are limited to
the caller's data scopes: a record outside them answers 404 like a missing one and never appears among the results.
The older station_links and /api/dataflows/links are a separate, untouched mechanism for forms not yet published.
"""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_tenant
from app.core.database import get_db
from app.form_data.access import NoAccess, request_access
from app.form_data.definition import NotFound, Rejected
from app.models.core.tenant import Tenant
from app.models.form_link import FormLink
from app.services.form_links import linked_records, read_rules, record_fields, would_create_cycle

router = APIRouter(prefix="/api/form-links", tags=["form-links"])


class LinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_station_id: UUID
    to_station_id: UUID
    flow_code: str = Field(default="default", min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_-]+$")
    rules: list[dict[str, str]]
    sort_order: int = Field(default=0, ge=0, le=9999)


def _link(link):
    return {"id": str(link.id), "from_station_id": str(link.from_station_id), "to_station_id": str(link.to_station_id),
            "flow_code": link.flow_code, "rules": link.rules, "sort_order": link.sort_order,
            # "composer-delivery" for a link the installation wrote from the delivered flow document (D256), else null.
            "created_by": link.created_by}


def _record(row):
    values = {key: (str(value) if value is not None and not isinstance(value, (str, int, bool)) else value)
              for key, value in row["values"].items()}
    return {"id": str(row["id"]), "scope_code": row["scope_code"], "schema_version_id": str(row["schema_version_id"]),
            "created_at": row["created_at"].isoformat(), "updated_at": row["updated_at"].isoformat(),
            "values": values, "extras": row["extras"]}


@router.get("")
async def list_form_links(flow_code: str | None = Query(None, max_length=50), tenant: Tenant = Depends(get_current_tenant),
                          db: AsyncSession = Depends(get_db)):
    query = select(FormLink).where(FormLink.tenant_id == tenant.id)
    if flow_code is not None:
        query = query.where(FormLink.flow_code == flow_code)
    links = (await db.execute(query.order_by(FormLink.flow_code, FormLink.sort_order, FormLink.id))).scalars().all()
    return [_link(link) for link in links]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_form_link(body: LinkIn, tenant: Tenant = Depends(get_current_tenant), db: AsyncSession = Depends(get_db)):
    if body.from_station_id == body.to_station_id:
        raise HTTPException(422, "關聯的兩端不能是同一張表單")
    try:
        rules = read_rules(body.rules, await record_fields(db, tenant.id, body.from_station_id),
                           await record_fields(db, tenant.id, body.to_station_id))
    except NotFound:
        raise HTTPException(404, "找不到已發布的表單") from None
    except Rejected as error:
        raise HTTPException(422, str(error)) from None
    edges = (await db.execute(select(FormLink.from_station_id, FormLink.to_station_id).where(
        FormLink.tenant_id == tenant.id, FormLink.flow_code == body.flow_code))).all()
    if would_create_cycle([tuple(edge) for edge in edges], body.from_station_id, body.to_station_id):
        raise HTTPException(409, f"這條關聯會讓流程 {body.flow_code} 形成循環，無法儲存")
    link = FormLink(tenant_id=tenant.id, from_station_id=body.from_station_id, to_station_id=body.to_station_id,
                    flow_code=body.flow_code, rules=rules, sort_order=body.sort_order)
    db.add(link)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "這兩張表單在這條流程已有相同序號的關聯") from None
    return _link(link)


@router.delete("/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_form_link(link_id: UUID, tenant: Tenant = Depends(get_current_tenant), db: AsyncSession = Depends(get_db)):
    link = (await db.execute(select(FormLink).where(FormLink.id == link_id, FormLink.tenant_id == tenant.id))).scalar_one_or_none()
    if link is None:
        raise HTTPException(404, "找不到關聯")
    await db.delete(link)
    await db.commit()


@router.get("/{link_id}/records/{record_id}")
async def list_linked_records(link_id: UUID, record_id: UUID, request: Request,
                              direction: str = Query("forward", pattern="^(forward|backward)$"),
                              limit: int = Query(50), offset: int = Query(0), db: AsyncSession = Depends(get_db)):
    """The records on the other end of the link that belong with this record. forward: the record is of the from
    form; backward: of the to form."""
    try:
        access = await request_access(request, db)
        link = (await db.execute(select(FormLink).where(FormLink.id == link_id, FormLink.tenant_id == access.tenant_id))).scalar_one_or_none()
        if link is None:
            raise HTTPException(404, "找不到關聯")
        total, rows = await linked_records(db, access, link, record_id, backward=direction == "backward", limit=limit, offset=offset)
    except NoAccess as error:
        raise HTTPException(403, str(error)) from None
    except NotFound as error:
        raise HTTPException(404, str(error)) from None
    except Rejected as error:
        raise HTTPException(422, str(error)) from None
    return {"total": total, "limit": limit, "offset": offset, "records": [_record(row) for row in rows]}
