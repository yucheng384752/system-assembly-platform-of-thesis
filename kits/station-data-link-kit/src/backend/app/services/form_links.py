"""Rules of a link between two published forms and the records a link connects (contract 3.6, section 11; D209).

A rule is a list of pairs "this record field of the from form equals that record field of the to form"; all pairs must
hold. Only record fields the forms define may be used: item fields and anything outside the definition are refused, as
they cannot be filtered on through the common data entry. Records are read through that entry only, so both ends are
limited to the caller's data scopes.
"""
from app.form_data import entry
from app.form_data.definition import Rejected
from app.form_data.tables import CACHE

MAX_PAIRS = 10


def read_rules(raw, from_fields, to_fields):
    """The rules as stored, [{"from": key, "to": key}, ...], or Rejected. *_fields: fieldKey -> FieldSpec of the
    record fields of each form."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_PAIRS:
        raise Rejected(f"關聯規則須為 1 至 {MAX_PAIRS} 組欄位配對")
    rules = []
    for number, pair in enumerate(raw, start=1):
        if not isinstance(pair, dict) or set(pair) != {"from", "to"}:
            raise Rejected(f"第 {number} 組配對須為只含 from 與 to 的物件")
        source, target = from_fields.get(pair["from"]), to_fields.get(pair["to"])
        if source is None or target is None:
            # The same words for an item field, extras and a name that is nowhere: none of them can link.
            raise Rejected(f"第 {number} 組配對用到表單紀錄欄位以外的欄位；關聯只能使用表單定義的紀錄欄位")
        if source.type != target.type:
            raise Rejected(f"第 {number} 組配對的兩個欄位型別不同，無法比對相等")
        if {"from": source.key, "to": target.key} in rules:
            raise Rejected(f"第 {number} 組配對重複")
        rules.append({"from": source.key, "to": target.key})
    return rules


def would_create_cycle(edges, from_id, to_id):
    """Whether adding from -> to closes a loop in a flow whose existing links are `edges` [(from, to), ...]."""
    graph = {}
    for source, target in edges:
        graph.setdefault(source, []).append(target)
    stack, seen = [to_id], set()
    while stack:
        current = stack.pop()
        if current == from_id:
            return True
        if current not in seen:
            seen.add(current)
            stack.extend(graph.get(current, []))
    return False


async def record_fields(db, tenant_id, station_id, cache=CACHE):
    """The record fields of a published form of this tenant; NotFound for any other form."""
    return (await cache.mapping(db, tenant_id, station_id)).record_fields


async def linked_records(db, access, link, record_id, *, backward=False, limit=50, offset=0, cache=CACHE):
    """The records on the other end of `link` that belong with one record, every match, not just the first.

    forward: record_id is a record of the from form and the result are records of the to form; backward the reverse.
    The starting record must be one the caller may see (NotFound otherwise, the same as a missing one), and only
    records within the caller's scopes are returned and counted. An empty value on either side links to nothing.
    Returns (total, rows).
    """
    here, there, mine, theirs = (link.to_station_id, link.from_station_id, "to", "from") if backward else (
        link.from_station_id, link.to_station_id, "from", "to")
    record = await entry.get_record(db, access, here, record_id, cache=cache)
    filters = []
    for pair in link.rules:
        value = record["values"].get(pair[mine])
        if value is None:
            return 0, []
        filters.append((pair[theirs], "eq", value))
    total = await entry.count_records(db, access, there, filters=filters, cache=cache)
    rows = await entry.list_records(db, access, there, filters=filters, limit=limit, offset=offset, cache=cache)
    return total, rows
