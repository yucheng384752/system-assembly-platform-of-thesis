"""analytical-four-kit: analysing the records that were imported, as the source system's analysis page does.

The engine itself is covered by the run tests. What is checked here is the part carried over from the source system that
decides which records an analysis looks at and which files it may open: dates written in the formats the factory uses must
land on the right day, a date range must not let records outside it in, and the name of an analysis output supplied by the
caller must never select a file outside the fixed list. No database, no model and no real data are used.

Only modules of this Kit are imported, so these tests also run with the Kit on its own. What needs other Kits is in
test_imported_records_routes.py.
"""
from __future__ import annotations

import json

import pytest

from app.services import analytics_data_fetcher as fetcher
from app.services import analytics_external as external


@pytest.mark.parametrize("written, day", [
    ("20990103_16_00", 20990103),   # date followed by a time
    ("2099-01-03", 20990103),       # ISO date
    ("20990103", 20990103),         # digits only
    ("188年1月3日11:00", 20990103),  # Republic of China calendar: year 188 is 2099
])
def test_a_slitting_time_in_any_of_the_formats_the_factory_writes_lands_on_the_same_day(written, day):
    assert fetcher.parse_p2_slitting_date_to_yyyymmdd(written) == day


@pytest.mark.parametrize("written", [None, "", "not a date", 20990103])
def test_an_unreadable_slitting_time_is_reported_as_unknown_not_guessed(written):
    assert fetcher.parse_p2_slitting_date_to_yyyymmdd(written) is None


def test_a_date_range_keeps_its_own_ends_and_shuts_out_everything_else():
    inside = fetcher.is_date_in_range
    assert inside(20990101, 20990101, 20990131) and inside(20990131, 20990101, 20990131)
    assert not inside(20981231, 20990101, 20990131)
    assert not inside(20990201, 20990101, 20990131)
    # A record without a readable date must not slip into a dated analysis.
    assert not inside(None, 20990101, 20990131)
    # An open end means no limit on that side.
    assert inside(20990101, None, 20990131) and inside(20990101, 20990101, None)


def test_an_analysis_output_can_only_be_one_of_the_fixed_names():
    known = sorted(external._ARTIFACT_FILE_MAP)
    assert known, "the list of outputs must not be empty"
    assert external.parse_artifact_key(known[0]) == known[0]
    for name in ["", "   ", "../secrets", "serialized_events/../../x", "unknown"]:
        with pytest.raises(KeyError):
            external.parse_artifact_key(name)


def test_an_output_that_was_never_generated_is_missing_not_an_empty_result(tmp_path):
    key = sorted(external._ARTIFACT_FILE_MAP)[0]
    with pytest.raises(FileNotFoundError):
        external.load_analytics_artifact(key, artifacts_dir=tmp_path)
    (tmp_path / external._ARTIFACT_FILE_MAP[key]).write_text(json.dumps({"synthetic": True}), encoding="utf-8")
    assert external.load_analytics_artifact(key, artifacts_dir=tmp_path) == {"synthetic": True}


def test_the_analysis_settings_file_must_exist_before_anything_is_analysed(tmp_path, monkeypatch):
    # The source system fails the request when its settings file is absent; a silent default would analyse the wrong columns.
    from app.services import analytical_four_adapter as adapter
    with pytest.raises(FileNotFoundError):
        adapter.load_analytical_config(tmp_path / "missing.json")


def test_the_engine_is_the_copy_inside_this_kit_not_an_external_checkout(tmp_path):
    # In the source system a missing checkout stops the analysis. Here the engine ships with the Kit, so no folder is needed.
    assert external._ensure_analytical_four_importable(tmp_path / "does-not-exist") is None
