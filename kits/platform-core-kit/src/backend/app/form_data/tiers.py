"""Which tier a change to a published form belongs to, and what the second tier's impact check counts (contract 13.4,
13.5; D214).

No database here: classify compares two definitions, and conditions gives, for each second-tier change, the condition
an older record must meet to no longer fit; the publish service counts them. Tiers:

1  takes effect when published, nothing else to check;
2  takes effect when published, after the impact check has been seen and confirmed;
ENGINEER  refused: changes the table itself (D209 contract 3.3), needs an engineer.
"""
import hashlib
import json
from dataclasses import dataclass

from .definition import read_definition

ENGINEER = "engineer"


@dataclass(frozen=True)
class Change:
    """One change of the draft against the current version. key is None for a change of the form as a whole.
    before and after are plain JSON values (limits as text), so a change can be shown, logged and fingerprinted."""
    key: str | None
    kind: str
    tier: object
    before: object = None
    after: object = None


def _text(number):
    return None if number is None else str(number)


def _limit_changes(key, side, old, new):
    if old == new:
        return []
    # A lower limit tightens when it rises or appears; an upper limit when it falls or appears.
    tighter = old is None or (new is not None and (new > old if side == "min" else new < old))
    return [Change(key, f"{side}_{'tighten' if tighter else 'loosen'}", 2 if tighter else 1, _text(old), _text(new))]


def _option_changes(key, old, new):
    if old == new:
        return []
    if old is None:
        return [Change(key, "options_restrict", 2, None, list(new))]
    if new is None:
        return [Change(key, "options_drop", 1, list(old), None)]
    changes = []
    removed = [one for one in old if one not in new]
    added = [one for one in new if one not in old]
    if added:
        changes.append(Change(key, "options_add", 1, None, added))
    if removed:
        changes.append(Change(key, "options_remove", 2, removed, None))
    return changes


def classify(published, draft):
    """The changes from published to draft, each with its tier. Both are station_schemas rows (or anything with
    record_fields, item_fields and unique_key_fields). The draft must be a valid definition (Rejected otherwise)."""
    old_def = read_definition(published.record_fields, published.item_fields, published.unique_key_fields)
    new_def = read_definition(draft.record_fields, draft.item_fields, draft.unique_key_fields)
    changes = []
    if (old_def.items is None) != (new_def.items is None):
        changes.append(Change(None, "items", ENGINEER))
    if list(old_def.unique) != list(new_def.unique):
        changes.append(Change(None, "unique", ENGINEER, list(old_def.unique), list(new_def.unique)))
    old_raw = {field["fieldKey"]: field for field in published.record_fields}
    new_raw = {field["fieldKey"]: field for field in draft.record_fields}
    old_specs = {spec.key: spec for spec in old_def.record}
    new_specs = {spec.key: spec for spec in new_def.record}
    for key in old_specs:
        if key not in new_specs:
            changes.append(Change(key, "remove", ENGINEER))
    kept = [key for key in new_specs if key in old_specs]
    if kept != [key for key in old_specs if key in new_specs]:
        changes.append(Change(None, "order", 1))
    for key, new in new_specs.items():
        new_field = new_raw[key]
        required = bool(new_field.get("required"))
        old = old_specs.get(key)
        if old is None:
            changes.append(Change(key, "add_required" if required else "add", 2 if required else 1))
            continue
        old_field = old_raw[key]
        if old.type != new.type:
            changes.append(Change(key, "type", ENGINEER, old.type, new.type))
            continue
        if (old_field.get("label") or old_field.get("name")) != (new_field.get("label") or new_field.get("name")):
            changes.append(Change(key, "label", 1, old.name, new.name))
        if old_field.get("sourceName") != new_field.get("sourceName"):
            changes.append(Change(key, "source_name", 1, old_field.get("sourceName"), new_field.get("sourceName")))
        if bool(old_field.get("required")) != required:
            changes.append(Change(key, "require" if required else "optional", 2 if required else 1))
        changes += _limit_changes(key, "min", old.minimum, new.minimum)
        changes += _limit_changes(key, "max", old.maximum, new.maximum)
        changes += _option_changes(key, old.options, new.options)
        if old.disabled != new.disabled:
            changes.append(Change(key, "disable" if new.disabled else "enable", 2 if new.disabled else 1))
    return changes


_SAID = {
    "items": "增加或移除明細", "unique": "更改識別鍵", "remove": "刪除欄位", "type": "改型別", "order": "調整欄位順序",
    "add": "新增選填欄位", "add_required": "新增必填欄位", "label": "改顯示名稱", "source_name": "改匯入欄名",
    "require": "改為必填", "optional": "改為選填", "min_tighten": "提高下限", "min_loosen": "降低或取消下限",
    "max_tighten": "降低上限", "max_loosen": "提高或取消上限", "options_add": "新增選項", "options_remove": "移除選項",
    "options_restrict": "限定為選項清單", "options_drop": "取消選項清單", "disable": "停用欄位", "enable": "恢復停用的欄位",
}


# A type as the person changing the form calls it (the words of the field editor), never the code (D214).
_TYPE_WORDS = {"string": "文字", "integer": "整數", "decimal": "小數", "date": "日期", "datetime": "日期時間", "boolean": "是或否"}


def describe(change, names):
    """The change in the words of the person changing the form. names: field key -> display name (draft first)."""
    said = _SAID[change.kind]
    if change.key is None:
        return said
    def shown(value):
        if change.kind == "type":
            return _TYPE_WORDS.get(value, value)
        return "（無）" if value is None else "、".join(value) if isinstance(value, list) else str(value)
    if change.kind.startswith(("min_", "max_")) or change.kind in ("label", "source_name", "type"):
        detail = f"：{shown(change.before)} → {shown(change.after)}"
    elif change.before is not None or change.after is not None:
        detail = f"：{shown(change.after if change.after is not None else change.before)}"
    else:
        detail = ""
    return f"「{names.get(change.key, change.key)}」{said}{detail}"


def tier_of(changes):
    """The tier of the publish as a whole: the highest of its changes (an engineer's change refuses all of it)."""
    tiers = {change.tier for change in changes}
    return ENGINEER if ENGINEER in tiers else 2 if 2 in tiers else 1


def fingerprint(changes, blocked):
    """What the person confirms: the changes, their tiers and the references that block. Never the counts, which
    change with every record written (contract 13.5), so a busy form could otherwise never be published."""
    def plain(change):
        return [change.key, change.kind, change.tier, change.before, change.after]
    body = {"changes": sorted((plain(change) for change in changes), key=json.dumps),
            "blocked": sorted(blocked, key=lambda reference: json.dumps(reference, sort_keys=True))}
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def conditions(changes, draft_specs, column):
    """{index of change: condition an older record meets when it does not fit the draft}, for the second-tier changes
    that can be counted. column(key) is the table column of a field; draft_specs are the draft's FieldSpecs by key."""
    found = {}
    for index, change in enumerate(changes):
        if change.tier != 2:
            continue
        spec = draft_specs[change.key]
        col = column(change.key) if change.kind != "add_required" else None
        if change.kind == "require":
            found[index] = col.is_(None)
        elif change.kind == "min_tighten":
            found[index] = col < spec.minimum
        elif change.kind == "max_tighten":
            found[index] = col > spec.maximum
        elif change.kind in ("options_remove", "options_restrict"):
            found[index] = col.is_not(None) & col.not_in(list(spec.options))
        elif change.kind == "disable":
            found[index] = col.is_not(None)
        # add_required: the column does not exist yet, so every older record is without a value; the publish counts
        # all records for it instead of a condition.
    return found
