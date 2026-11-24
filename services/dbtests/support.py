"""Shared setup of the database tests: a real PostgreSQL, the tables of the assembled backend, a fresh tenant per test.

Nothing here stands in for the database. Tests do not clean up after themselves; each one works in a tenant and with
forms of its own, so they do not see each other's rows and can run in any order.
"""
import os
import secrets
import unittest
import uuid

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.models  # noqa: F401  registers every table of the assembled backend
from app.core.database import Base
from app.form_data import entry
from app.form_data import publish as publishing
from app.form_data.tables import TableCache
from app.models.core.tenant import Tenant
from app.models.station import Station, StationSchema

_tables_created = False


def F(key, kind="string"):
    """One field of a form definition, in the single format the new model keeps (contract 7.1)."""
    return {"fieldKey": key, "type": kind, "label": key, "sourceName": key}


class DbCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        global _tables_created
        # No pool: every test has its own event loop, and a pooled connection belongs to the loop that opened it.
        self.engine = create_async_engine(os.environ["DATABASE_URL"], poolclass=NullPool)
        self.addAsyncCleanup(self.engine.dispose)
        self.Session = async_sessionmaker(self.engine, expire_on_commit=False, autoflush=False)
        if not _tables_created:
            async with self.engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            _tables_created = True
        self.tenant_id = await self.new_tenant()
        self.cache = TableCache()

    async def new_tenant(self):
        name = "t-" + secrets.token_hex(6)
        async with self.Session() as db:
            tenant = Tenant(id=uuid.uuid4(), name=name, code=name, is_active=True, is_default=False)
            db.add(tenant)
            await db.commit()
            return tenant.id

    async def draft(self, fields, *, items=None, unique=(), station_id=None, tenant_id=None, code=None):
        """A draft version, of a new form unless station_id is given. Returns (station_id, schema_id)."""
        async with self.Session() as db:
            if station_id is None:
                station = Station(id=uuid.uuid4(), tenant_id=tenant_id or self.tenant_id,
                                  code=code or secrets.token_hex(5), name="form", has_items=items is not None)
                db.add(station)
                await db.flush()
                station_id = station.id
            latest = await db.scalar(select(func.max(StationSchema.version)).where(StationSchema.station_id == station_id))
            schema = StationSchema(id=uuid.uuid4(), station_id=station_id, version=(latest or 0) + 1, status="draft",
                                   is_active=False, record_fields=fields, item_fields=items, unique_key_fields=list(unique))
            db.add(schema)
            await db.commit()
            return station_id, schema.id

    async def publish(self, schema_id, *, tenant_id=None, **options):
        async with self.Session() as db:
            return await publishing.publish(db, tenant_id=tenant_id or self.tenant_id, schema_id=schema_id, **options)

    async def form(self, fields, **options):
        """A published form. Returns its station id."""
        station_id, schema_id = await self.draft(fields, **options)
        await self.publish(schema_id)
        return station_id

    def access(self, *scopes, all_scopes=False, tenant_id=None):
        return entry.Access(tenant_id or self.tenant_id, frozenset(scopes), all_scopes)

    async def do(self, function, *args, **options):
        """Call one function of the common data entry in a transaction of its own, with this test's table cache."""
        options.setdefault("cache", self.cache)
        async with self.Session() as db:
            result = await function(db, *args, **options)
            await db.commit()
            return result

    async def sql(self, query, **parameters):
        async with self.engine.connect() as connection:
            return (await connection.execute(text(query), parameters)).all()

    async def schema_states(self, station_id):
        return {row.version: (row.status, row.is_active) for row in await self.sql(
            "select version, status, is_active from station_schemas where station_id = :id", id=station_id)}

    async def columns(self, table):
        return {row.column_name: (row.data_type, row.is_nullable) for row in await self.sql(
            "select column_name, data_type, is_nullable from information_schema.columns "
            "where table_schema = 'public' and table_name = :name", name=table)}

    async def table_exists(self, table):
        return (await self.sql("select to_regclass(:name) is not null as there", name="public." + table))[0].there
