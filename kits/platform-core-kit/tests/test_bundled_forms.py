"""platform-core-kit: reading the form definitions a Kit ships with, before anything is published.

Why it matters: a bundled form is published at installation without a person looking at it. A file that is not a
definition, carries anything besides a definition, or repeats a code must stop the installation with the file named,
not create half a form. No database is used.
"""
import json

import pytest

from app.form_data.bundled import read_bundled
from app.form_data.definition import Rejected

GOOD = {"code": "P2", "name": "P2", "recordFields": [{"fieldKey": "lot", "type": "string", "label": "批號", "sourceName": "lot"}],
        "itemFields": None, "uniqueKeyFields": ["lot"]}


def write(directory, name, content):
    (directory / name).write_text(content if isinstance(content, str) else json.dumps(content, ensure_ascii=False), encoding="utf-8")


def test_definitions_are_read_in_file_name_order_and_a_missing_directory_means_no_bundled_forms(tmp_path):
    assert read_bundled(tmp_path / "absent") == []
    write(tmp_path, "b.json", {**GOOD, "code": "B"})
    write(tmp_path, "a.json", GOOD)
    assert [form["code"] for form in read_bundled(tmp_path)] == ["P2", "B"]


@pytest.mark.parametrize("content", [
    "{not json",
    [GOOD],
    {**GOOD, "records": [{"lot": "L1"}]},                 # a definition never carries records
    {key: value for key, value in GOOD.items() if key != "uniqueKeyFields"},
    {**GOOD, "code": " P2"}, {**GOOD, "code": ""}, {**GOOD, "code": "x" * 21}, {**GOOD, "name": ""},
    {**GOOD, "recordFields": [{"fieldKey": "Lot", "type": "string"}]},
    {**GOOD, "uniqueKeyFields": ["nowhere"]},
    {**GOOD, "itemFields": [{"fieldKey": "w", "type": "money"}]},
])
def test_a_file_that_is_not_exactly_a_definition_stops_with_its_name(tmp_path, content):
    write(tmp_path, "bad.json", content)
    with pytest.raises(Rejected, match="bad.json"):
        read_bundled(tmp_path)


def test_two_files_for_one_code_are_refused(tmp_path):
    write(tmp_path, "a.json", GOOD)
    write(tmp_path, "b.json", GOOD)
    with pytest.raises(Rejected, match="重複"):
        read_bundled(tmp_path)
