"""query-traceability-kit: following one lot across stations.

A person searching a lot expects every station that touched it, each record shown once, and a chain that ends even when the
configured links loop back on themselves. These tests feed the routes a scripted session, so no database is used.
"""
from __future__ import annotations

import asyncio
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.api import routes_query_v2 as query

TENANT = SimpleNamespace(id=uuid.uuid4())


class Rows:
    def __init__(self, items):
        self.items = items

    def scalars(self):
        return self

    def all(self):
        return list(self.items)


class Session:
    """Answers the route's queries in the order it asks them: stations, then records, then (for a trace) links."""

    def __init__(self, *answers):
        self.answers = list(answers)

    async def execute(self, _statement):
        return Rows(self.answers.pop(0))


def station(code, name=None):
    return SimpleNamespace(id=uuid.uuid4(), code=code, name=name or code.upper())


def record(st, lot="2507173_02", order=0):
    return SimpleNamespace(id=uuid.uuid4(), station_id=st.id, lot_no_raw=lot, data={"qty": order},
                           created_at=datetime(2026, 11, 1, 8, order, tzinfo=timezone.utc))


def link(a, b, flows=None):
    return SimpleNamespace(tenant_id=TENANT.id, from_station_id=a.id, to_station_id=b.id, link_config={} if flows is None else {"flowCodes": flows})


# Records of published forms come through the common data entry, which needs a database (services/dbtests,
# test_query_published.py). Here that one function is replaced by what a test says it found.
PUBLISHED: dict = {}
# The links between published forms are kept by another Kit (station-data-link-kit), which a system may be without;
# here they are what a test says they are: (from form id, to form id) -> the rules of each link between the two.
FORM_LINKS: dict = {}


@pytest.fixture(autouse=True)
def published(monkeypatch):
    PUBLISHED.clear()
    FORM_LINKS.clear()

    async def found(lot_no, tenant_id, request, db, values=None):
        if values is not None:
            values.update({f"{station_id}:{item['id']}": item["values"] for station_id, records in PUBLISHED.items()
                           for item in records if "values" in item})
        return {station_id: [{key: value for key, value in item.items() if key != "values"} for item in records]
                for station_id, records in PUBLISHED.items()}

    async def links(tenant_id, flow_code, db):
        return {(source, target): list(rules) for (flow, source, target), rules in FORM_LINKS.items() if flow == flow_code}
    monkeypatch.setattr(query, "_published_records_for_lot", found)
    monkeypatch.setattr(query, "_form_link_rules", links)


def search(session, lot="2507173_02"):
    return asyncio.run(query.search_lot(lot, request=None, tenant=TENANT, db=session))


def trace(session, lot="2507173_02", flow="default"):
    return asyncio.run(query.trace_lot(lot, request=None, flow_code=flow, tenant=TENANT, db=session))


def published_record(lot="2507173_02", **data):
    return {"id": str(uuid.uuid4()), "lot_no_raw": lot, "data": data, "created_at": "2026-11-02T08:00:00+00:00"}


def test_a_lot_in_a_published_form_is_found_beside_one_in_the_older_records():
    # Why (D221): forms made on the screen keep their records in tables of their own. A search that reads the older
    # table only answers "no data" for every lot uploaded on a new system.
    a, b, c = station("p1"), station("qc"), station("p3")
    ra, rb = record(a), published_record(note="ok")
    PUBLISHED[b.id] = [rb]
    result = search(Session([a, b, c], [ra]))
    assert [(r["station_code"], [x["id"] for x in r["records"]]) for r in result] == [("p1", [str(ra.id)]), ("qc", [rb["id"]])]
    assert result[1]["records"][0]["data"] == {"note": "ok"}


def test_a_lot_only_in_published_forms_is_traced_as_nodes_and_linked_by_station_links():
    a, b = station("qc1"), station("qc2")
    ra, rb = published_record(), published_record()
    PUBLISHED.update({a.id: [ra], b.id: [rb]})
    graph = trace(Session([a, b], [], [link(a, b)]))
    assert {n["key"]: n["depth"] for n in graph["nodes"]} == {f"{a.id}:{ra['id']}": 0, f"{b.id}:{rb['id']}": 1}
    assert graph["edges"] == [{"from": f"{a.id}:{ra['id']}", "to": f"{b.id}:{rb['id']}"}]
    assert graph["nodes"][0]["record"] is ra or graph["nodes"][0]["record"] == ra


def test_search_lists_each_station_that_has_the_lot_and_skips_the_others():
    a, b, c = station("p1"), station("p2"), station("p3")
    ra = record(a)
    result = search(Session([a, b, c], [ra]))
    assert [r["station_code"] for r in result] == ["p1"]
    assert result[0]["records"][0]["id"] == str(ra.id) and result[0]["records"][0]["lot_no_raw"] == "2507173_02"


def test_search_for_a_lot_nobody_recorded_is_an_empty_list_not_an_error():
    assert search(Session([station("p1")], [])) == []


def test_search_ignores_spaces_around_the_lot_number():
    a = station("p1")
    assert len(search(Session([a], [record(a)]), lot="  2507173_02  ")) == 1


def test_a_record_is_described_with_its_data_and_time():
    a = station("p1")
    rec = record(a, order=3)
    described = query._record_dict(rec)
    assert described["data"] == {"qty": 3} and described["created_at"].startswith("2026-11-01T08:03")
    rec.created_at = None
    assert query._record_dict(rec)["created_at"] is None


def test_a_lot_with_no_records_traces_to_an_empty_graph_without_reading_links():
    assert trace(Session([station("p1")], [])) == {"nodes": [], "edges": []}


def test_a_linear_flow_connects_every_record_of_one_station_to_every_record_of_the_next():
    a, b = station("p1"), station("p2")
    ra, rb1, rb2 = record(a), record(b, order=1), record(b, order=2)
    graph = trace(Session([a, b], [ra, rb1, rb2], [link(a, b)]))
    assert {n["station_code"] for n in graph["nodes"]} == {"p1", "p2"}
    assert len(graph["nodes"]) == 3
    assert len(graph["edges"]) == 2
    assert {e["from"] for e in graph["edges"]} == {f"{a.id}:{ra.id}"}
    depths = {n["station_code"]: n["depth"] for n in graph["nodes"]}
    assert depths == {"p1": 0, "p2": 1}


def test_each_record_is_emitted_once_even_when_two_paths_reach_it():
    a, b, c = station("p1"), station("p2"), station("p3")
    ra, rb, rc = record(a), record(b), record(c)
    graph = trace(Session([a, b, c], [ra, rb, rc], [link(a, b), link(a, c), link(b, c)]))
    assert len(graph["nodes"]) == 3
    assert len({n["key"] for n in graph["nodes"]}) == 3


def test_links_that_loop_back_do_not_hang_and_still_return_the_records():
    a, b = station("p1"), station("p2")
    graph = trace(Session([a, b], [record(a), record(b)], [link(a, b), link(b, a)]))
    assert len(graph["nodes"]) == 2
    # with no station that nothing links into, every station is a starting point, so each direction is reported once
    assert len(graph["edges"]) == 2


def test_a_chain_longer_than_the_depth_limit_stops_at_the_limit():
    stations = [station(f"p{i}") for i in range(9)]
    records = [record(s) for s in stations]
    links = [link(stations[i], stations[i + 1]) for i in range(8)]
    graph = trace(Session(stations, records, links))
    assert max(n["depth"] for n in graph["nodes"]) == query.MAX_TRACE_DEPTH
    assert len(graph["nodes"]) == query.MAX_TRACE_DEPTH + 1


def test_a_link_belonging_to_another_flow_is_not_followed():
    a, b = station("p1"), station("p2")
    only_other_flow = link(a, b, flows=["repair"])
    assert len(trace(Session([a, b], [record(a), record(b)], [only_other_flow]))["edges"]) == 0
    assert len(trace(Session([a, b], [record(a), record(b)], [only_other_flow]), flow="repair")["edges"]) == 1


def test_a_link_with_no_flow_list_belongs_to_the_default_flow_only():
    a, b = station("p1"), station("p2")
    plain = link(a, b)
    assert len(trace(Session([a, b], [record(a), record(b)], [plain]))["edges"]) == 1
    assert len(trace(Session([a, b], [record(a), record(b)], [plain]), flow="repair")["edges"]) == 0


def test_two_fields_with_the_same_display_name_keep_both_their_values():
    # Why (Codex review, 2026-11-24): the definition allows two fields to share a display name. Answered under that
    # name alone, one value would replace the other and the answer would still look complete.
    spec = lambda name, disabled=False: SimpleNamespace(name=name, disabled=disabled)
    fields = {"field_1": spec("lot"), "field_2": spec("數量"), "field_3": spec("數量"), "field_4": spec("舊欄位", disabled=True)}
    assert query._shown_names(fields) == {"field_1": "lot", "field_2": "數量（field_2）", "field_3": "數量（field_3）"}


# ── links between published forms (D256) ──────────────────────────────────────────────────────────────────────────────
#
# Why it matters: a StationLink says "these two stations follow each other" and joins every record of the lot. A link
# between forms says which fields must be equal, and those need not be the lot number: joining every record of the lot
# along it would draw edges between records that do not belong together, which is worse than drawing none.

def form_record(lot="2507173_02", **values):
    """A record of a published form: what the answer shows, and what it holds by field key for the links to compare."""
    return {**published_record(lot, **values), "values": values}


def form_link(a, b, *rules, flow="default"):
    FORM_LINKS.setdefault((flow, a.id, b.id), []).append([{"from": left, "to": right} for left, right in rules])


def edges(graph):
    return [(edge["from"].split(":")[1], edge["to"].split(":")[1]) for edge in graph["edges"]]


def test_two_records_are_joined_along_a_form_link_only_when_the_linked_fields_hold_the_same_value():
    a, b = station("qc1"), station("qc2")
    ra = form_record(lot="L", roll="R1")
    same, other = form_record(lot="L", parent="R1"), form_record(lot="L", parent="R2")
    PUBLISHED.update({a.id: [ra], b.id: [same, other]})
    form_link(a, b, ("roll", "parent"))
    graph = trace(Session([a, b], [], []), lot="L")
    assert edges(graph) == [(ra["id"], same["id"])]
    # Every record of the lot is still a node, joined or not, and the form the link leads to comes after the other.
    assert {n["record"]["id"]: n["depth"] for n in graph["nodes"]} == {ra["id"]: 0, same["id"]: 1, other["id"]: 1}
    # What the links compare is not part of the answer.
    assert all("values" not in n["record"] for n in graph["nodes"])


def test_an_empty_value_joins_nothing_even_when_both_sides_are_empty():
    a, b = station("qc1"), station("qc2")
    PUBLISHED.update({a.id: [form_record(roll=None), form_record(roll="")], b.id: [form_record(parent=None), form_record(parent="")]})
    form_link(a, b, ("roll", "parent"))
    assert trace(Session([a, b], [], []))["edges"] == []


def test_every_pair_of_fields_of_a_link_must_be_equal():
    a, b = station("qc1"), station("qc2")
    ra = form_record(roll="R1", shift=1)
    both, one = form_record(parent="R1", shift=1), form_record(parent="R1", shift=2)
    PUBLISHED.update({a.id: [ra], b.id: [both, one]})
    form_link(a, b, ("roll", "parent"), ("shift", "shift"))
    assert edges(trace(Session([a, b], [], []))) == [(ra["id"], both["id"])]


def test_a_form_link_is_followed_in_its_own_direction_and_flow_only():
    a, b = station("qc1"), station("qc2")
    ra, rb = form_record(roll="R1"), form_record(parent="R1")
    PUBLISHED.update({a.id: [ra], b.id: [rb]})
    form_link(a, b, ("roll", "parent"), flow="repair")
    assert trace(Session([a, b], [], []))["edges"] == []
    assert edges(trace(Session([a, b], [], []), flow="repair")) == [(ra["id"], rb["id"])]


def test_without_any_form_link_the_trace_is_what_it_was():
    # A system without station-data-link-kit has no links between forms: nodes, and the edges of StationLink only.
    a, b = station("qc1"), station("qc2")
    ra, rb = form_record(roll="R1"), form_record(parent="R1")
    PUBLISHED.update({a.id: [ra], b.id: [rb]})
    assert trace(Session([a, b], [], []))["edges"] == []
    assert edges(trace(Session([a, b], [], [link(a, b)]))) == [(ra["id"], rb["id"])]


def test_a_station_link_still_joins_every_record_whatever_a_form_link_between_the_same_two_says():
    a, b = station("qc1"), station("qc2")
    ra, rb = form_record(roll="R1"), form_record(parent="R2")
    PUBLISHED.update({a.id: [ra], b.id: [rb]})
    form_link(a, b, ("roll", "parent"))
    assert edges(trace(Session([a, b], [], [link(a, b)]))) == [(ra["id"], rb["id"])]


def test_a_record_of_the_older_table_is_never_joined_by_a_form_link():
    # Links between forms compare fields of published forms; a record of the older table has none of them.
    a, b = station("p1"), station("qc")
    old, new = record(a), form_record(parent="R1")
    PUBLISHED[b.id] = [new]
    form_link(a, b, ("roll", "parent"))
    assert trace(Session([a, b], [old], []))["edges"] == []


# ── what the review of 2026-12-09 asked for ───────────────────────────────────────────────────────────────────────────

def chain(length, per_station, value):
    """Forms linked one after the other (roll equals parent), `per_station` records of the lot in each; value(form
    number, record number) is what a record holds in both fields. Returns (stations, records by station)."""
    stations = [station(f"f{n}") for n in range(length)]
    records = [[form_record(roll=value(n, i), parent=value(n, i)) for i in range(per_station)] for n in range(length)]
    PUBLISHED.update({st.id: recs for st, recs in zip(stations, records)})
    for a, b in zip(stations, stations[1:]):
        form_link(a, b, ("roll", "parent"))
    return stations, records


def test_setting_up_links_between_forms_never_makes_a_record_of_the_lot_disappear():
    # Why: without links, seven forms holding the lot answer seven nodes. With the forms linked one after the other the
    # walk used to stop at its depth limit and the seventh record was gone from the answer: adding a link, which is
    # meant to add lines between the records found, hid one of them. A person tracing the lot would take the last
    # station for one the lot never reached.
    stations, records = chain(7, 1, lambda n, i: "R")
    without = trace(Session(stations, [], []), flow="another-flow")     # the same records, no link in this flow
    graph = trace(Session(stations, [], []))
    assert [n["key"] for n in graph["nodes"]] == [n["key"] for n in without["nodes"]]
    assert len(graph["nodes"]) == 7
    assert sorted(edges(graph)) == sorted((records[n][0]["id"], records[n + 1][0]["id"]) for n in range(6))
    # Each form sits one step after the one its link comes from, past the limit of the older walk too.
    assert [n["depth"] for n in graph["nodes"]] == list(range(7))
    assert {n["depth"] for n in without["nodes"]} == {0}


def test_a_chain_of_links_no_record_matches_still_answers_every_record_and_no_edge():
    stations, records = chain(7, 2, lambda n, i: f"R{n}-{i}")           # no value is held twice
    graph = trace(Session(stations, [], []))
    assert sorted(n["record"]["id"] for n in graph["nodes"]) == sorted(r["id"] for recs in records for r in recs)
    assert graph["edges"] == []


def test_the_work_grows_with_the_records_not_with_records_times_records(monkeypatch):
    # Why: three forms linked one after the other with N records of the lot each used to cost N times N comparisons
    # per pair, repeated for every record before (a million for N = 100, a thousand million for N = 1000), on the one
    # event loop every other request waits for. Each record is now read once per link and looked up by value.
    per_station = 60
    stations, records = chain(3, per_station, lambda n, i: f"R{i}" if i < 2 else f"only-{n}-{i}")   # two rolls match
    reads, real = [], query._rule_key

    def counted(rules, side, record):
        reads.append(side)
        return real(rules, side, record)
    monkeypatch.setattr(query, "_rule_key", counted)
    graph = trace(Session(stations, [], []))
    assert len(graph["nodes"]) == 3 * per_station
    assert len(graph["edges"]) == 2 * 2                                 # two rolls, across two links
    # Two pairs of forms, each record of either side read once: 4 N. Far below N times N.
    assert len(reads) == 4 * per_station
    assert len(reads) < per_station * per_station


def test_many_records_along_station_links_are_walked_once_per_station(monkeypatch):
    # The older walk went down the rest of the chain again for every record. The answer is the same; the walk is not
    # repeated. Counted by how often the records of the last station are asked for.
    stations = [station(f"p{n}") for n in range(3)]
    records = [record(st, order=i) for st in stations for i in range(30)]
    asked = []

    class Counting(dict):
        def get(self, key, default=None):
            asked.append(key)
            return super().get(key, default)

    real = query._lot_records

    async def counting(*args):
        return Counting(await real(*args))
    monkeypatch.setattr(query, "_lot_records", counting)
    graph = trace(Session(stations, records, [link(stations[0], stations[1]), link(stations[1], stations[2])]))
    assert len(graph["nodes"]) == 90 and len(graph["edges"]) == 2 * 30 * 30
    # Per record of a station one look at the next station's records, plus one per station walked: about a hundred,
    # where walking again for every record asked some thousand times.
    assert len(asked) <= 4 * 90


def test_numbers_and_dates_are_joined_by_their_value():
    # A decimal read as 1.50 and one read as 1.5 are the same number; a date equals the same date and no other.
    a, b = station("qc1"), station("qc2")
    ra = form_record(width=Decimal("1.50"), made=date(2026, 12, 1))
    same = form_record(width=Decimal("1.5"), made=date(2026, 12, 1))
    other_day = form_record(width=Decimal("1.5"), made=date(2026, 12, 2))
    other_width = form_record(width=Decimal("1.51"), made=date(2026, 12, 1))
    zero_a, zero_b = form_record(width=Decimal("0"), made=date(2026, 12, 3)), form_record(width=Decimal("0"), made=date(2026, 12, 3))
    PUBLISHED.update({a.id: [ra, zero_a], b.id: [same, other_day, other_width, zero_b]})
    form_link(a, b, ("width", "width"), ("made", "made"))
    # Zero is a value, not an empty field: it joins.
    assert sorted(edges(trace(Session([a, b], [], [])))) == sorted([(ra["id"], same["id"]), (zero_a["id"], zero_b["id"])])


def test_an_empty_text_is_empty_for_the_trace_although_reading_across_a_link_would_match_it():
    # Pinned on purpose: the trace takes None and "" both for "nothing was entered". Reading across one link
    # (linked_records of station-data-link-kit) stops at None only; that older behaviour is left as it is.
    assert query._rule_key([{"from": "roll", "to": "parent"}], "from", {"roll": ""}) is None
    assert query._rule_key([{"from": "roll", "to": "parent"}], "from", {"roll": None}) is None
    assert query._rule_key([{"from": "roll", "to": "parent"}], "from", {}) is None
    assert query._rule_key([{"from": "roll", "to": "parent"}], "to", {"parent": 0}) == (0,)


def test_two_links_between_the_same_two_forms_each_join_by_their_own_fields():
    a, b = station("qc1"), station("qc2")
    ra = form_record(roll="R1", shift="S1")
    by_roll, by_shift, neither = form_record(parent="R1", shift="S9"), form_record(parent="R9", shift="S1"), form_record(parent="R9", shift="S9")
    PUBLISHED.update({a.id: [ra], b.id: [by_roll, by_shift, neither]})
    form_link(a, b, ("roll", "parent"))
    form_link(a, b, ("shift", "shift"))
    assert sorted(edges(trace(Session([a, b], [], [])))) == sorted([(ra["id"], by_roll["id"]), (ra["id"], by_shift["id"])])
