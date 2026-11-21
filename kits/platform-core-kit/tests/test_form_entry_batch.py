"""platform-core-kit: insert_records, the batch write of the common data entry (D216), without a database.

Why it matters: an upload of a file is written by this one call. A file is written whole or not at all and every row
that cannot be written is named (D209 decision 7), so a person who corrects the file and sends it again never ends up
with half of it stored twice. And the work must not grow with the size of the table: an upload that read each record
back after writing it took longer for every record already stored (57.5 s for 20 000 rows), so the batch write looks
the keys up once per batch and never reads back.

The statements are counted on a stand-in session here; what PostgreSQL does with them is tested in services/dbtests.
"""
import asyncio
import uuid

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.sql import Insert, Select

from app.form_data import entry
from app.form_data.definition import Conflict, FieldSpec, Rejected
from app.form_data.tables import FormMapping, build

TENANT = uuid.uuid4()
RECORD = {"lot": {"column": "f_lot", "type": "string"}, "qty": {"column": "f_qty", "type": "integer"}}
ITEMS = {"width": {"column": "f_width", "type": "decimal"}}


def mapping(items=False, unique=("lot",)):
    columns = {"record": RECORD, "items": ITEMS if items else None, "unique": list(unique)}
    record, item_table = build("form_test", "form_test_items" if items else None, columns)
    return FormMapping(station_id=uuid.uuid4(), stamp=1, record=record, items=item_table,
                       record_fields={key: FieldSpec(key, spec["type"]) for key, spec in RECORD.items()},
                       item_fields={key: FieldSpec(key, spec["type"]) for key, spec in ITEMS.items()} if items else None,
                       unique=tuple(unique), schema_version_id=uuid.uuid4())


class Cache:
    def __init__(self, form):
        self.form = form

    async def mapping(self, db, tenant_id, station_id):
        return self.form


class Session:
    """Records every statement. A key lookup answers with the stored keys it is asked about; an insert can be made
    to fail as a unique index would when another writer got there first."""

    def __init__(self, stored=(), lose_race=False):
        self.stored, self.lose_race = set(stored), lose_race
        self.lookups, self.inserts = [], []

    async def execute(self, statement, parameters=None):
        if isinstance(statement, Select):
            asked = statement.compile().params
            wanted = {value for values in asked.values() for value in (values if isinstance(values, list) else [values])}
            self.lookups.append(statement)
            return [(key,) for key in self.stored if key in wanted]
        assert isinstance(statement, Insert), statement
        if self.lose_race:
            raise IntegrityError("insert", {}, Exception("duplicate key"))
        self.inserts.append((statement.table.name, parameters))

    def begin_nested(self):
        session = self

        class Savepoint:
            async def __aenter__(self):
                return session

            async def __aexit__(self, *exc):
                return False
        return Savepoint()


def write(db, records, form=None, access=None, **options):
    access = access or entry.Access(TENANT, frozenset({"line-a"}))
    return asyncio.run(entry.insert_records(db, access, uuid.uuid4(), records, cache=Cache(form or mapping()), **options))


def lots(*names):
    return [{"values": {"lot": name, "qty": "1"}} for name in names]


def test_a_large_file_is_written_in_a_few_statements_and_never_read_back():
    db = Session()
    assert write(db, lots(*("L%05d" % n for n in range(2500)))) == {}
    # One key lookup and one insert per 1000 records: the count does not depend on the rows already in the table.
    assert (len(db.lookups), [len(rows) for _, rows in db.inserts]) == (3, [1000, 1000, 500])
    first = db.inserts[0][1][0]
    assert (first["f_lot"], first["f_qty"], first["tenant_id"], first["scope_code"]) == ("L00000", 1, TENANT, "line-a")


def test_every_record_that_cannot_be_written_is_named_and_nothing_is_written():
    db = Session(stored={"TAKEN"})
    found = write(db, [*lots("A1"), {"values": {"lot": "A2", "qty": "many"}}, *lots("A1", "TAKEN", "A3")])
    # Index 1: a value that does not fit. Index 2: a key an earlier row of the same file holds (the first one wins,
    # as when the rows were written one after another). Index 3: a key already stored.
    assert sorted(found) == [1, 2, 3]
    assert (type(found[1]), type(found[2]), type(found[3])) == (Rejected, Conflict, Conflict)
    assert "qty" in str(found[1])
    assert db.inserts == []  # all or nothing: the good rows are not written either


def test_a_key_is_compared_as_the_column_stores_it():
    # "07" and "7" are one integer key: the second is refused, as the unique index would refuse it.
    found = write(Session(), [{"values": {"lot": "x", "qty": "07"}}, {"values": {"lot": "y", "qty": "7"}}],
                  form=mapping(unique=("qty",)))
    assert list(found) == [1] and isinstance(found[1], Conflict)


def test_a_record_with_an_empty_key_part_is_not_held_to_the_key():
    db = Session()
    assert write(db, [{"values": {"qty": "1"}}, {"values": {"qty": "2"}}]) == {}
    assert db.lookups == [] and len(db.inserts[0][1]) == 2


def test_without_a_clear_scope_every_record_is_refused():
    db = Session()
    found = write(db, lots("S1", "S2"), access=entry.Access(TENANT, frozenset({"line-a", "line-b"})))
    assert sorted(found) == [0, 1] and all(isinstance(problem, Rejected) for problem in found.values())
    assert db.inserts == []


def test_items_are_written_with_their_records_in_the_same_batches():
    db = Session()
    records = [{"values": {"lot": "I%d" % n}, "items": [{"values": {"width": "1.5"}}, {"values": {}}]} for n in range(3)]
    assert write(db, records, form=mapping(items=True)) == {}
    assert [(table, len(rows)) for table, rows in db.inserts] == [("form_test", 3), ("form_test_items", 6)]
    owners = {row["record_id"] for row in db.inserts[1][1]}
    assert owners == {row["id"] for row in db.inserts[0][1]}


def test_a_key_taken_by_another_writer_after_the_lookup_refuses_the_whole_call():
    with pytest.raises(Conflict) as lost:
        write(Session(lose_race=True), lots("R1", "R2"))
    assert str(lost.value) == entry.RACE
