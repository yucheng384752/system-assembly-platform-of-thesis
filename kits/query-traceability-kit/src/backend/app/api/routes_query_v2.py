"""Query V2 — cross-station lot search and traceability traversal."""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_tenant
from app.core.database import get_db
from app.form_data import entry
from app.form_data.access import NoAccess, request_access
from app.form_data.definition import NotFound
from app.models.core.form_table import FormTable
from app.models.core.tenant import Tenant
from app.models.generic_record import GenericRecord
from app.models.station import Station, StationLink
from app.utils.normalization import NormalizationError, normalize_lot_no

router = APIRouter(tags=["Query V2"])

MAX_TRACE_DEPTH = 5


# ── helpers ───────────────────────────────────────────────────────────────────

async def _station_map(tenant_id: uuid.UUID, db: AsyncSession) -> dict[uuid.UUID, Station]:
    rows = (
        await db.execute(select(Station).where(Station.tenant_id == tenant_id))
    ).scalars().all()
    return {s.id: s for s in rows}


def _record_dict(r: GenericRecord) -> dict[str, Any]:
    return {
        "id": str(r.id),
        "lot_no_raw": r.lot_no_raw,
        "data": r.data,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


def _shown_names(record_fields: dict) -> dict[str, str]:
    """Field key -> the name its value is answered under: what the record list calls the field. Two fields may carry
    the same display name; each then gets its field key added, so neither value replaces the other."""
    names = {key: spec.name for key, spec in record_fields.items() if not spec.disabled}
    repeated = {name for name in names.values() if list(names.values()).count(name) > 1}
    return {key: f"{name}（{key}）" if name in repeated else name for key, name in names.items()}


async def _published_records_for_lot(
    lot_no: str,
    tenant_id: uuid.UUID,
    request: Request,
    db: AsyncSession,
) -> dict[uuid.UUID, list[dict[str, Any]]]:
    """The records of the lot in forms published into tables of their own (D209, D221).

    Read through the common data entry, so the caller sees its tenant and its data scopes only, as on the record list
    of the form. A record belongs to the lot when one of the text fields of its unique key is exactly the lot number:
    for a form keyed by a lot alone that is its one record, for a form keyed by a lot and something more it is every
    record of the lot. Values are named as the record list names them (the display name, else the field name); a field
    switched off is left out, as it is there. Every record of the lot is read, page after page.

    When the tenant has a published form and the caller's scopes cannot be told, the whole search is refused (403)
    rather than answered without those forms: a search that silently left forms out would read as "not there".
    """
    station_ids = (await db.execute(
        select(FormTable.station_id).join(Station, Station.id == FormTable.station_id)
        .where(Station.tenant_id == tenant_id))).scalars().all()
    if not station_ids:
        return {}
    try:
        access = await request_access(request, db)
    except NoAccess as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    if access.tenant_id != tenant_id:
        # The forms were listed for one tenant and would be read as another: answer nothing rather than half.
        raise HTTPException(status_code=403, detail="登入的帳號與查詢的場域不一致")
    found: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for station_id in station_ids:
        try:
            mapping = await entry.CACHE.mapping(db, access.tenant_id, station_id)
        except NotFound:
            continue
        rows: dict[Any, dict] = {}
        for key in mapping.unique:
            if mapping.record_fields[key].type != "string":
                continue
            offset = 0
            while True:
                page = await entry.list_records(db, access, station_id, filters=[(key, "eq", lot_no)],
                                                order_by=[("created_at", "asc")], limit=entry.MAX_PAGE, offset=offset)
                for row in page:
                    rows.setdefault(row["id"], row)   # a record matched under two key fields is one record
                if len(page) < entry.MAX_PAGE:
                    break
                offset += entry.MAX_PAGE
        if rows:
            shown = _shown_names(mapping.record_fields)
            found[station_id] = [{
                "id": str(row["id"]),
                "lot_no_raw": lot_no,
                "data": {name: row["values"].get(key) for key, name in shown.items()},
                "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            } for row in sorted(rows.values(), key=lambda row: (row["created_at"], str(row["id"])))]
    return found


async def _lot_records(
    lot_no: str,
    tenant_id: uuid.UUID,
    request: Request,
    db: AsyncSession,
) -> dict[uuid.UUID, list[dict[str, Any]]]:
    """Every record of the lot, by form, as the answers describe a record: those still in the older record table and
    those of published forms. A form normally has its records in one of the two; where it has both, both are listed,
    the older ones first."""
    older = await _records_by_station_for_lot(lot_no, tenant_id, db)
    grouped = {station_id: [_record_dict(record) for record in records] for station_id, records in older.items()}
    for station_id, records in (await _published_records_for_lot(lot_no, tenant_id, request, db)).items():
        grouped.setdefault(station_id, []).extend(records)
    return grouped


async def _records_by_station_for_lot(
    lot_no: str,
    tenant_id: uuid.UUID,
    db: AsyncSession,
) -> dict[uuid.UUID, list[GenericRecord]]:
    """Fetch a complete lot dataflow in one query, tolerant of lot formatting."""
    conditions = [GenericRecord.lot_no_raw == lot_no]
    try:
        conditions.append(GenericRecord.lot_no_norm == normalize_lot_no(lot_no))
    except NormalizationError:
        pass

    records = (
        await db.execute(
            select(GenericRecord)
            .where(
                GenericRecord.tenant_id == tenant_id,
                or_(*conditions),
            )
            .order_by(GenericRecord.created_at)
        )
    ).scalars().all()
    grouped: dict[uuid.UUID, list[GenericRecord]] = {}
    for record in records:
        grouped.setdefault(record.station_id, []).append(record)
    return grouped


# ── routes ────────────────────────────────────────────────────────────────────

@router.get("/lot/{lot_no}")
async def search_lot(
    lot_no: str,
    request: Request,
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Search all stations for a given lot_no_raw value."""
    station_map = await _station_map(tenant.id, db)
    records_by_station = await _lot_records(lot_no.strip(), tenant.id, request, db)
    results: list[dict] = []
    for st in station_map.values():
        if records := records_by_station.get(st.id):
            results.append({
                "station_code": st.code,
                "station_name": st.name,
                "records": records,
            })

    return results


@router.get("/trace/{lot_no}")
async def trace_lot(
    lot_no: str,
    request: Request,
    flow_code: str = "default",
    tenant: Tenant = Depends(get_current_tenant),
    db: AsyncSession = Depends(get_db),
) -> dict[str, list[dict]]:
    """
    Return the lot's StationLink graph, with each station record emitted once.

    Records of published forms are nodes of the graph too. Edges follow StationLink only: links between published
    forms are kept elsewhere (form links) and are not followed here.
    """
    station_map = await _station_map(tenant.id, db)
    records_by_station = await _lot_records(lot_no.strip(), tenant.id, request, db)
    if not records_by_station:
        return {"nodes": [], "edges": []}

    links = (
        await db.execute(
            select(StationLink).where(StationLink.tenant_id == tenant.id)
        )
    ).scalars().all()
    link_map: dict[uuid.UUID, list[uuid.UUID]] = {}
    for lnk in links:
        configured_flows = (lnk.link_config or {}).get("flowCodes")
        if isinstance(configured_flows, list) and flow_code not in configured_flows:
            continue
        if not isinstance(configured_flows, list) and flow_code != "default":
            continue
        link_map.setdefault(lnk.from_station_id, []).append(lnk.to_station_id)

    nodes: dict[str, dict] = {}
    edges: set[tuple[str, str]] = set()

    def _walk(
        station_id: uuid.UUID,
        depth: int,
        path: frozenset[uuid.UUID],
    ) -> None:
        if depth > MAX_TRACE_DEPTH or station_id not in station_map or station_id in path:
            return
        st = station_map[station_id]
        records = records_by_station.get(station_id, [])
        next_path = path | {station_id}
        for rec in records:
            node_key = f"{station_id}:{rec['id']}"
            if node_key not in nodes:
                nodes[node_key] = {
                    "key": node_key,
                    "station_code": st.code,
                    "station_name": st.name,
                    "record": rec,
                    "depth": depth,
                }
            else:
                nodes[node_key]["depth"] = min(nodes[node_key]["depth"], depth)

            if depth >= MAX_TRACE_DEPTH:
                continue
            for next_id in link_map.get(station_id, []):
                if next_id in next_path or next_id not in station_map:
                    continue
                for next_rec in records_by_station.get(next_id, []):
                    edges.add((node_key, f"{next_id}:{next_rec['id']}"))
                _walk(next_id, depth + 1, next_path)

    record_station_ids = set(records_by_station)
    downstream_ids = {
        next_id
        for station_id in record_station_ids
        for next_id in link_map.get(station_id, [])
        if next_id in record_station_ids
    }
    root_ids = record_station_ids - downstream_ids
    if not root_ids:  # malformed cyclic dataflow: still return data without recursing forever
        root_ids = record_station_ids

    for station_id in station_map:
        if station_id in root_ids:
            _walk(station_id, 0, frozenset())

    return {
        "nodes": list(nodes.values()),
        "edges": [{"from": source, "to": target} for source, target in sorted(edges)],
    }
