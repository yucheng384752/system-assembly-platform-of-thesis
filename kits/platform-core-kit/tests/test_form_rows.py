"""platform-core-kit: how the rows of a file become the records of a published form (contract section 11, point 1).

Why it matters: a form with items stores one record per unique key and one item per row. Rows must not be merged by
guessing: rows that disagree about the record they belong to, a row without its key and a value that does not fit its
field are refused, with the rows named, so a file is written whole or not at all. No database is used.
"""
from decimal import Decimal

from app.form_data.rows import file_columns, former_names, plan, stored_only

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


# A published form changed by a client (contract 13.3, 13.4; D214). Files made before the change keep coming in:
# their columns must still go somewhere, and the person must be told when a column now goes nowhere a query can see.

PLAIN = [{"fieldKey": "lot", "sourceName": "批號", "label": "批號", "type": "string", "required": True},
         {"fieldKey": "note", "sourceName": "備註", "label": "備註", "type": "string", "required": True, "disabled": True},
         {"fieldKey": "qty", "sourceName": "數量", "label": "數量", "type": "integer", "required": True}]
EARLIER = [[{**PLAIN[0]}, {**PLAIN[1], "disabled": False}, {**PLAIN[2], "sourceName": "QTY"}],
           [{**PLAIN[0]}, {**PLAIN[1], "disabled": False}, {**PLAIN[2], "sourceName": "qty_old"}]]


def test_a_field_switched_off_is_not_read_and_its_column_is_kept_in_extras():
    records, errors = plan(PLAIN, None, ["lot"], [(1, {"批號": "L1", "備註": "old note", "數量": "3"}), (2, {"批號": "L2", "數量": "4"})])
    # Required or not, a field switched off asks nothing of a file and gets no value.
    assert errors == {}
    assert [(r["values"], r["extras"]) for r in records] == [
        ({"lot": "L1", "qty": 3}, {"備註": "old note"}), ({"lot": "L2", "qty": 4}, {})]


def test_former_column_names_are_the_field_s_own_from_older_versions_newest_first():
    assert former_names(PLAIN, EARLIER) == {"qty": ["QTY", "qty_old"]}
    # A name another field reads now is that field's, not a former name.
    taken = [[{**PLAIN[2], "sourceName": "批號"}]]
    assert former_names(PLAIN, taken) == {}


def test_the_columns_kept_only_as_extras_are_listed_with_the_reason():
    listed = stored_only(PLAIN, None, former_names(PLAIN, EARLIER), ["批號", "QTY", "備註", "其他"])
    assert listed == [
        {"column": "QTY", "message": "這一欄是「數量」以前的匯入欄名，現在的欄名是「數量」；這一欄只保存、不能查詢"},
        {"column": "備註", "message": "「備註」已停用，這一欄只保存、不能查詢"}]
    # A column the form never knew is kept as before and not listed: only what the change made silent is.
    assert stored_only(PLAIN, None, {}, ["批號", "數量", "其他"]) == []


def test_a_required_column_missing_because_it_was_renamed_says_so():
    _, errors = plan(PLAIN, None, ["lot"], [(1, {"批號": "L1", "QTY": "3"})], former_names(PLAIN, EARLIER))
    assert errors == {1: [{"field": "數量", "message": "必填欄位沒有值（這個欄位的匯入欄名已由「QTY」改為「數量」，檔案中還是舊欄名）"}]}
    _, plain_errors = plan(PLAIN, None, ["lot"], [(1, {"批號": "L1"})], former_names(PLAIN, EARLIER))
    assert plain_errors == {1: [{"field": "數量", "message": "必填欄位沒有值"}]}


def test_a_cell_that_does_not_fit_says_what_was_found_and_what_is_wanted_in_business_words():
    _, errors = plan(PLAIN, None, ["lot"], [(1, {"批號": "L1", "數量": "three"})])
    assert errors == {1: [{"field": "數量", "message": "的值「three」不是整數"}]}


# The designer reads a sample file's header without the spaces around a name, so the form is defined without them; the
# site's files still carry them. Such a file must be read into the form, or a form made from a file refuses that file.
def test_a_column_that_differs_from_a_field_only_by_spaces_around_it_is_read_as_that_field():
    assert file_columns([" 批號", "收卷機 ", "寬度", "備註 "], RECORD, ITEMS) == ["批號", "收卷機", "寬度", "備註 "]


def test_a_column_is_not_renamed_onto_one_the_file_already_has_nor_away_from_a_name_the_form_reads():
    assert file_columns(["批號", " 批號", "收卷機"], RECORD, ITEMS) == ["批號", " 批號", "收卷機"]
    spaced = [{"fieldKey": "a", "sourceName": " 批號", "type": "string"}, {"fieldKey": "b", "sourceName": "批號", "type": "string"}]
    assert file_columns([" 批號"], spaced) == [" 批號"]


def test_a_field_switched_off_does_not_take_a_spaced_column():
    off = [{"fieldKey": "lot_no_raw", "sourceName": "批號", "type": "string", "disabled": True}]
    assert file_columns([" 批號"], off) == [" 批號"]
