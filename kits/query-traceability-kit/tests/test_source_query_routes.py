"""query-traceability-kit: the record search and traceability routes carried over from the source system.

These routes exist so the generated system answers the same questions as the system it reproduces: which lots match what
the user typed, which records match a set of conditions, and which upstream records a product or a winder came from.
The rules below decide who gets an answer and who gets a clear refusal, so they are checked without a database.
"""
from __future__ import annotations

import asyncio
from datetime import date

import pytest
from fastapi import HTTPException

from app.api import routes_query_records as records
from app.api import routes_traceability as trace
from app.services.product_id_generator import parse_product_id, validate_product_id


def paths(router):
    return sorted((sorted(route.methods)[0], route.path) for route in router.routes)


def test_only_the_routes_of_the_frozen_source_inventory_are_exposed():
    # Every exposed route must be traceable to a canvas node (criterion S6); a route outside the inventory would have none.
    assert paths(records.router) == [
        ("GET", "/lots/suggestions"), ("GET", "/options/{field_name}"), ("GET", "/records"), ("POST", "/records/dynamic")]
    assert paths(trace.router) == [
        ("GET", "/api/traceability/product/{product_id}"), ("GET", "/api/traceability/winder/{lot_no}/{winder_number}")]


@pytest.mark.parametrize("key", ["", "   ", "a.b", "x" * 81, "bad\x01key"])
def test_a_row_field_name_that_could_be_misread_is_refused_with_a_client_error(key):
    # The field name is spliced into a JSON path; an ambiguous or oversized name must be a 400, never a server error.
    with pytest.raises(HTTPException) as refused:
        records._validate_row_data_key(key)
    assert refused.value.status_code == 400


def test_a_plain_row_field_name_is_accepted_after_trimming():
    assert records._validate_row_data_key("  Finish ") == "Finish"


def test_row_values_match_regardless_of_width_and_case_and_never_match_an_empty_term():
    assert records._row_data_value_matches("ＡBc 12", "contains", "abc") is True
    assert records._row_data_value_matches("0", "eq", "0") is True
    assert records._row_data_value_matches("10", "eq", "0") is False
    assert records._row_data_value_matches("H2 SYN", "all_of", ["h2", "syn"]) is True
    assert records._row_data_value_matches("H2 SYN", "all_of", ["h2", "zzz"]) is False
    # An empty search term must not turn into "match everything".
    assert records._row_data_value_matches("anything", "contains", "") is False
    assert records._row_data_value_matches(None, "eq", "x") is False
    assert records._row_data_value_matches("x", "unknown-op", "x") is False


def test_a_stored_production_date_is_shown_as_a_calendar_date_or_not_at_all():
    assert records._yyyymmdd_to_yyyy_mm_dd(20990102) == "2099-01-02"
    assert records._yyyymmdd_to_yyyy_mm_dd(990102) is None
    assert records._yyyymmdd_to_yyyy_mm_dd(None) is None


def test_a_lot_typed_together_with_its_winder_is_split_into_both_parts():
    lot, winder = trace._parse_lot_winder_input("9901011_01_3")
    assert (lot, winder) == ("9901011_01", 3)
    assert trace._parse_lot_winder_input("not a lot") == (None, None)
    assert trace._parse_lot_winder_input(None) == (None, None)


def test_an_empty_product_id_is_refused_before_anything_is_looked_up():
    with pytest.raises(HTTPException) as refused:
        asyncio.run(trace.trace_by_product_id("   ", db=None, current_tenant=None))
    assert refused.value.status_code == 400


def test_a_product_id_carries_its_date_machine_mold_and_lot():
    assert validate_product_id("20990103_P91_M-701_301") == (True, None)
    parsed = parse_product_id("20990103_P91_M-701_301")
    assert (parsed["production_date"], parsed["machine_no"], parsed["mold_no"], parsed["production_lot"]) == (date(2099, 1, 3), "P91", "M-701", 301)
    ok, reason = validate_product_id("not-a-product-id")
    assert ok is False and reason


def test_rows_from_the_slimmed_legacy_tables_do_not_break_the_trace():
    # The legacy tables here have fewer columns than in the source system. A legacy row must still convert, with the
    # missing values reported as absent, instead of failing the whole trace with a server error.
    class Row:
        id = record_id = "x"; product_id = "p"; lot_no = "9901011_01"; machine_no = mold_no = specification = bottom_tape_lot = None
        production_lot = None; production_date = None; row_data = None; record = None
    converted = trace._p3_item_to_dict(Row())
    assert converted["source_winder"] is None and converted["created_at"] is None
