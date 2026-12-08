"""How the rows of a file become the records of a published form (contract section 11, point 1; D209).

One rule for every way a file comes in (the job import and the upload page of the forms screen), so it lives beside
the common data entry and not in either of the Kits that call it.

A form without items: one row, one record. A form with items: rows with the same unique key are one record, each row
one item, in file order; the record's fields come from the first row of the group, and a group whose rows disagree on
a record field is refused as a whole with its row numbers. Nothing is guessed: a row that cannot be read is an error,
and any error refuses the whole file (all or nothing, D209 decision 7).

No database here. Columns the form does not define are kept as extras (of the item when the form has items).
"""
from app.form_data.definition import TYPE_SAID, FieldSpec, Rejected, coerce


def _source(field):
    return field.get("sourceName") or field["fieldKey"]


def _label(field):
    return field.get("label") or field.get("name") or field["fieldKey"]


def active(fields):
    """The fields a file is read into: a field switched off is not read (contract 13.3), its column is kept in extras."""
    return None if fields is None else [field for field in fields if not field.get("disabled")]


def former_names(record_fields, earlier):
    """{field key: [the import column names the field had in earlier versions, newest first]}, leaving out the name it
    has now and any name another field of this version reads. earlier: the record_fields of older versions, newest first."""
    now = {_source(field) for field in record_fields}
    found = {}
    for fields in earlier:
        for field in fields or []:
            key, name = field.get("fieldKey"), field.get("sourceName")
            if not isinstance(key, str) or not isinstance(name, str) or name in now:
                continue
            if name not in found.setdefault(key, []):
                found[key].append(name)
    current = {field["fieldKey"] for field in record_fields}
    return {key: names for key, names in found.items() if key in current}


def file_columns(names, record_fields, item_fields=None):
    """The column names of a file as they are compared with the form: a name that differs from a field's import column
    name only by spaces around it is read as that name. The designer reads a sample file's header without those spaces,
    so the form is defined without them, and the files of the same source still carry them.

    A name the form already reads is never changed, and a name is not changed onto one the file also has: such a column
    stays what it was and is kept as an extra, as before."""
    names = [str(name) for name in names]
    known = {_source(field) for field in [*(active(record_fields) or []), *(active(item_fields) or [])]}
    taken = set(names)
    out = []
    for name in names:
        bare = name.strip()
        if name not in known and bare != name and bare in known and bare not in taken:
            taken.add(bare)
            out.append(bare)
        else:
            out.append(name)
    return out


def renamed(field, former, present):
    """How a missing column was renamed, when the file still has one of the field's former names; else ""."""
    old = next((name for name in former.get(field["fieldKey"], []) if name in present), None)
    return "" if old is None else f"（這個欄位的匯入欄名已由「{old}」改為「{_source(field)}」，檔案中還是舊欄名）"


def stored_only(record_fields, item_fields, former, columns):
    """[{"column", "message"}]: the file's columns that are kept in extras only, and not read into a field, because the
    form was changed: the column of a field switched off, and a field's former import column name. Never silent
    (contract 13.3, 13.4); other columns the form does not define are kept as before and not listed."""
    columns = list(columns)
    listed = []
    for field in [*record_fields, *(item_fields or [])]:
        if field.get("disabled") and _source(field) in columns:
            listed.append({"column": _source(field), "message": f"「{_label(field)}」已停用，這一欄只保存、不能查詢"})
    for field in active(record_fields):
        for name in former.get(field["fieldKey"], []):
            if name in columns:
                listed.append({"column": name, "message": f"這一欄是「{_label(field)}」以前的匯入欄名，現在的欄名是"
                                                          f"「{_source(field)}」；這一欄只保存、不能查詢"})
    return sorted(listed, key=lambda one: columns.index(one["column"]))


def _read(fields, row, errors, former):
    values = {}
    for field in fields:
        source = _source(field)
        raw = row.get(source)
        try:
            # An empty cell is no value, for text as well: it must not pass as a required value or as a key.
            value = None if isinstance(raw, str) and raw.strip() == "" else coerce(FieldSpec(field["fieldKey"], field["type"]), raw)
        except Rejected:
            errors.append({"field": source, "message": f"的值「{raw}」不是{TYPE_SAID[field['type']]}"})
            continue
        if value is None and field.get("required"):
            errors.append({"field": source, "message": "必填欄位沒有值" + renamed(field, former, row)})
        values[field["fieldKey"]] = value
    return values


def plan(record_fields, item_fields, unique, rows, former=None):
    """rows: [(row number, {column: text})] in file order. former: former_names() of the form, to say so when a
    required column is missing because it was renamed.

    Returns (records, errors). records: [{"values", "extras", "items" or None, "rows": [row numbers]}] ready for the
    common data entry. errors: {row number: [{"field", "message"}]}; when it is not empty nothing of the file may be written.
    Fields switched off are not read; their columns are kept in extras like any column the form does not read.
    """
    former = former or {}
    record_fields, item_fields = active(record_fields), active(item_fields)
    known = {_source(field) for field in [*record_fields, *(item_fields or [])]}
    records, groups, errors = [], {}, {}
    for number, row in rows:
        found = []
        values = _read(record_fields, row, found, former)
        item = _read(item_fields, row, found, former) if item_fields is not None else None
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
