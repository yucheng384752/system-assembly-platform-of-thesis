"""How the rows of an import job become the records of a published form (contract section 11, point 1; D209).

A form without items: one row, one record. A form with items: rows with the same unique key are one record, each row
one item, in file order; the record's fields come from the first row of the group, and a group whose rows disagree on
a record field is refused as a whole with its row numbers. Nothing is guessed: a row that cannot be read is an error,
and any error refuses the whole job (all or nothing, D209 decision 7).

No database here. Columns the form does not define are kept as extras (of the item when the form has items).
"""
from app.form_data.definition import FieldSpec, Rejected, coerce


class ImportRefused(ValueError):
    """The job cannot be written as given; nothing was written. `summary` goes to the job's error_summary."""

    def __init__(self, message, rows):
        super().__init__(message)
        self.summary = {"error": message, "rows": rows}


def _read(fields, row, errors):
    values = {}
    for field in fields:
        source = field.get("sourceName") or field["fieldKey"]
        raw = row.get(source)
        try:
            # An empty cell is no value, for text as well: it must not pass as a required value or as a key.
            value = None if isinstance(raw, str) and raw.strip() == "" else coerce(FieldSpec(field["fieldKey"], field["type"]), raw)
        except Rejected:
            errors.append({"field": source, "message": f"值不符合型別 {field['type']}"})
            continue
        if value is None and field.get("required"):
            errors.append({"field": source, "message": "必填欄位沒有值"})
        values[field["fieldKey"]] = value
    return values


def plan(record_fields, item_fields, unique, rows):
    """rows: [(row number, {column: text})] in file order.

    Returns (records, errors). records: [{"values", "extras", "items" or None, "rows": [row numbers]}] ready for the
    common data entry. errors: {row number: [{"field", "message"}]}; when it is not empty the job must not be written.
    """
    known = {field.get("sourceName") or field["fieldKey"] for field in [*record_fields, *(item_fields or [])]}
    records, groups, errors = [], {}, {}
    for number, row in rows:
        found = []
        values = _read(record_fields, row, found)
        item = _read(item_fields, row, found) if item_fields is not None else None
        extras = {column: value for column, value in row.items() if column not in known and value not in (None, "")}
        if item_fields is not None and unique and not found and any(values[key] is None for key in unique):
            found.append({"field": "、".join(unique), "message": "唯一鍵沒有值，無法判斷這一列屬於哪一筆紀錄"})
        if found:
            errors[number] = found
            continue
        if item_fields is None:
            records.append({"values": values, "extras": extras, "items": None, "rows": [number]})
            continue
        key = tuple(values[name] for name in unique) if unique else (number,)
        group = groups.get(key)
        if group is None:
            group = groups[key] = {"values": values, "extras": {}, "items": [], "rows": [], "differs": False}
            records.append(group)
        elif group["values"] != values:
            group["differs"] = True
        group["items"].append({"values": item, "extras": extras})
        group["rows"].append(number)
    for group in groups.values():
        if group.pop("differs"):
            listed = "、".join(str(number) for number in group["rows"])
            for number in group["rows"]:
                errors[number] = [{"field": "", "message": f"同一筆紀錄的各列，紀錄欄位的值不一致（第 {listed} 列）"}]
    return [record for record in records if not any(number in errors for number in record["rows"])], errors
