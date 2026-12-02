# Ported from the source system (Form-analysis-server-specify-kit, commit 362cc7c):
# backend/app/api/traceability.py. See ../../../../SOURCE.md for what was left out and why.
"""
生產追溯查詢 API

提供完整的生產鏈追溯功能：
- 根據 Product_ID 查詢 P3 → P2 → P1 完整生產歷程
"""

import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_tenant
from app.core.database import get_db
from app.models.core.tenant import Tenant
from app.models.p1_record import P1Record
from app.models.p2_item import P2Item
from app.models.p2_record import P2Record
from app.models.p3_item import P3Item
from app.models.p3_item_v2 import P3ItemV2
from app.models.p3_record import P3Record
from app.models.record import DataType, Record
from app.services.product_id_generator import parse_product_id, validate_product_id
from app.utils.normalization import normalize_lot_no

router = APIRouter(prefix="/api/traceability", tags=["traceability"])


_LOT_WINDER_RE = re.compile(r"^(\d{7})[-_](\d{2})[-_](\d{1,3})$")


def _normalize_text(value: str | None) -> str:
    return str(value or "").strip()


def _parse_lot_winder_input(value: str | None) -> tuple[str | None, int | None]:
    s = _normalize_text(value)
    if not s:
        return (None, None)
    m = _LOT_WINDER_RE.fullmatch(s)
    if not m:
        return (None, None)
    lot = f"{m.group(1)}_{m.group(2)}"
    try:
        winder = int(m.group(3))
    except ValueError:
        return (lot, None)
    return (lot, winder)


async def _legacy_fallback_enabled(db: AsyncSession) -> bool:
    """Legacy tables (records/p2_items/p3_items) are not tenant-scoped.

    To avoid cross-tenant data leakage, only allow legacy fallback when the
    database has a single tenant.
    """
    try:
        tenants_count = await db.scalar(select(func.count()).select_from(Tenant))
        return (tenants_count or 0) <= 1
    except Exception:
        return False


@router.get("/product/{product_id}", response_model=dict[str, Any])
async def trace_by_product_id(
    product_id: str,
    db: AsyncSession = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """
    根據 Product_ID 追溯完整生產鏈

    查詢順序: P3 → P2 → P1
    - P3: 使用 product_id 直接查詢 P3Item
    - P2: 使用 P3.lot_no 和 P3.source_winder 查詢 P2Item
    - P1: 使用 P2.lot_no 查詢 Record

    Args:
        product_id: Product ID (格式: YYYY-MM-DD_machine_mold_lot)
        db: 資料庫連線

    Returns:
        完整生產鏈資料，包含 P3、P2、P1 資訊
    """
    product_id = _normalize_text(product_id)
    if not product_id:
        raise HTTPException(status_code=400, detail="Product_ID 不可為空")

    # Canonical 格式在後續 component match 仍會使用；
    # 但不先擋掉非 canonical 輸入，避免 lot_no 類型輸入無法追溯 P3。
    is_valid, _error_msg = validate_product_id(product_id)

    legacy_enabled = await _legacy_fallback_enabled(db)

    # 步驟 1: 查詢 P3（V2 優先 → legacy → v2 record fallback）
    p3_data: dict[str, Any] | None = None
    lot_no: str | None = None
    source_winder: int | None = None

    p3_item_v2_stmt = (
        select(P3ItemV2)
        .options(selectinload(P3ItemV2.p3_record))
        .where(
            P3ItemV2.tenant_id == current_tenant.id,
            P3ItemV2.product_id == product_id,
        )
    )
    p3_item_v2_result = await db.execute(p3_item_v2_stmt)
    p3_item_v2 = p3_item_v2_result.scalar_one_or_none()

    if p3_item_v2:
        p3_data = _p3_item_v2_to_dict(p3_item_v2)
        lot_no = (
            p3_data.get("lot_no") if isinstance(p3_data, dict) else None
        ) or p3_item_v2.lot_no
        source_winder = (
            (p3_data.get("source_winder") if isinstance(p3_data, dict) else None)
            if p3_item_v2.source_winder is None
            else p3_item_v2.source_winder
        )
    else:
        p3_item = None
        if legacy_enabled:
            p3_legacy_stmt = (
                select(P3Item)
                .join(Record)
                .options(selectinload(P3Item.record))
                .where(
                    P3Item.product_id == product_id,
                )
            )
            p3_legacy_result = await db.execute(p3_legacy_stmt)
            p3_item = p3_legacy_result.scalar_one_or_none()

        if p3_item:
            p3_data = _p3_item_to_dict(p3_item)
            lot_no = p3_item.lot_no
            source_winder = getattr(p3_item, "source_winder", None)

            payload = _get_first_row_payload(p3_data)
            base_lot, parsed_winder = _extract_base_lot_and_winder_from_p3_payload(
                payload
            )
            if base_lot:
                lot_no = base_lot
                p3_data["lot_no"] = base_lot
            if source_winder is None and parsed_winder is not None:
                source_winder = parsed_winder
                p3_data["source_winder"] = parsed_winder
        else:
            p3_v2: P3Record | None = None

            # 1) Exact match by product_id
            p3_v2_stmt = (
                select(P3Record)
                .options(selectinload(P3Record.items_v2))
                .where(
                    P3Record.tenant_id == current_tenant.id,
                    P3Record.product_id == product_id,
                )
            )
            p3_v2_result = await db.execute(p3_v2_stmt)
            p3_v2 = p3_v2_result.scalar_one_or_none()

            # 2) Prefix match by base product_id (handles suffix like _1)
            if not p3_v2:
                parts = product_id.split("_")
                if len(parts) >= 4:
                    base_product_id = "_".join(parts[:4])
                    # product_id 本身含底線；不跳脫的話 _ 與 % 會被當成萬用字元，比對到不相干的紀錄。
                    like_prefix = (
                        base_product_id.replace("\\", "\\\\")
                        .replace("%", "\\%")
                        .replace("_", "\\_")
                    )
                    p3_v2_prefix_stmt = (
                        select(P3Record)
                        .options(selectinload(P3Record.items_v2))
                        .where(
                            P3Record.tenant_id == current_tenant.id,
                            P3Record.product_id.ilike(f"{like_prefix}%", escape="\\"),
                        )
                    )
                    p3_v2_prefix_result = await db.execute(p3_v2_prefix_stmt)
                    p3_v2 = p3_v2_prefix_result.scalar_one_or_none()

            # 3) Component match by parsed product_id
            if not p3_v2 and is_valid:
                try:
                    parsed = parse_product_id(product_id)
                    prod_yyyymmdd = int(parsed["production_date"].strftime("%Y%m%d"))
                    machine_no = (
                        str(parsed["machine_no"]).strip()
                        if parsed.get("machine_no")
                        else None
                    )
                    mold_no = (
                        str(parsed["mold_no"]).strip()
                        if parsed.get("mold_no")
                        else None
                    )
                    if machine_no and mold_no:
                        p3_v2_comp_stmt = (
                            select(P3Record)
                            .options(selectinload(P3Record.items_v2))
                            .where(
                                P3Record.tenant_id == current_tenant.id,
                                P3Record.production_date_yyyymmdd == prod_yyyymmdd,
                                P3Record.machine_no == machine_no,
                                P3Record.mold_no == mold_no,
                            )
                        )
                        p3_v2_comp_result = await db.execute(p3_v2_comp_stmt)
                        p3_v2 = p3_v2_comp_result.scalar_one_or_none()
                except Exception:
                    p3_v2 = None

            # 4) lot+winder fallback:
            # allow input like "2507173_02_19" (or hyphen variant)
            if not p3_v2:
                lot_candidate, winder_candidate = _parse_lot_winder_input(product_id)
                if lot_candidate:
                    p3_item_by_lot_stmt = (
                        select(P3ItemV2)
                        .options(selectinload(P3ItemV2.p3_record))
                        .where(
                            P3ItemV2.tenant_id == current_tenant.id,
                            P3ItemV2.lot_no == lot_candidate,
                        )
                        .order_by(P3ItemV2.row_no)
                    )
                    if winder_candidate is not None:
                        p3_item_by_lot_stmt = p3_item_by_lot_stmt.where(
                            P3ItemV2.source_winder == winder_candidate
                        )
                    p3_item_by_lot_result = await db.execute(p3_item_by_lot_stmt)
                    p3_item_by_lot = p3_item_by_lot_result.scalars().first()
                    if p3_item_by_lot is not None:
                        p3_data = _p3_item_v2_to_dict(p3_item_by_lot)
                        lot_no = (
                            p3_data.get("lot_no") if isinstance(p3_data, dict) else None
                        ) or p3_item_by_lot.lot_no
                        source_winder = (
                            p3_item_by_lot.source_winder
                            if p3_item_by_lot.source_winder is not None
                            else winder_candidate
                        )
                        p3_data["source_winder"] = source_winder
                    else:
                        try:
                            lot_no_norm_candidate = normalize_lot_no(lot_candidate)
                        except Exception:
                            lot_no_norm_candidate = None

                        if lot_no_norm_candidate is not None:
                            p3_v2_by_lot_stmt = (
                                select(P3Record)
                                .options(selectinload(P3Record.items_v2))
                                .where(
                                    P3Record.tenant_id == current_tenant.id,
                                    P3Record.lot_no_norm == lot_no_norm_candidate,
                                )
                            )
                            p3_v2_by_lot_result = await db.execute(p3_v2_by_lot_stmt)
                            p3_v2 = p3_v2_by_lot_result.scalars().first()
                            if p3_v2 is not None and winder_candidate is not None:
                                source_winder = winder_candidate

            if not p3_data and not p3_v2:
                raise HTTPException(
                    status_code=404, detail=f"查無 Product_ID: {product_id}"
                )

            if p3_data is None:
                p3_data = _p3_record_to_dict(p3_v2)
                lot_no = p3_v2.lot_no_raw
                if source_winder is None:
                    source_winder = _extract_source_winder_from_v2_extras(p3_v2.extras)

                payload = _get_first_row_payload(p3_data)
                base_lot, parsed_winder = _extract_base_lot_and_winder_from_p3_payload(
                    payload
                )
                if base_lot:
                    lot_no = base_lot
                    p3_data["lot_no"] = base_lot
                if source_winder is None and parsed_winder is not None:
                    source_winder = parsed_winder
                p3_data["source_winder"] = source_winder

    # 步驟 2: 查詢 P2（V2 優先 → legacy → legacy record row match）
    p2_data: dict[str, Any] | None = None
    lot_no_norm: str | None = None
    if lot_no:
        try:
            lot_no_norm = normalize_lot_no(lot_no)
        except Exception:
            lot_no_norm = None

    if lot_no_norm is not None:
        p2_v2_stmt = (
            select(P2Record)
            .options(selectinload(P2Record.items_v2))
            .where(
                P2Record.tenant_id == current_tenant.id,
                P2Record.lot_no_norm == lot_no_norm,
            )
        )
        if source_winder is not None:
            p2_v2_stmt = p2_v2_stmt.where(P2Record.winder_number == source_winder)
        else:
            p2_v2_stmt = p2_v2_stmt.order_by(P2Record.winder_number)

        p2_v2_result = await db.execute(p2_v2_stmt)
        p2_v2 = p2_v2_result.scalar_one_or_none()
        if p2_v2:
            p2_data = _p2_record_to_dict(p2_v2)

    if not p2_data and lot_no and legacy_enabled:
        p2_item_stmt = (
            select(P2Item)
            .join(Record)
            .options(selectinload(P2Item.record))
            .where(
                Record.data_type == DataType.P2,
                Record.lot_no == lot_no,
            )
        )
        if source_winder is not None:
            p2_item_stmt = p2_item_stmt.where(P2Item.winder_number == source_winder)

        p2_item_result = await db.execute(p2_item_stmt)
        p2_item = p2_item_result.scalar_one_or_none()
        if p2_item:
            p2_data = _p2_item_to_dict(p2_item)

    if not p2_data and lot_no and legacy_enabled:
        p2_records_stmt = select(Record).where(
            Record.data_type == DataType.P2,
            Record.lot_no == lot_no,
        )
        p2_record_result = await db.execute(p2_records_stmt)
        p2_records = p2_record_result.scalars().all()
        if p2_records:
            for rec in p2_records:
                if (
                    rec.additional_data
                    and "rows" in rec.additional_data
                    and source_winder is not None
                ):
                    for row in rec.additional_data["rows"]:
                        w_val = _extract_winder_from_json(row)
                        if w_val is not None and w_val == source_winder:
                            p2_data = _record_row_to_dict(rec, row, w_val)
                            break
                if p2_data:
                    break

            if not p2_data:
                p2_data = _record_to_dict(p2_records[0])
                p2_data["warning"] = "Exact winder match not found"

    # 步驟 3: 查詢 P1（V2 優先 → legacy）
    p1_data: dict[str, Any] | None = None

    if lot_no_norm is not None:
        p1_v2_stmt = select(P1Record).where(
            P1Record.tenant_id == current_tenant.id,
            P1Record.lot_no_norm == lot_no_norm,
        )
        p1_v2_result = await db.execute(p1_v2_stmt)
        p1_v2 = p1_v2_result.scalar_one_or_none()
        if p1_v2:
            p1_data = _p1_record_to_dict(p1_v2)

    if not p1_data and lot_no and legacy_enabled:
        p1_legacy_stmt = select(Record).where(
            Record.data_type == DataType.P1,
            Record.lot_no == lot_no,
        )
        p1_result = await db.execute(p1_legacy_stmt)
        p1_record = p1_result.scalar_one_or_none()
        if p1_record:
            p1_data = _record_to_dict(p1_record)

    return {
        "product_id": product_id,
        "p3": p3_data,
        "p2": p2_data,
        "p1": p1_data,
        "trace_complete": all([p3_data, p2_data, p1_data]),
        "missing_links": _get_missing_links_dict(p3_data, p2_data, p1_data),
    }


@router.get("/winder/{lot_no}/{winder_number}", response_model=dict[str, Any])
async def trace_by_winder(
    lot_no: str,
    winder_number: int,
    db: AsyncSession = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """根據 Lot_No 和 Winder 編號查詢追溯鏈"""
    # 查詢 P2（優先 V2）
    p2_data = None
    try:
        lot_no_norm = normalize_lot_no(lot_no)
    except Exception:
        lot_no_norm = None

    legacy_enabled = await _legacy_fallback_enabled(db)

    if lot_no_norm is not None:
        p2_v2_stmt = (
            select(P2Record)
            .options(selectinload(P2Record.items_v2))
            .where(
                P2Record.tenant_id == current_tenant.id,
                P2Record.lot_no_norm == lot_no_norm,
                P2Record.winder_number == winder_number,
            )
        )
        p2_v2_result = await db.execute(p2_v2_stmt)
        p2_v2 = p2_v2_result.scalar_one_or_none()
        if p2_v2:
            p2_data = _p2_record_to_dict(p2_v2)

    if not p2_data and legacy_enabled:
        # Legacy
        p2_item_query = (
            select(P2Item)
            .join(Record)
            .where(
                Record.lot_no == lot_no,
                Record.data_type == DataType.P2,
                P2Item.winder_number == winder_number,
            )
            .options(selectinload(P2Item.record))
        )

        p2_item_result = await db.execute(p2_item_query)
        p2_item = p2_item_result.scalar_one_or_none()

        if p2_item:
            p2_data = _p2_item_to_dict(p2_item)
        else:
            # Fallback
            p2_query = select(Record).where(
                Record.data_type == DataType.P2, Record.lot_no == lot_no
            )
            p2_result = await db.execute(p2_query)
            p2_records = p2_result.scalars().all()
            for rec in p2_records:
                if rec.additional_data and "rows" in rec.additional_data:
                    for row in rec.additional_data["rows"]:
                        w_val = _extract_winder_from_json(row)
                        if w_val is not None and w_val == winder_number:
                            p2_data = _record_row_to_dict(rec, row, w_val)
                            break
                if p2_data:
                    break

    # 查詢 P1（優先 V2）

    if not p2_data:
        raise HTTPException(status_code=404, detail="P2 record not found")

    p1_data = None
    if lot_no_norm is not None:
        p1_v2_stmt = select(P1Record).where(
            P1Record.tenant_id == current_tenant.id,
            P1Record.lot_no_norm == lot_no_norm,
        )
        p1_v2_result = await db.execute(p1_v2_stmt)
        p1_v2 = p1_v2_result.scalar_one_or_none()
        if p1_v2:
            p1_data = _p1_record_to_dict(p1_v2)

    if not p1_data and legacy_enabled:
        p1_query = select(Record).where(
            Record.data_type == DataType.P1, Record.lot_no == lot_no
        )
        p1_result = await db.execute(p1_query)
        p1_record = p1_result.scalar_one_or_none()
        p1_data = _record_to_dict(p1_record) if p1_record else None

    # 查詢 P3（優先 V2）
    p3_data_list: list[dict[str, Any]] = []

    p3_items_v2_stmt = select(P3ItemV2).where(
        P3ItemV2.tenant_id == current_tenant.id,
        P3ItemV2.lot_no == lot_no,
        P3ItemV2.source_winder == winder_number,
    )
    p3_items_v2_result = await db.execute(p3_items_v2_stmt)
    p3_items_v2 = p3_items_v2_result.scalars().all()
    if p3_items_v2:
        p3_data_list = [_p3_item_v2_to_dict(item) for item in p3_items_v2]
    elif legacy_enabled:
        # Legacy
        p3_items_query = (
            select(P3Item)
            .join(Record)
            .where(
                Record.lot_no == lot_no,
                Record.data_type == DataType.P3,
                P3Item.source_winder == winder_number,
            )
            .options(selectinload(P3Item.record))
        )

        p3_items_result = await db.execute(p3_items_query)
        p3_items = p3_items_result.scalars().all()

        if p3_items:
            p3_data_list = [_p3_item_to_dict(item) for item in p3_items]
        else:
            # Fallback P3
            p3_query = select(Record).where(
                Record.data_type == DataType.P3, Record.lot_no == lot_no
            )
            p3_result = await db.execute(p3_query)
            p3_records = p3_result.scalars().all()

            # 在記憶體中過濾 source_winder
            for r in p3_records:
                extracted_winder = _extract_winder_from_p3(r)
                if extracted_winder == winder_number:
                    p3_data_list.append(_record_to_dict(r))

    return {
        "lot_no": lot_no,
        "winder_number": winder_number,
        "p2": p2_data,
        "p1": p1_data,
        "p3_records": p3_data_list,
        "summary": {"total_p3_from_this_winder": len(p3_data_list)},
    }


def _p3_item_to_dict(item: P3Item) -> dict[str, Any]:
    """將 P3Item 轉換為字典"""
    # 準備 row_data 並注入 product_id 以便前端過濾
    row_data = item.row_data.copy() if item.row_data else {}
    if item.product_id:
        row_data["product_id"] = item.product_id

    base_lot, parsed_winder = _extract_base_lot_and_winder_from_p3_payload(row_data)

    return {
        "id": item.id,
        "record_id": item.record_id,
        "data_type": DataType.P3.value,
        "display_name": f"P3追蹤 ({item.lot_no})",
        # lot_no here should represent base lot for linkage (e.g. 2507173_02)
        "lot_no": base_lot or item.lot_no,
        "product_id": item.product_id,
        "machine_no": item.machine_no,
        "mold_no": item.mold_no,
        "production_lot": item.production_lot,
        "source_winder": getattr(item, "source_winder", None)
        if getattr(item, "source_winder", None) is not None
        else parsed_winder,
        "production_date": item.production_date.isoformat()
        if item.production_date
        else None,
        "specification": item.specification,
        "bottom_tape_lot": item.bottom_tape_lot,
        "product_name": item.record.product_name if item.record else None,
        "quantity": item.record.quantity if item.record else None,
        "notes": item.record.notes if item.record else None,
        "additional_data": {"rows": [row_data]} if row_data else {},
        "created_at": getattr(item, "created_at", None).isoformat() if getattr(item, "created_at", None) else None,
    }


def _p3_item_v2_to_dict(item: P3ItemV2) -> dict[str, Any]:
    """將 P3ItemV2 轉換為字典（前端 traceability / QueryPage 相容格式）"""
    row_data = item.row_data.copy() if item.row_data else {}
    if item.product_id:
        row_data["product_id"] = item.product_id

    base_lot, parsed_winder = _extract_base_lot_and_winder_from_p3_payload(row_data)

    return {
        "id": str(item.id),
        "record_id": str(item.p3_record_id),
        "data_type": DataType.P3.value,
        "display_name": f"P3追蹤 ({item.lot_no})",
        "lot_no": base_lot or item.lot_no,
        "product_id": item.product_id,
        "machine_no": item.machine_no,
        "mold_no": item.mold_no,
        "production_lot": item.production_lot,
        "source_winder": item.source_winder
        if item.source_winder is not None
        else parsed_winder,
        "production_date": item.production_date.isoformat()
        if item.production_date
        else None,
        "specification": item.specification,
        "bottom_tape_lot": item.bottom_tape_lot,
        "additional_data": {"rows": [row_data]} if row_data else {},
        "created_at": item.created_at.isoformat() if item.created_at else None,
    }


def _p2_item_to_dict(item: P2Item) -> dict[str, Any]:
    """將 P2Item 轉換為字典"""
    record = item.record
    return {
        "id": item.id,
        "record_id": item.record_id,
        "data_type": DataType.P2.value,
        "lot_no": record.lot_no if record else None,
        "winder_number": item.winder_number,
        "material_code": getattr(record, "material_code", None) if record else None,
        "sheet_width": item.sheet_width,
        "thickness1": item.thickness1,
        "thickness2": item.thickness2,
        "thickness3": item.thickness3,
        "thickness4": item.thickness4,
        "thickness5": item.thickness5,
        "thickness6": item.thickness6,
        "thickness7": item.thickness7,
        "appearance": item.appearance,
        "rough_edge": item.rough_edge,
        "slitting_result": item.slitting_result,
        "additional_data": {"rows": [item.row_data]} if item.row_data else {},
        "created_at": getattr(record, "created_at", None).isoformat()
        if record and getattr(record, "created_at", None)
        else None,
    }


def _record_to_dict(record: Record) -> dict[str, Any]:
    """
    將 Record 物件轉換為字典 (僅包含 Record 模型上實際存在的欄位)
    """
    if not record:
        return None

    return {
        "id": record.id,
        "data_type": record.data_type.value if record.data_type else None,
        "lot_no": record.lot_no,
        "material_code": getattr(record, "material_code", None),
        "production_date": record.production_date.isoformat()
        if record.production_date
        else None,
        "product_name": record.product_name,
        "quantity": record.quantity,
        "notes": record.notes,
        "additional_data": record.additional_data,
        "created_at": getattr(record, "created_at", None).isoformat() if getattr(record, "created_at", None) else None,
    }


def _extract_winder_from_json(row: dict[str, Any]) -> int | None:
    """從 JSON row 中提取 winder number"""
    for key, value in row.items():
        normalized_key = str(key).lower().replace(" ", "").replace("_", "")
        if normalized_key in [
            "windernumber",
            "winder",
            "收卷機",
            "收卷機編號",
            "捲收機號碼",
        ]:
            try:
                return int(float(value))
            except (ValueError, TypeError):
                pass
    return None


def _record_row_to_dict(
    record: Record, row: dict[str, Any], winder: int | None
) -> dict[str, Any]:
    """將 Record 的一行 JSON 轉換為類似 Item 的字典"""
    base = _record_to_dict(record)
    base["additional_data"] = {"rows": [row]}
    if winder is not None:
        base["winder_number"] = winder
    return base


def _get_missing_links_dict(
    p3_data: dict | None, p2_data: dict | None, p1_data: dict | None
) -> list[str]:
    """檢查追溯鏈中缺失的環節"""
    missing = []
    if not p3_data:
        missing.append("P3")
    if not p2_data:
        missing.append("P2")
    if not p1_data:
        missing.append("P1")
    return missing


def _extract_winder_from_p3(record: Record) -> int | None:
    """
    從 P3 記錄中解析正確的來源收卷機編號
    邏輯: 找到 P3的 "lot no" 欄位 (在 additional_data 中) -> 7+2+2碼 -> 最後兩碼為卷收機號碼
    """
    if not record or record.data_type != DataType.P3:
        return None

    # 嘗試從 additional_data 中找到對應的原始 lot no
    if (
        record.additional_data
        and isinstance(record.additional_data, dict)
        and "rows" in record.additional_data
    ):
        for row in record.additional_data["rows"]:
            # 嘗試找 lot no 欄位
            raw_lot_no = row.get("lot no") or row.get("Lot No") or row.get("P3_No.")
            if raw_lot_no and isinstance(raw_lot_no, str) and len(raw_lot_no) >= 2:
                try:
                    # 假設格式為 XXXXXXX_XX_WW (批號_機台_收卷)
                    # 或者 XXXXXXX_XX (批號_收卷)
                    parts = raw_lot_no.split("_")
                    if len(parts) >= 3:
                        # 取最後一部分作為 winder
                        winder_str = parts[-1]
                        # 如果最後一部分是 copy 之類的，忽略
                        if "copy" in winder_str:
                            winder_str = parts[-2]

                        if winder_str.isdigit():
                            return int(winder_str)
                except ValueError:
                    pass

    return None


def _extras_to_additional_data(extras: Any) -> dict[str, Any]:
    """Normalize V2 extras payload to additional_data shape expected by frontend."""
    if not extras:
        return {}
    if (
        isinstance(extras, dict)
        and "rows" in extras
        and isinstance(extras.get("rows"), list)
    ):
        return extras
    if isinstance(extras, dict):
        return {"rows": [extras]}
    return {"rows": [extras]}


def _p3_record_to_dict(rec: P3Record) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    try:
        items = list(getattr(rec, "items_v2", None) or [])
        for it in items:
            row: dict[str, Any] = {}
            if getattr(it, "row_data", None):
                if isinstance(it.row_data, dict):
                    row.update(it.row_data)
                else:
                    row["value"] = it.row_data

            # Ensure common fields are present for frontend filtering/linkage.
            if getattr(it, "product_id", None):
                row.setdefault("product_id", it.product_id)
            if getattr(it, "source_winder", None) is not None:
                row.setdefault("source_winder", it.source_winder)
            if getattr(it, "specification", None):
                row.setdefault("specification", it.specification)
            if getattr(it, "row_no", None) is not None:
                row.setdefault("row_no", it.row_no)

            if row:
                rows.append(row)
    except Exception:
        rows = []

    additional_data = {"rows": rows} if rows else _extras_to_additional_data(rec.extras)
    return {
        "id": str(rec.id),
        "data_type": DataType.P3.value,
        "display_name": f"P3追蹤 ({rec.lot_no_raw})",
        "lot_no": rec.lot_no_raw,
        "product_id": rec.product_id,
        "machine_no": rec.machine_no,
        "mold_no": rec.mold_no,
        "production_date": str(rec.production_date_yyyymmdd)
        if rec.production_date_yyyymmdd
        else None,
        "additional_data": additional_data,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }


def _p2_record_to_dict(rec: P2Record) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    try:
        items = list(getattr(rec, "items_v2", None) or [])
        for it in items:
            # Always build a row object. Some datasets store structured fields on
            # columns (sheet_width/thickness...) while row_data can be empty/None.
            row: dict[str, Any] = {}

            if isinstance(getattr(it, "row_data", None), dict):
                row.update(it.row_data)
            elif getattr(it, "row_data", None) is not None:
                row["value"] = it.row_data

            row.setdefault("winder_number", getattr(it, "winder_number", None))
            for field in [
                "sheet_width",
                "thickness1",
                "thickness2",
                "thickness3",
                "thickness4",
                "thickness5",
                "thickness6",
                "thickness7",
                "appearance",
                "rough_edge",
                "slitting_result",
            ]:
                val = getattr(it, field, None)
                if val is not None:
                    row.setdefault(field, val)

            if row:
                rows.append(row)
    except Exception:
        rows = []

    additional_data = {"rows": rows} if rows else _extras_to_additional_data(rec.extras)

    # If we fell back to extras and it doesn't include winder_number, add it.
    try:
        if isinstance(additional_data, dict) and isinstance(
            additional_data.get("rows"), list
        ):
            for r in additional_data["rows"]:
                if isinstance(r, dict):
                    r.setdefault("winder_number", rec.winder_number)
    except Exception:
        pass

    return {
        "id": str(rec.id),
        "data_type": DataType.P2.value,
        "display_name": f"P2 ({rec.lot_no_raw})",
        "lot_no": rec.lot_no_raw,
        "winder_number": rec.winder_number,
        "additional_data": additional_data,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }


def _p1_record_to_dict(rec: P1Record) -> dict[str, Any]:
    return {
        "id": str(rec.id),
        "data_type": DataType.P1.value,
        "display_name": f"P1 ({rec.lot_no_raw})",
        "lot_no": rec.lot_no_raw,
        "additional_data": rec.extras,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }


def _extract_source_winder_from_v2_extras(extras: Any) -> int | None:
    """Try to extract source winder number from V2 extras/rows (best-effort)."""
    try:
        rows = None
        if isinstance(extras, dict) and isinstance(extras.get("rows"), list):
            rows = extras.get("rows")
        if rows and len(rows) > 0 and isinstance(rows[0], dict):
            payload = rows[0]
        elif isinstance(extras, dict):
            payload = extras
        else:
            return None

        p3_no = (
            payload.get("P3_No.")
            or payload.get("P3 No.")
            or payload.get("p3_no")
            or payload.get("P3NO")
        )
        if not p3_no:
            # 有些資料會把 lot no 放在 "lot no" / "Lot No"，也可當作候選
            p3_no = payload.get("lot no") or payload.get("Lot No")
        if not p3_no:
            return None

        parts = str(p3_no).strip().split("_")
        if len(parts) >= 3:
            winder_part = parts[-2]
            if winder_part.isdigit():
                return int(winder_part)
    except Exception:
        return None

    return None


def _get_first_row_payload(p3_data: Any) -> dict[str, Any]:
    """Get first row dict from traceability p3 payload if present."""
    try:
        if not isinstance(p3_data, dict):
            return {}
        additional = p3_data.get("additional_data") or {}
        if (
            isinstance(additional, dict)
            and isinstance(additional.get("rows"), list)
            and additional["rows"]
        ):
            first = additional["rows"][0]
            return first if isinstance(first, dict) else {}
    except Exception:
        return {}
    return {}


def _extract_base_lot_and_winder_from_p3_payload(
    payload: Any,
) -> tuple[str | None, int | None]:
    """Best-effort parse base lot + winder from P3 row payload.

    Examples:
    - "lot no": "2507173_02_17" -> base="2507173_02", winder=17
    - "P3_No.": "2503273_03_14_301" -> base="2503273_03", winder=14
    """
    if not isinstance(payload, dict):
        return None, None

    raw = (
        payload.get("P3_No.")
        or payload.get("P3 No.")
        or payload.get("p3_no")
        or payload.get("P3NO")
        or payload.get("lot no")
        or payload.get("Lot No")
        or payload.get("lot_no")
    )
    if raw is None:
        return None, None

    s = str(raw).strip()
    if not s:
        return None, None

    parts = [p for p in s.split("_") if p]
    if not parts:
        return None, None

    # Handle trailing "copy" tokens
    if parts and "copy" in parts[-1].lower():
        parts = parts[:-1]
    if len(parts) < 2:
        return None, None

    # Pattern A: baseLot_winder (e.g. 2507173_02_17)
    last = parts[-1]
    if last.isdigit() and 1 <= len(last) <= 2:
        return "_".join(parts[:-1]), int(last)

    # Pattern B: baseLot_winder_batch (e.g. 2503273_03_14_301)
    second_last = parts[-2]
    if second_last.isdigit() and 1 <= len(second_last) <= 2:
        return "_".join(parts[:-2]), int(second_last)

    return None, None
