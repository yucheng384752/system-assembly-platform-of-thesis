"""platform-core-kit: what a form definition may contain and what a field value may be (D209).

A form's fields become the columns of a real table, and that cannot be taken back once records exist. So a
definition is checked before anything is created: a field key a user could have shaped into SQL, a type the
database cannot hold, or a unique key that names no field must never reach the database. Values are checked the
same way, so a column declared as a number never holds text that later breaks every query on it.

No database here. What publishing does to a real PostgreSQL is tested in services/dbtests.
"""
import datetime
import uuid
from decimal import Decimal

import pytest

from app.form_data.definition import FieldSpec, Rejected, coerce, column_name, read_definition, table_names


def field(key, kind="string"):
    return {"fieldKey": key, "type": kind, "label": key}


def test_a_definition_is_read_into_fields_items_and_unique_keys():
    definition = read_definition([field("lot"), field("qty", "integer")], [field("roll")], ["lot"])
    assert definition.record == (FieldSpec("lot", "string"), FieldSpec("qty", "integer"))
    assert definition.items == (FieldSpec("roll", "string"),)
    assert definition.unique == ("lot",)
    assert read_definition([field("lot")], None, None).items is None
    assert read_definition([field("lot")], [], []).unique == ()


@pytest.mark.parametrize("key", ["Lot", "1lot", "lot-no", "lot no", 'lot"', "批號", "", "a" * 49, "_lot", "lot;drop"])
def test_a_field_key_that_is_not_a_plain_lowercase_name_is_refused(key):
    with pytest.raises(Rejected):
        read_definition([field(key)], None, [])


def test_the_longest_and_shortest_keys_are_accepted_and_make_short_enough_column_names():
    definition = read_definition([field("a"), field("a" * 48), field("a_1")], None, [])
    assert [spec.key for spec in definition.record] == ["a", "a" * 48, "a_1"]
    assert len(column_name("a" * 48)) <= 63  # PostgreSQL cuts longer names short without saying so


@pytest.mark.parametrize("kind", ["float", "number", "text", "json", "String", None, 5])
def test_a_type_outside_the_fixed_list_is_refused(kind):
    with pytest.raises(Rejected):
        read_definition([field("lot", kind)], None, [])


@pytest.mark.parametrize("fields, items, unique", [
    ([], None, []),                                         # a form with no fields
    ("lot", None, []),                                      # not a list
    (["lot"], None, []),                                    # a field that is not an object
    ([{"name": "lot", "type": "string"}], None, []),        # the older format, which has no field key
    ([field("lot"), field("lot", "integer")], None, []),    # one key twice
    ([field("lot")], [field("roll"), field("roll")], []),   # one item key twice
    ([field("lot")], None, ["batch"]),                      # a unique key that is not a field
    ([field("lot")], [field("roll")], ["roll"]),            # a unique key that is an item field
    ([field("lot")], None, ["lot", "lot"]),                 # the same unique key twice
    ([field("lot")], None, "lot"),                          # unique keys that are not a list
    ([field("f%d" % number) for number in range(201)], None, []),
])
def test_a_definition_that_cannot_become_a_table_is_refused(fields, items, unique):
    with pytest.raises(Rejected):
        read_definition(fields, items, unique)


def test_table_names_are_made_from_the_form_id_alone():
    station = uuid.UUID("12345678-9abc-def0-1234-56789abcdef0")
    assert table_names(station) == ("form_123456789abc", "form_123456789abc_items")
    assert table_names(str(station)) == table_names(station)
    assert column_name("lot") == "f_lot"  # the prefix keeps a field key from colliding with a fixed column


@pytest.mark.parametrize("kind, given, stored", [
    ("string", "abc", "abc"), ("string", "", ""), ("string", " 12 ", " 12 "),
    ("integer", 12, 12), ("integer", "12", 12), ("integer", " -7 ", -7), ("integer", "+3", 3),
    ("decimal", "1.50", Decimal("1.50")), ("decimal", 2, Decimal("2")), ("decimal", 0.5, Decimal("0.5")),
    ("date", "2026-11-16", datetime.date(2026, 11, 16)), ("date", datetime.date(2026, 1, 2), datetime.date(2026, 1, 2)),
    ("datetime", "2026-11-16T08:00:00+08:00", datetime.datetime(2026, 11, 16, 8, tzinfo=datetime.timezone(datetime.timedelta(hours=8)))),
    ("datetime", "2026-11-16 08:00:00", datetime.datetime(2026, 11, 16, 8, tzinfo=datetime.timezone.utc)),
    ("boolean", True, True), ("boolean", "false", False), ("boolean", "TRUE", True), ("boolean", "1", True), ("boolean", "0", False),
])
def test_a_value_is_stored_as_the_declared_type(kind, given, stored):
    assert coerce(FieldSpec("x", kind), given) == stored


@pytest.mark.parametrize("kind", ["integer", "decimal", "date", "datetime", "boolean"])
def test_no_value_and_blank_text_are_both_empty_except_for_text(kind):
    assert coerce(FieldSpec("x", kind), None) is None
    assert coerce(FieldSpec("x", kind), "  ") is None
    assert coerce(FieldSpec("x", "string"), None) is None


@pytest.mark.parametrize("kind, given", [
    ("string", 5), ("string", True), ("string", ["a"]),
    ("integer", "1.5"), ("integer", 1.0), ("integer", True), ("integer", "abc"), ("integer", "１２"),
    ("decimal", "NaN"), ("decimal", float("inf")), ("decimal", "1,5"), ("decimal", True), ("decimal", [1]),
    ("date", "2026-13-01"), ("date", "16/11/2026"), ("date", datetime.datetime(2026, 1, 1)), ("date", 20261116),
    ("datetime", "yesterday"), ("datetime", 1700000000), ("datetime", datetime.date(2026, 1, 1)),
    ("boolean", "yes"), ("boolean", 1), ("boolean", "是"),
])
def test_a_value_that_does_not_fit_its_type_is_refused_and_names_the_field(kind, given):
    with pytest.raises(Rejected, match="amount"):
        coerce(FieldSpec("amount", kind), given)
