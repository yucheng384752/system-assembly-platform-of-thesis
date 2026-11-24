"""platform-core-kit: which tier a change to a published form belongs to (contract 13.4, D214), without a database.

Why it matters: a client changes a published form without an engineer. A change that would tighten what may be written
must never pass as one that only loosens it, because then nobody is shown the records that no longer fit, and a change
of the table itself must never pass at all. The confirmation a person gives covers the changes, never the counts: those
move with every record written, and a busy form could otherwise never be published.
"""
from types import SimpleNamespace

import pytest
from sqlalchemy import Column, MetaData, Numeric, Table, Text
from sqlalchemy.dialects import postgresql

from app.form_data.definition import read_definition
from app.form_data.tiers import ENGINEER, Change, classify, conditions, fingerprint, tier_of


def field(key, kind="string", **attributes):
    return {"fieldKey": key, "name": key, "label": key, "type": kind, "required": False, "sourceName": key, **attributes}


def version(*fields, unique=("lot",), items=None):
    return SimpleNamespace(record_fields=list(fields), item_fields=items, unique_key_fields=list(unique))


BASE = (field("lot", is_key=True), field("qty", "decimal", min="1", max="10"), field("grade", options=["A", "B"]))


def changes_of(*fields, **options):
    return {(change.key, change.kind): change.tier for change in classify(version(*BASE), version(*fields, **options))}


def test_no_change_is_no_change_and_tier_one():
    assert classify(version(*BASE), version(*BASE)) == []
    assert tier_of([]) == 1


@pytest.mark.parametrize("fields, expected", [
    # Loosening, naming and adding a field nobody has to fill: nothing written before can stop fitting.
    ((BASE[0], {**BASE[1], "label": "數量"}, BASE[2]), {("qty", "label"): 1}),
    ((BASE[0], {**BASE[1], "sourceName": "QTY"}, BASE[2]), {("qty", "source_name"): 1}),
    ((BASE[0], BASE[2], BASE[1]), {(None, "order"): 1}),
    ((BASE[0], {**BASE[1], "min": "0.5"}, BASE[2]), {("qty", "min_loosen"): 1}),
    ((BASE[0], {**BASE[1], "max": None}, BASE[2]), {("qty", "max_loosen"): 1}),
    ((BASE[0], BASE[1], {**BASE[2], "options": ["A", "B", "C"]}), {("grade", "options_add"): 1}),
    ((BASE[0], BASE[1], {**BASE[2], "options": None}), {("grade", "options_drop"): 1}),
    ((*BASE, field("note")), {("note", "add"): 1}),
    # Tightening: records written before may no longer fit, so they are counted and shown first.
    ((BASE[0], {**BASE[1], "required": True}, BASE[2]), {("qty", "require"): 2}),
    ((*BASE, field("note", required=True)), {("note", "add_required"): 2}),
    ((BASE[0], {**BASE[1], "min": "1.5"}, BASE[2]), {("qty", "min_tighten"): 2}),
    ((BASE[0], {**BASE[1], "max": "9.99"}, BASE[2]), {("qty", "max_tighten"): 2}),
    ((BASE[0], BASE[1], {**BASE[2], "options": ["A"]}), {("grade", "options_remove"): 2}),
    ((BASE[0], BASE[1], {**BASE[2], "disabled": True}), {("grade", "disable"): 2}),
    # Changes of the table itself are an engineer's (D209 contract 3.3).
    ((BASE[0], {**BASE[1], "type": "integer", "min": None, "max": None}, BASE[2]), {("qty", "type"): ENGINEER}),
    ((BASE[0], BASE[1]), {("grade", "remove"): ENGINEER}),
])
def test_each_change_has_its_tier(fields, expected):
    assert changes_of(*fields) == expected


def test_a_limit_that_appears_tightens_and_one_that_goes_loosens():
    plain = version(field("lot"), field("qty", "decimal"), unique=())
    limited = version(field("lot"), field("qty", "decimal", min="0.1"), unique=())
    assert [(c.kind, c.tier, c.before, c.after) for c in classify(plain, limited)] == [("min_tighten", 2, None, "0.1")]
    assert [(c.kind, c.tier) for c in classify(limited, plain)] == [("min_loosen", 1)]
    # Options that appear restrict a field that took any text.
    free, chosen = version(field("lot"), unique=()), version(field("lot", options=["A"]), unique=())
    assert [(c.kind, c.tier) for c in classify(free, chosen)] == [("options_restrict", 2)]


def test_switching_a_field_back_on_is_tier_one():
    off = version(BASE[0], BASE[1], {**BASE[2], "disabled": True})
    assert [(c.kind, c.tier) for c in classify(off, version(*BASE))] == [("enable", 1)]


def test_one_publish_has_the_highest_tier_of_its_changes():
    both = classify(version(*BASE), version(BASE[0], {**BASE[1], "label": "數量", "min": "2"}, BASE[2]))
    assert sorted(c.tier for c in both) == [1, 2] and tier_of(both) == 2
    worst = classify(version(*BASE), version(BASE[0], {**BASE[1], "min": "2"}))
    assert tier_of(worst) == ENGINEER


def test_changing_the_key_or_the_items_is_an_engineer_s():
    assert changes_of(*BASE, unique=("grade",)) == {(None, "unique"): ENGINEER}
    items = [field("width", "decimal")]
    assert changes_of(*BASE, items=items) == {(None, "items"): ENGINEER}


def test_the_fingerprint_covers_changes_tiers_and_blocking_references_but_not_their_order():
    one, two = Change("qty", "min_tighten", 2, "1", "2"), Change("qty", "label", 1, "qty", "數量")
    link = {"flow": "default", "from": "A", "to": "B"}
    assert fingerprint([one, two], [link]) == fingerprint([two, one], [link])
    assert fingerprint([one], []) != fingerprint([one, two], [])
    assert fingerprint([one], []) != fingerprint([Change("qty", "min_tighten", 2, "1", "3")], [])
    assert fingerprint([one], []) != fingerprint([one], [link])


def sql(expression):
    return str(expression.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


def test_the_impact_check_counts_what_no_longer_fits_the_draft():
    table = Table("form_x", MetaData(), Column("f_qty", Numeric), Column("f_grade", Text))
    draft = version(BASE[0], {**BASE[1], "min": "0.1", "max": "0.3", "required": True}, {**BASE[2], "options": ["A"]})
    changes = classify(version(*BASE), draft)
    specs = {spec.key: spec for spec in read_definition(draft.record_fields, None, draft.unique_key_fields).record}
    found = {changes[index].kind: sql(condition) for index, condition in conditions(changes, specs, lambda key: table.c["f_" + key]).items()}
    # The limits are compared as written, 0.1 and not 0.1000000000000000055511151231257827.
    assert found == {"require": "form_x.f_qty IS NULL", "max_tighten": "form_x.f_qty > 0.3",
                     "options_remove": "form_x.f_grade IS NOT NULL AND (form_x.f_grade NOT IN ('A'))"}
    # min went from 1 to 0.1: looser, so it is not counted.
    assert ("qty", "min_loosen") in {(c.key, c.kind) for c in changes}
    raised = version(BASE[0], {**BASE[1], "min": "1.1"}, {**BASE[2], "disabled": True})
    changes = classify(version(*BASE), raised)
    specs = {spec.key: spec for spec in read_definition(raised.record_fields, None, raised.unique_key_fields).record}
    found = {changes[index].kind: sql(condition) for index, condition in conditions(changes, specs, lambda key: table.c["f_" + key]).items()}
    assert found == {"min_tighten": "form_x.f_qty < 1.1", "disable": "form_x.f_grade IS NOT NULL"}


def test_each_change_is_described_in_the_words_of_the_person_changing_the_form():
    from app.form_data.tiers import describe
    names = {"qty": "數量", "grade": "等級"}
    said = [describe(change, names) for change in classify(version(*BASE), version(
        BASE[0], {**BASE[1], "min": "2", "max": None, "label": "數量"}, {**BASE[2], "options": ["A", "C"], "disabled": True}))]
    assert said == ["「數量」改顯示名稱：qty → 數量", "「數量」提高下限：1 → 2", "「數量」提高或取消上限：10 → （無）",
                    "「等級」新增選項：C", "「等級」移除選項：B", "「等級」停用欄位"]
    assert describe(Change(None, "unique", ENGINEER, ["lot"], ["grade"]), names) == "更改識別鍵"
    # Seen on the deployed system: 「數量」改型別：integer → string. The person reads the words of the field editor.
    assert describe(Change("qty", "type", ENGINEER, "integer", "string"), names) == "「數量」改型別：整數 → 文字"


# The links a switched-off field would break, in a system without station-data-link-kit (D214, contract 13.5).
# Such a system cannot be assembled with the forms screen today (generic-forms-kit, audit-edit-kit and
# import-pipeline-kit depend on that Kit), so the model is made unavailable here instead.

def test_without_the_links_kit_there_are_no_links_to_hold_a_publish(monkeypatch):
    import asyncio
    import sys
    import uuid

    from app.core.db_capabilities import DB_CAPABILITIES
    monkeypatch.setitem(sys.modules, "app.models.form_link", None)   # import of it fails as when the Kit is not there
    asked = DB_CAPABILITIES["db.form-links.fields-in-use"](db=None, tenant_id=uuid.uuid4(), station_id=uuid.uuid4(), keys=["note"])
    assert asyncio.run(asked) == []   # and the database was never asked: db is None


def test_another_missing_module_is_not_taken_for_a_missing_kit(monkeypatch):
    # Only that one model missing means "no links"; anything else broken must be seen, not read as "nothing blocks".
    # The links model is there but something it needs is not: the import is made to fail that way here, so the test
    # holds with platform-core-kit alone as well as in an assembled backend.
    import asyncio
    import builtins
    import uuid

    import pytest
    from app.core.db_capabilities import DB_CAPABILITIES

    real_import = builtins.__import__

    def broken(name, *args, **kwargs):
        if name == "app.models.form_link":
            raise ModuleNotFoundError("No module named 'a_dependency_of_the_links_model'", name="a_dependency_of_the_links_model")
        return real_import(name, *args, **kwargs)
    monkeypatch.setattr(builtins, "__import__", broken)
    with pytest.raises(ModuleNotFoundError, match="a_dependency_of_the_links_model"):
        asyncio.run(DB_CAPABILITIES["db.form-links.fields-in-use"](db=None, tenant_id=uuid.uuid4(), station_id=uuid.uuid4(), keys=["note"]))
