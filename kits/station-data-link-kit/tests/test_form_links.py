"""station-data-link-kit: what a link between two forms may say, and the bundled P2 form.

Why it matters: a link decides which records of two forms are shown together. It may only compare record fields the
forms define, of the same type; item fields, undefined columns and loops are refused when the link is set up, not
discovered later as wrong or endless results. The P2 form this Kit ships must hold field definitions only, with lot
and winder as its key. No database is used.
"""
import json
import uuid
from pathlib import Path

import pytest

import app.services.form_links as form_links
from app.form_data.bundled import read_bundled
from app.form_data.definition import FieldSpec, Rejected
from app.services.form_links import read_rules, would_create_cycle

FROM = {"lot": FieldSpec("lot", "string"), "qty": FieldSpec("qty", "integer")}
TO = {"lot_no_raw": FieldSpec("lot_no_raw", "string"), "winder_number": FieldSpec("winder_number", "integer")}


def test_pairs_of_record_fields_of_the_same_type_are_accepted_as_given():
    assert read_rules([{"from": "lot", "to": "lot_no_raw"}, {"from": "qty", "to": "winder_number"}], FROM, TO) == [
        {"from": "lot", "to": "lot_no_raw"}, {"from": "qty", "to": "winder_number"}]


@pytest.mark.parametrize("rules", [
    [{"from": "lot", "to": "sheet_width"}],      # an item field of the to form is not among its record fields
    [{"from": "extras", "to": "lot_no_raw"}],    # extras are stored, never compared
    [{"from": "scope_code", "to": "lot_no_raw"}],
    [{"from": "lot", "to": "winder_number"}],    # text cannot equal a number
    [{"from": "lot", "to": "lot_no_raw"}, {"from": "lot", "to": "lot_no_raw"}],
    [{"from": "lot"}], [{"from": "lot", "to": "lot_no_raw", "op": "like"}], [], "lot=lot_no_raw", [["lot", "lot_no_raw"]],
    [{"from": "lot", "to": "lot_no_raw"}] * 11,
])
def test_anything_else_is_refused_when_the_link_is_set_up(rules):
    with pytest.raises(Rejected):
        read_rules(rules, FROM, TO)


def test_a_link_that_closes_a_loop_in_its_flow_is_found_however_long_the_loop():
    a, b, c, d = (uuid.uuid4() for _ in range(4))
    assert would_create_cycle([(a, b), (b, c)], c, a)
    assert would_create_cycle([(a, b)], b, a)
    assert not would_create_cycle([(a, b), (b, c)], a, c)   # a second way forward is not a loop
    assert not would_create_cycle([(a, b), (c, d)], b, c)


def test_the_bundled_p2_form_defines_fields_only_with_lot_and_winder_as_its_key():
    directory = Path(form_links.__file__).resolve().parent.parent / "form_definitions"
    form = next(item for item in read_bundled(directory) if item["code"] == "P2")
    assert [(f["fieldKey"], f["type"]) for f in form["recordFields"]] == [("lot_no_raw", "string"), ("winder_number", "integer")]
    assert form["uniqueKeyFields"] == ["lot_no_raw", "winder_number"]
    items = {f["fieldKey"]: f["type"] for f in form["itemFields"]}
    assert items == {"production_date_yyyymmdd": "integer", "trace_lot_no": "string", "sheet_width": "decimal",
                     **{f"thickness{n}": "decimal" for n in range(1, 8)},
                     "appearance": "integer", "rough_edge": "integer", "slitting_result": "integer"}
    # Definitions only: every field is exactly its key, the column it reads, its label and type, plus "required".
    for field in [*form["recordFields"], *form["itemFields"]]:
        assert set(field) <= {"fieldKey", "sourceName", "label", "type", "required"}
    assert set(json.loads((directory / "p2.json").read_text(encoding="utf-8"))) == {"code", "name", "recordFields", "itemFields", "uniqueKeyFields"}
