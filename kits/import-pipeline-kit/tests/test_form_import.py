"""import-pipeline-kit: how the rows of a file become the records of a published form (contract section 11, point 1).

Why it matters: a form with items stores one record per unique key and one item per row. Rows must not be merged by
guessing: rows that disagree about the record they belong to, a row without its key and a value that does not fit its
field are refused, with the rows named, so a file is written whole or not at all. No database is used.
"""
from decimal import Decimal

from app.services.form_import import plan

RECORD = [{"fieldKey": "lot_no_raw", "sourceName": "批號", "type": "string", "required": True},
          {"fieldKey": "winder_number", "sourceName": "收卷機", "type": "integer", "required": True}]
ITEMS = [{"fieldKey": "sheet_width", "sourceName": "寬度", "type": "decimal"}]
UNIQUE = ["lot_no_raw", "winder_number"]


def row(lot, winder, width, **more):
    return {"批號": lot, "收卷機": winder, "寬度": width, **more}


def test_rows_with_the_same_key_become_one_record_with_one_item_per_row_in_file_order():
    records, errors = plan(RECORD, ITEMS, UNIQUE, [(1, row("L1", "5", "10.5")), (2, row("L2", "5", "7")), (3, row("L1", "5", "11"))])
    assert errors == {}
    assert [(r["values"], r["rows"]) for r in records] == [
        ({"lot_no_raw": "L1", "winder_number": 5}, [1, 3]), ({"lot_no_raw": "L2", "winder_number": 5}, [2])]
    assert [item["values"] for item in records[0]["items"]] == [{"sheet_width": Decimal("10.5")}, {"sheet_width": Decimal("11")}]


def test_the_same_lot_on_another_winder_is_another_record():
    records, errors = plan(RECORD, ITEMS, UNIQUE, [(1, row("L1", "5", "1")), (2, row("L1", "6", "2"))])
    assert errors == {} and [r["values"]["winder_number"] for r in records] == [5, 6]


def test_a_group_whose_rows_disagree_on_a_record_field_is_refused_whole_and_names_its_rows():
    fields = [*RECORD, {"fieldKey": "shift", "sourceName": "班別", "type": "string"}]
    records, errors = plan(fields, ITEMS, UNIQUE, [
        (1, row("L1", "5", "1", 班別="早")), (2, row("L2", "5", "2", 班別="早")), (3, row("L1", "5", "3", 班別="晚")), (4, row("L1", "5", "4", 班別="早"))])
    assert sorted(errors) == [1, 3, 4]
    assert all("1、3、4" in found[0]["message"] for found in errors.values())
    assert [r["rows"] for r in records] == [[2]]  # the consistent group is still planned; the job as a whole is refused by the caller


def test_a_row_without_its_key_or_with_a_value_that_does_not_fit_is_an_error_not_a_guess():
    records, errors = plan(RECORD, ITEMS, UNIQUE, [(1, row("", "5", "1")), (2, row("L1", "five", "1")), (3, row("L1", "5", "wide")), (4, row("L1", "5", "2"))])
    assert sorted(errors) == [1, 2, 3]
    assert errors[1][0] == {"field": "批號", "message": "必填欄位沒有值"}
    assert errors[2][0]["field"] == "收卷機" and errors[3][0]["field"] == "寬度"
    assert [r["rows"] for r in records] == [[4]]


def test_an_optional_key_left_empty_cannot_place_a_row_in_a_record():
    optional = [{**field, "required": False} for field in RECORD]
    _, errors = plan(optional, ITEMS, UNIQUE, [(1, row("L1", "", "1"))])
    assert "唯一鍵沒有值" in errors[1][0]["message"]


def test_a_form_without_items_is_one_record_per_row_and_duplicate_keys_are_left_for_the_database_to_refuse():
    records, errors = plan(RECORD, None, UNIQUE, [(1, row("L1", "5", "x")), (2, row("L1", "5", "y"))])
    assert errors == {}
    assert [(r["rows"], r["items"]) for r in records] == [([1], None), ([2], None)]


def test_columns_the_form_does_not_define_are_kept_as_extras_of_the_item_and_empty_ones_dropped():
    records, _ = plan(RECORD, ITEMS, UNIQUE, [(1, row("L1", "5", "1", 備註="重工", 空白=""))])
    assert records[0]["extras"] == {} and records[0]["items"][0]["extras"] == {"備註": "重工"}
    records, _ = plan(RECORD, None, UNIQUE, [(1, row("L1", "5", "1", 備註="重工"))])
    assert records[0]["extras"] == {"寬度": "1", "備註": "重工"}


def test_a_form_with_items_but_no_unique_key_keeps_every_row_as_its_own_record():
    records, errors = plan(RECORD, ITEMS, [], [(1, row("L1", "5", "1")), (2, row("L1", "5", "2"))])
    assert errors == {} and [len(r["items"]) for r in records] == [1, 1]
