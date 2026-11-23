"""What a form definition may contain and what a field value may be, decided before anything touches the database.

No third-party imports. Contract: docs/form-table-data-contract.md 3.2, 3.3 and 7.1 (D209).
"""
import math
import re
import uuid
from dataclasses import dataclass, field as attribute
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation

FIELD_KEY = re.compile(r"[a-z][a-z0-9_]{0,47}")
TYPES = ("string", "integer", "decimal", "date", "datetime", "boolean")
MAX_FIELDS = 200
MAX_OPTIONS = 200
NUMBERS = ("integer", "decimal")  # the types that may have limits (contract 13.2)
# What a type is called by the person writing a value, with what a value of it looks like (D214, thread section 9).
TYPE_SAID = {"string": "文字", "integer": "整數", "decimal": "數字（可有小數）", "date": "日期（例如 2026-11-22）",
             "datetime": "日期時間（例如 2026-11-22 08:00）", "boolean": "是或否（true、false、1、0）"}


class Rejected(ValueError):
    """The request cannot be carried out as given; the message is meant for the person who made it."""


class NotFound(LookupError):
    """Nothing the caller may see matches. Deliberately the same for 'does not exist' and 'outside your scope'."""


class Conflict(ValueError):
    """A unique key is already taken. Says nothing about where, so it cannot be used to read another scope."""


@dataclass(frozen=True)
class FieldSpec:
    """A field as the data entry needs it. The limits are those of one version of the definition (contract 13.2): a
    later version may change them, the column stays. The label only names the field in messages."""
    key: str
    type: str
    label: str | None = attribute(default=None, compare=False)
    minimum: Decimal | None = None
    maximum: Decimal | None = None
    options: tuple[str, ...] | None = None
    disabled: bool = False

    @property
    def name(self):
        """What a person calls the field."""
        return self.label or self.key


@dataclass(frozen=True)
class Definition:
    record: tuple[FieldSpec, ...]
    items: tuple[FieldSpec, ...] | None
    unique: tuple[str, ...]


def _limit(field, side, kind, name):
    """A limit as an exact decimal. Written in the definition as text ("0.1") or a whole JSON number; a JSON number with
    a fraction is refused, because it may already have lost digits before it got here (contract 13.2)."""
    raw = field.get(side)
    if raw is None:
        return None
    if kind not in NUMBERS:
        raise Rejected(f"「{name}」不是數字欄位，不能設定上下限")
    if isinstance(raw, bool) or not isinstance(raw, (int, str)):
        raise Rejected(f"「{name}」的{'下限' if side == 'min' else '上限'}須以文字寫成十進位數字，例如 \"0.1\"")
    try:
        number = Decimal(raw.strip() if isinstance(raw, str) else raw)
    except InvalidOperation:
        number = None
    if number is None or not number.is_finite():
        raise Rejected(f"「{name}」的{'下限' if side == 'min' else '上限'}不是數字：{raw}")
    if kind == "integer" and number != number.to_integral_value():
        raise Rejected(f"「{name}」是整數欄位，{'下限' if side == 'min' else '上限'}須為整數")
    return number


def _options(field, kind, name):
    raw = field.get("options")
    if raw is None:
        return None
    if kind != "string":
        raise Rejected(f"「{name}」不是文字欄位，不能設定選項")
    if not isinstance(raw, list) or not raw or any(not isinstance(one, str) or not one.strip() for one in raw):
        raise Rejected(f"「{name}」的選項須為至少一個、不是空白的文字")
    if len(raw) > MAX_OPTIONS:
        raise Rejected(f"「{name}」最多 {MAX_OPTIONS} 個選項")
    if len(set(raw)) != len(raw):
        raise Rejected(f"「{name}」的選項重複")
    return tuple(raw)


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
        label = field.get("label") or field.get("name")
        label = label if isinstance(label, str) and label.strip() else None
        name = label or key
        minimum, maximum = _limit(field, "min", kind, name), _limit(field, "max", kind, name)
        if minimum is not None and maximum is not None and minimum > maximum:
            raise Rejected(f"「{name}」的下限 {minimum} 大於上限 {maximum}")
        disabled = field.get("disabled", False)
        if not isinstance(disabled, bool):
            raise Rejected(f"「{name}」的停用設定須為是或否")
        seen.add(key)
        specs.append(FieldSpec(key, kind, label, minimum, maximum, _options(field, kind, name), disabled))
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
    known = {spec.key: spec for spec in record}
    for key in unique:
        if key not in known:
            raise Rejected(f"唯一鍵 {key} 不是這張表單的欄位")
        if known[key].disabled:
            raise Rejected(f"「{known[key].name}」是識別鍵，不能停用")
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
        raise Rejected(f"「{spec.name}」的值不是有限的數字")
    raise Rejected(f"「{spec.name}」的值「{value}」不是{TYPE_SAID[spec.type]}")


def check_value(spec, value):
    """Rejected when a stored value (what coerce returned) is outside the field's limits or options. No value always
    passes: whether a field may be empty is the required rule, which each way in checks (contract 13.3).

    Numbers are compared as decimals: coerce gives an int or a Decimal and the limits are Decimals, so 0.1 is 0.1."""
    if value is None:
        return
    below = spec.minimum is not None and value < spec.minimum
    above = spec.maximum is not None and value > spec.maximum
    if below or above:
        if spec.minimum is not None and spec.maximum is not None:
            raise Rejected(f"「{spec.name}」的值須介於 {spec.minimum} 到 {spec.maximum}，收到 {value}")
        if below:
            raise Rejected(f"「{spec.name}」的值不能小於 {spec.minimum}，收到 {value}")
        raise Rejected(f"「{spec.name}」的值不能大於 {spec.maximum}，收到 {value}")
    if spec.options is not None and value not in spec.options:
        raise Rejected(f"「{spec.name}」的值須為下列之一：{'、'.join(spec.options)}，收到 {value}")
