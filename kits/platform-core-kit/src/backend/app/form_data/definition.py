"""What a form definition may contain and what a field value may be, decided before anything touches the database.

No third-party imports. Contract: docs/form-table-data-contract.md 3.2, 3.3 and 7.1 (D209).
"""
import math
import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation

FIELD_KEY = re.compile(r"[a-z][a-z0-9_]{0,47}")
TYPES = ("string", "integer", "decimal", "date", "datetime", "boolean")
MAX_FIELDS = 200


class Rejected(ValueError):
    """The request cannot be carried out as given; the message is meant for the person who made it."""


class NotFound(LookupError):
    """Nothing the caller may see matches. Deliberately the same for 'does not exist' and 'outside your scope'."""


class Conflict(ValueError):
    """A unique key is already taken. Says nothing about where, so it cannot be used to read another scope."""


@dataclass(frozen=True)
class FieldSpec:
    key: str
    type: str


@dataclass(frozen=True)
class Definition:
    record: tuple[FieldSpec, ...]
    items: tuple[FieldSpec, ...] | None
    unique: tuple[str, ...]


def _fields(raw, what):
    if not isinstance(raw, list) or not raw:
        raise Rejected(f"{what}至少要有一個欄位")
    if len(raw) > MAX_FIELDS:
        raise Rejected(f"{what}最多 {MAX_FIELDS} 個欄位")
    specs, seen = [], set()
    for index, field in enumerate(raw, start=1):
        key = field.get("fieldKey") if isinstance(field, dict) else None
        if not isinstance(key, str) or FIELD_KEY.fullmatch(key) is None:
            raise Rejected(f"{what}第 {index} 個欄位的欄位鍵不合規則：須為小寫英文字母開頭，只含小寫英文字母、數字與底線，最長 48 個字元")
        if key in seen:
            raise Rejected(f"{what}的欄位鍵重複：{key}")
        kind = field.get("type")
        if kind not in TYPES:
            raise Rejected(f"{what}欄位 {key} 的型別不支援：可用的型別是文字、整數、小數、日期、日期時間、布林")
        seen.add(key)
        specs.append(FieldSpec(key, kind))
    return tuple(specs)


def read_definition(record_fields, item_fields, unique_key_fields):
    """The definition of one form version, or Rejected naming the first thing wrong with it."""
    record = _fields(record_fields, "表單")
    items = _fields(item_fields, "明細") if item_fields else None
    unique = unique_key_fields or []
    if not isinstance(unique, list) or any(not isinstance(key, str) for key in unique):
        raise Rejected("唯一鍵須為欄位鍵的清單")
    if len(set(unique)) != len(unique):
        raise Rejected("唯一鍵的欄位重複")
    known = {spec.key for spec in record}
    for key in unique:
        if key not in known:
            raise Rejected(f"唯一鍵 {key} 不是這張表單的欄位")
    return Definition(record, items, tuple(unique))


def table_names(station_id):
    """System-made names: nothing a user typed gets into a table name."""
    record = "form_" + uuid.UUID(str(station_id)).hex[:12]
    return record, record + "_items"


def column_name(key):
    return "f_" + key


def coerce(spec, value):
    """The value as the column stores it. None and, for anything but text, an empty string mean 'no value'."""
    if value is None or (spec.type != "string" and isinstance(value, str) and value.strip() == ""):
        return None
    try:
        if spec.type == "string":
            if isinstance(value, str):
                return value
        elif spec.type == "integer":
            if isinstance(value, int) and not isinstance(value, bool):
                return value
            if isinstance(value, str) and re.fullmatch(r"[+-]?[0-9]+", value.strip()):
                return int(value.strip())
        elif spec.type == "decimal":
            if isinstance(value, (int, float, Decimal, str)) and not isinstance(value, bool):
                number = Decimal(value.strip() if isinstance(value, str) else str(value))
                if number.is_finite():
                    return number
        elif spec.type == "date":
            if isinstance(value, date) and not isinstance(value, datetime):
                return value
            if isinstance(value, str):
                return date.fromisoformat(value.strip())
        elif spec.type == "datetime":
            moment = value if isinstance(value, datetime) else (
                datetime.fromisoformat(value.strip()) if isinstance(value, str) else None)
            if moment is not None:
                # A time without a zone is read as UTC, so the same file gives the same instant on every server.
                return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
        elif spec.type == "boolean":
            if isinstance(value, bool):
                return value
            if isinstance(value, str) and value.strip().lower() in ("true", "false", "1", "0"):
                return value.strip().lower() in ("true", "1")
    except (ValueError, InvalidOperation, OverflowError):
        pass
    if isinstance(value, float) and not math.isfinite(value):
        raise Rejected(f"欄位 {spec.key} 的值不是有限的數字")
    raise Rejected(f"欄位 {spec.key} 的值不符合型別 {spec.type}")
