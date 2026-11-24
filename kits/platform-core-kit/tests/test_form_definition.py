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

from app.form_data.definition import FieldSpec, Rejected, check_value, coerce, column_name, read_definition, table_names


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


# Limits, options and switching a field off (contract 13.2, D214). They are what a client may change on a published
# form without an engineer, so a definition that would let a wrong limit through must be refused when it is saved,
# and a value outside the limits must be refused the same way on every way in.



def limited(kind="decimal", **attributes):
    return {"fieldKey": "qty", "type": kind, "label": "數量", **attributes}


def test_limits_are_read_as_exact_decimals():
    (spec,) = read_definition([limited(min="0.1", max="0.3")], None, []).record
    assert (spec.minimum, spec.maximum) == (Decimal("0.1"), Decimal("0.3"))
    (whole,) = read_definition([limited("integer", min=1, max="100")], None, []).record
    assert (whole.minimum, whole.maximum) == (1, 100)
    (open_end,) = read_definition([limited(max="5")], None, []).record
    assert (open_end.minimum, open_end.maximum) == (None, Decimal("5"))


@pytest.mark.parametrize("attributes, kind", [
    ({"min": 0.1}, "decimal"),            # a JSON number with a fraction may already have lost digits
    ({"min": True}, "decimal"),
    ({"min": "abc"}, "decimal"),
    ({"max": "NaN"}, "decimal"),
    ({"max": "Infinity"}, "decimal"),
    ({"min": "1.5"}, "integer"),          # a whole-number field cannot have a fractional limit
    ({"min": "3", "max": "2"}, "integer"),
    ({"min": "1"}, "string"),             # limits only on numbers
    ({"max": "1"}, "date"),
    ({"options": ["A"]}, "integer"),      # options only on text
    ({"options": []}, "string"),
    ({"options": ["A", "A"]}, "string"),
    ({"options": ["A", " "]}, "string"),
    ({"options": "A"}, "string"),
    ({"options": ["o%d" % n for n in range(201)]}, "string"),
    ({"disabled": "yes"}, "string"),
])
def test_a_limit_option_or_switch_that_cannot_be_held_is_refused_when_the_definition_is_read(attributes, kind):
    with pytest.raises(Rejected, match="數量"):
        read_definition([limited(kind, **attributes)], None, [])


def test_a_key_field_cannot_be_switched_off():
    # Records are told apart by their key: a key nobody may write would make every new record look the same.
    with pytest.raises(Rejected, match="識別鍵"):
        read_definition([{"fieldKey": "lot", "type": "string", "label": "批號", "disabled": True}], None, ["lot"])
    assert read_definition([{"fieldKey": "lot", "type": "string", "disabled": True}, field("x")], None, ["x"]).record[0].disabled


def test_a_label_names_the_field_but_does_not_make_it_another_field():
    # Changing the label is the commonest change and must never look like a change of the field to the publish.
    with_label = read_definition([{"fieldKey": "qty", "type": "integer", "label": "數量"}], None, []).record[0]
    assert with_label == FieldSpec("qty", "integer") and with_label.name == "數量"
    assert FieldSpec("qty", "integer").name == "qty"


@pytest.mark.parametrize("value, fits", [
    (Decimal("0.1"), True), (Decimal("0.3"), True), (Decimal("0.2"), True),
    (Decimal("0.09999999999999999"), False), (Decimal("0.30000000000000004"), False), (None, True),
    # Closer to the limits than a float can tell apart: as floats both are exactly 0.1 and 0.3.
    (Decimal("0.0999999999999999999999"), False), (Decimal("0.3000000000000000000001"), False),
])
def test_a_value_is_checked_against_the_limits_exactly(value, fits):
    # 0.1 + 0.2 is 0.30000000000000004 in floating point; a check that went through floats would let it pass.
    (spec,) = read_definition([limited(min="0.1", max="0.3")], None, []).record
    stored = coerce(spec, None if value is None else str(value))
    if fits:
        check_value(spec, stored)
    else:
        with pytest.raises(Rejected, match="「數量」的值須介於 0.1 到 0.3"):
            check_value(spec, stored)


def test_one_sided_limits_and_options_say_what_is_allowed_in_the_field_s_own_name():
    (low,) = read_definition([limited("integer", min="1")], None, []).record
    with pytest.raises(Rejected, match="「數量」的值不能小於 1"):
        check_value(low, 0)
    check_value(low, 1)
    (high,) = read_definition([limited("integer", max="9")], None, []).record
    with pytest.raises(Rejected, match="「數量」的值不能大於 9"):
        check_value(high, 10)
    (choice,) = read_definition([{"fieldKey": "grade", "type": "string", "label": "等級", "options": ["A", "B"]}], None, []).record
    check_value(choice, "B")
    with pytest.raises(Rejected, match="「等級」的值須為下列之一：A、B"):
        check_value(choice, "C")
    check_value(choice, None)  # an empty value is the required rule's business, not the options'


def test_a_value_that_does_not_fit_is_told_by_the_field_s_display_name_and_the_type_in_business_words():
    # Seen on a deployed system: "欄位 field_2 的值不符合型別 integer" reached the person uploading a file, who knows
    # the field as 數量 and has never seen a field key or a type code (D214, thread section 9).
    (spec,) = read_definition([{"fieldKey": "field_2", "type": "integer", "label": "數量"}], None, []).record
    with pytest.raises(Rejected) as refused:
        coerce(spec, "abc")
    assert str(refused.value) == "「數量」的值「abc」不是整數"
    told = str(pytest.raises(Rejected, coerce, FieldSpec("made", "date", "日期"), "16/11/2026").value)
    assert "field_" not in told and "date" not in told and "「日期」" in told
