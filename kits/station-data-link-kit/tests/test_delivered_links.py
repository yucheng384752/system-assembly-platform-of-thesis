"""station-data-link-kit: the links the Composer delivered with the system (D256): reading their file, and deciding what
an installation does with them.

Why it matters: a link decides which records are taken to be the same lot at the station before and after. A link
written wrongly is worse than none, so a file that is not exactly the format is refused whole, never partly read. And
an upgrade must tell the links the delivery brought from the links the site made itself: it brings the former in step
with the new delivery (add, change, remove) and never touches the latter; where the two disagree it stops and says
so, because a link quietly skipped leaves the site believing its trace is complete. No database is used.
"""
import asyncio
import json
import uuid

import pytest

from app.form_data.definition import Rejected
from app.services.delivered_links import DELIVERED, apply_delivered_links, plan, read_delivered, same_rules, tenant_lock

LINK = {"relationId": "rel-1", "fromCode": "form-1", "toCode": "form-3", "rules": [{"from": "field_1", "to": "field_9"}], "sortOrder": 0}
FILE = {"format": "composer-delivered-form-links", "version": 1, "flowCode": "default", "links": [LINK]}


def write(tmp_path, content):
    path = tmp_path / "form-links.json"
    path.write_text(content if isinstance(content, str) else json.dumps(content, ensure_ascii=False), encoding="utf-8")
    return path


def test_the_file_the_assembler_writes_is_read_as_it_is(tmp_path):
    assert read_delivered(write(tmp_path, FILE)) == ("default", [LINK])
    # As a Windows editor saves it, with a byte order mark.
    path = tmp_path / "bom.json"
    path.write_text(json.dumps(FILE), encoding="utf-8-sig")
    assert read_delivered(path) == ("default", [LINK])


def test_no_file_is_no_statement_and_an_empty_list_is_a_delivery_without_relations(tmp_path):
    # Why: a package no delivery was merged into (a Kit update only) carries no file, and must not read as "remove
    # every delivered link". Only a delivery that says it has none (an empty list) does.
    assert read_delivered(tmp_path / "form-links.json") is None
    assert read_delivered(write(tmp_path, {**FILE, "links": []})) == ("default", [])


@pytest.mark.parametrize("error, said", [
    (PermissionError(13, "Permission denied", "/opt/system-1/secret-place/form-links.json"), "沒有讀取這個檔案的權限"),
    (IsADirectoryError(21, "Is a directory", "/opt/system-1/secret-place/form-links.json"), "是資料夾"),
    (OSError(5, "Input/output error", "/opt/system-1/secret-place/form-links.json"), "讀取時發生錯誤"),
])
def test_a_file_that_is_there_and_cannot_be_read_is_a_reason_a_person_can_act_on(tmp_path, monkeypatch, error, said):
    # Why: the installation engine shows a reason only for a refusal written for a person (D232). A file the backend
    # may not read raised the error of the operating system instead, and the site saw "the command failed" and no
    # more. The reason names the file and what to do; the error's own text, with the paths of the installation, is
    # not passed on.
    path = write(tmp_path, FILE)

    def refuse(self, *args, **options):
        raise error
    monkeypatch.setattr(type(path), "read_text", refuse)
    with pytest.raises(Rejected) as raised:
        read_delivered(path)
    reason = str(raised.value)
    assert "form-links.json" in reason and said in reason and "再執行一次" in reason
    assert "secret-place" not in reason and "Errno" not in reason and error.strerror not in reason


def test_a_folder_where_the_file_should_be_is_refused_not_taken_for_no_file(tmp_path):
    (tmp_path / "form-links.json").mkdir()
    with pytest.raises(Rejected, match="form-links.json 無法讀取"):
        read_delivered(tmp_path / "form-links.json")


def test_without_a_file_nothing_is_decided_and_no_session_is_opened(tmp_path):
    def never():
        raise AssertionError("a package without a links file must not open a database session")
    assert asyncio.run(apply_delivered_links(never, uuid.uuid4(), tmp_path / "form-links.json")) is None


@pytest.mark.parametrize("content", [
    "not json", "[]", "null",
    {**FILE, "note": "one key more"},
    {key: value for key, value in FILE.items() if key != "flowCode"},
    {**FILE, "format": "composer-delivered-forms"}, {**FILE, "version": 2}, {**FILE, "version": True},
    {**FILE, "flowCode": "has space"}, {**FILE, "flowCode": ""}, {**FILE, "links": {"rel-1": LINK}},
    {**FILE, "links": [{**LINK, "note": "one key more"}]},
    {**FILE, "links": [{key: value for key, value in LINK.items() if key != "sortOrder"}]},
    {**FILE, "links": [{**LINK, "fromCode": ""}]}, {**FILE, "links": [{**LINK, "toCode": 3}]},
    {**FILE, "links": [{**LINK, "sortOrder": "0"}]}, {**FILE, "links": [{**LINK, "sortOrder": True}]}, {**FILE, "links": [{**LINK, "sortOrder": -1}]},
    {**FILE, "links": [{**LINK, "rules": []}]}, {**FILE, "links": [{**LINK, "rules": [{"from": "field_1"}]}]},
    {**FILE, "links": [{**LINK, "rules": [{"from": "field_1", "to": "field_9", "op": "like"}]}]},
    {**FILE, "links": [{**LINK, "rules": [{"from": "field_1", "to": 9}]}]},
    {**FILE, "links": [{**LINK, "rules": [{"from": "field_1", "to": "field_9"}] * 11}]},
    {**FILE, "links": [{**LINK, "toCode": "form-1"}]},                                   # a form linked to itself
    {**FILE, "links": [LINK, {**LINK, "relationId": "rel-2"}]},                          # two links for one pair
    {**FILE, "links": [LINK, {**LINK, "relationId": "rel-2", "fromCode": "form-3", "toCode": "form-1"}]},   # the other way round too
])
def test_a_file_that_is_not_exactly_the_format_is_refused_whole(tmp_path, content):
    with pytest.raises(Rejected) as raised:
        read_delivered(write(tmp_path, content))
    assert "form-links.json" in str(raised.value)   # the person is told which file


A, B, C = (uuid.uuid4() for _ in range(3))
RULES, OTHER = [{"from": "lot", "to": "lot"}], [{"from": "lot", "to": "parent"}]


def wanted(source, target, rules=RULES):
    return {"from_id": source, "to_id": target, "rules": rules, "sort_order": 0, "named": f"{source}>{target}"}


def there(source, target, rules=RULES, created_by=DELIVERED):
    return {"id": uuid.uuid4(), "from_id": source, "to_id": target, "rules": rules, "created_by": created_by}


def decided(result):
    return (result.create, result.update, result.delete, result.conflicts)


def test_a_first_installation_adds_every_delivered_link():
    links = [wanted(A, B), wanted(B, C)]
    assert decided(plan(links, [])) == (links, [], [], [])


def test_running_the_installation_again_changes_nothing():
    assert decided(plan([wanted(A, B)], [there(A, B)])) == ([], [], [], [])


def test_a_new_delivery_with_other_fields_changes_the_delivered_link_in_place():
    old, new = there(A, B), wanted(A, B, OTHER)
    assert decided(plan([new], [old])) == ([], [(old["id"], new)], [], [])


def test_a_relation_the_new_delivery_dropped_is_removed_and_the_sites_own_links_are_never_touched():
    dropped, site = there(B, C), there(A, C, created_by=None)
    assert decided(plan([wanted(A, B)], [there(A, B), dropped, site])) == ([], [], [dropped["id"]], [])
    # No delivered relation at all: every delivered link goes, the site's stays.
    assert decided(plan([], [dropped, site])) == ([], [], [dropped["id"]], [])


def test_a_link_the_site_made_with_the_same_fields_is_left_alone_and_stays_the_sites():
    site = there(A, B, created_by=None)
    assert decided(plan([wanted(A, B)], [site])) == ([], [], [], [])
    # Still the site's: a later delivery without the relation does not remove it.
    assert decided(plan([], [site])) == ([], [], [], [])


def test_a_link_the_site_made_with_other_fields_is_a_conflict_that_names_the_link_and_writes_nothing():
    result = plan([wanted(A, B), wanted(B, C)], [there(A, B, OTHER, created_by=None)])
    assert len(result.conflicts) == 1 and f"{A}>{B}" in result.conflicts[0] and "現場" in result.conflicts[0]
    # The harmless link is still planned; the caller writes nothing at all while there is a conflict.
    assert (result.update, result.delete) == ([], [])


def test_the_order_the_pairs_are_written_in_makes_no_other_link():
    # Why: all pairs must hold, so (lot, qty) and (qty, lot) say the same. Read as different they would rewrite the
    # delivered link at every upgrade and report a conflict with a link the site made with the very same fields.
    one = [{"from": "lot", "to": "lot"}, {"from": "qty", "to": "qty"}]
    other = list(reversed(one))
    assert same_rules(one, other) and not same_rules(one, one[:1]) and not same_rules(one, [{"from": "lot", "to": "qty"}, {"from": "qty", "to": "lot"}])
    assert decided(plan([wanted(A, B, other)], [there(A, B, one)])) == ([], [], [], [])
    assert decided(plan([wanted(A, B, other)], [there(A, B, one, created_by=None)])) == ([], [], [], [])


def test_a_mark_other_than_the_deliverys_counts_as_the_sites():
    # Only links this module wrote are the delivery's to change: any other mark is not.
    other = there(A, B, OTHER, created_by="someone-else")
    result = plan([], [other])
    assert result.delete == []


def test_each_tenant_has_a_lock_of_its_own_that_fits_the_database():
    one, two = tenant_lock(A), tenant_lock(B)
    assert one != two and one == tenant_lock(str(A))
    assert all(-2**63 <= key < 2**63 for key in (one, two))
