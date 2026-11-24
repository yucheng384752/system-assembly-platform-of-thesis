"""The physical tables of published forms as SQLAlchemy Core tables, built from form_tables.columns.

No Python class is generated per form (contract 3.2). Each process keeps what it built and, before every access,
compares the version stamp of form_tables; a publish in any process raises the stamp, so the others rebuild.
"""
from dataclasses import dataclass

from sqlalchemy import BigInteger, Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, MetaData, Numeric, Table, Text, func, select, text
from sqlalchemy.dialects.postgresql import JSONB, UUID

from .definition import FieldSpec, NotFound, column_name, read_definition

SQL_TYPES = {"string": Text, "integer": BigInteger, "decimal": Numeric, "date": Date,
             "datetime": lambda: DateTime(timezone=True), "boolean": Boolean}


def build(record_table, item_table, columns):
    """(record Table, item Table or None) in a MetaData of their own, never the application's."""
    metadata = MetaData()

    def fields(part):
        return [Column(spec["column"], SQL_TYPES[spec["type"]](), nullable=True) for spec in columns[part].values()]

    record = Table(
        record_table, metadata,
        Column("id", UUID(as_uuid=True), primary_key=True),
        Column("tenant_id", UUID(as_uuid=True), nullable=False),
        Column("scope_code", Text, nullable=True),
        Column("schema_version_id", UUID(as_uuid=True), nullable=False),
        Column("extras", JSONB, nullable=False, server_default=text("'{}'::jsonb")),
        Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
        Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
        *fields("record"))
    Index(record_table + "_ix1", record.c.tenant_id, record.c.scope_code)
    if columns["unique"]:
        # Unique inside the tenant, whatever the scope (D209 decision 7). PostgreSQL does not hold rows with an
        # empty key part to it, which is the rule of contract 7.2.
        Index(record_table + "_uq1", record.c.tenant_id,
              *(record.c[columns["record"][key]["column"]] for key in columns["unique"]), unique=True)
    items = None
    if item_table:
        items = Table(
            item_table, metadata,
            Column("id", UUID(as_uuid=True), primary_key=True),
            Column("record_id", UUID(as_uuid=True), ForeignKey(record.c.id, ondelete="CASCADE"), nullable=False),
            Column("row_no", Integer, nullable=False),
            Column("tenant_id", UUID(as_uuid=True), nullable=False),
            Column("scope_code", Text, nullable=True),
            Column("extras", JSONB, nullable=False, server_default=text("'{}'::jsonb")),
            *fields("items"))
        Index(item_table + "_uq1", items.c.record_id, items.c.row_no, unique=True)
    return record, items


def new_columns(definition):
    """form_tables.columns for a first publish."""
    def part(specs):
        return {spec.key: {"column": column_name(spec.key), "type": spec.type} for spec in specs}
    return {"record": part(definition.record), "items": part(definition.items) if definition.items is not None else None,
            "unique": list(definition.unique)}


@dataclass(frozen=True)
class FormMapping:
    station_id: object
    stamp: int
    record: Table
    items: Table | None
    # fieldKey -> FieldSpec, every field the table has ever had, with the label, limits, options and switch of the
    # published version (contract 13.3): a write is held to the version it is written under.
    record_fields: dict
    item_fields: dict | None
    unique: tuple
    schema_version_id: object  # the published version; new records carry it
    required: frozenset = frozenset()  # the record fields the published version requires

    def column(self, key):
        return self.record.c[column_name(key)]

    def item_column(self, key):
        return self.items.c[column_name(key)]


class TableCache:
    def __init__(self):
        self._built = {}

    async def mapping(self, db, tenant_id, station_id):
        """The mapping of a published form of this tenant. NotFound when there is none: unknown form, another
        tenant's form and a form never published all look the same to the caller."""
        from app.models.core.form_table import FormTable
        from app.models.station import Station, StationSchema

        row = (await db.execute(
            select(FormTable.version, FormTable.record_table, FormTable.item_table, FormTable.columns)
            .join(Station, Station.id == FormTable.station_id)
            .where(FormTable.station_id == station_id, Station.tenant_id == tenant_id))).one_or_none()
        if row is None:
            self._built.pop(station_id, None)
            raise NotFound("找不到表單")
        built = self._built.get(station_id)
        if built is not None and built.stamp == row.version:
            return built
        # Read with the stamp above: a publish raises the stamp, so the limits of a new version are never served from
        # what was built for the one before.
        current = (await db.execute(select(StationSchema.id, StationSchema.record_fields, StationSchema.item_fields,
                                           StationSchema.unique_key_fields).where(
            StationSchema.station_id == station_id, StationSchema.status == "published"))).one_or_none()
        if current is None:
            raise NotFound("找不到表單")
        record, items = build(row.record_table, row.item_table, row.columns)
        definition = read_definition(current.record_fields, current.item_fields, current.unique_key_fields)
        published = {"record": {spec.key: spec for spec in definition.record},
                     "items": {spec.key: spec for spec in definition.items or ()}}

        def specs(part):
            # A field the table has and the version does not name keeps its bare type (D209 never drops a column).
            return {key: published[part].get(key) or FieldSpec(key, spec["type"]) for key, spec in row.columns[part].items()}

        built = FormMapping(station_id=station_id, stamp=row.version, record=record, items=items,
                            record_fields=specs("record"),
                            item_fields=specs("items") if row.columns["items"] is not None else None,
                            unique=tuple(row.columns["unique"]), schema_version_id=current.id,
                            required=frozenset(field["fieldKey"] for field in current.record_fields if field.get("required")))
        self._built[station_id] = built
        return built


CACHE = TableCache()
