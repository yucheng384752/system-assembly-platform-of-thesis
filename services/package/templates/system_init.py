"""Explicit schema/tenant creation of a first installation, or (argument `upgrade`) the schema step of an upgrade (D213).

A first installation creates the tables from the models and marks the database as being at the newest schema
version of every Kit. An upgrade runs the revisions the database has not had instead; it never creates tables from
the models, because the revisions create the new ones themselves. Everything after the tables is the same.
"""
import asyncio
import json
import os
import sys
from uuid import UUID

from app.secret_files import load_secret_files


REASON_MARK = "SYSTEM_INIT_REASON "


def report_reason(kind, reason):
    """One line on stdout that says why the initialization stops, for the installation engine to show (D232).

    The engine throws away everything this process prints, because it can hold credentials; this line is the one thing
    it reads. So only a message written for the person at the site goes through here (the forms that cannot be
    published, by name and code, and why), never an exception of the database or of the system itself.
    """
    print(REASON_MARK + json.dumps({"version": 1, "kind": kind, "reason": str(reason)}, sort_keys=True), flush=True)


async def versions():
    """Prints, as one JSON line, the schema versions the database is at and the ones this package carries. Changes nothing."""
    load_secret_files()
    from app.core import database
    from app.schema_migrations import runner

    await database.init_db()
    try:
        async with database.engine.connect() as connection:
            current = await connection.run_sync(runner.current)
    finally:
        await database.close_db()
    print(json.dumps({"current": current, "heads": runner.heads()}, sort_keys=True))


async def initialize(upgrade=False):
    load_secret_files()
    for name in ("DATABASE_URL", "SECRET_KEY", "DEFAULT_TENANT_ID", "SYSTEM_ID"):
        if not os.environ.get(name, "").strip():
            raise RuntimeError(f"Required environment variable is missing: {name}")
    tenant_id = UUID(os.environ["DEFAULT_TENANT_ID"])
    system_id = os.environ["SYSTEM_ID"]
    if len(system_id) > 50:
        raise ValueError("SYSTEM_ID must contain at most 50 characters")
    from sqlalchemy import text
    from app.core import database, monitoring
    import app.models
    from app.models.core.tenant import Tenant

    await database.init_db()
    try:
        async with database.engine.begin() as connection:
            # Serialize concurrent first installs; all DDL and tenant creation commit together.
            await connection.execute(text("SELECT pg_advisory_xact_lock(12720261025)"))
            from app.schema_migrations import runner
            if upgrade:
                await connection.run_sync(runner.upgrade)
            else:
                await connection.run_sync(database.Base.metadata.create_all)
                await connection.run_sync(runner.stamp)
            # logs-ops keeps system_logs as plain DDL (no ORM model), so create_all does not see it.
            if hasattr(monitoring, "_DDL_PG"):
                await connection.execute(text(monitoring._DDL_PG))
            existing = await connection.scalar(Tenant.__table__.select().with_only_columns(Tenant.id).where(Tenant.id == tenant_id))
            if existing is None:
                await connection.execute(Tenant.__table__.insert().values(
                    id=tenant_id, name=system_id, code=system_id, is_active=True, is_default=True))
            # Forms listed in LEGACY_TABLE_CODES_CSV (the P1/P2/P3 compatibility layer) import into their own record
            # tables. Import jobs look the form up in table_registry, so without these rows every such import is refused.
            from app.models.core.schema_registry import TableRegistry
            registry = TableRegistry.__table__
            for code in sorted({item.strip() for item in os.environ.get("LEGACY_TABLE_CODES_CSV", "").split(",") if item.strip()}):
                if await connection.scalar(registry.select().with_only_columns(registry.c.id).where(registry.c.table_code == code)) is None:
                    await connection.execute(registry.insert().values(table_code=code, display_name=code))
        # Forms that ship with the selected Kits are published by the same service as any other form, after the
        # tables above exist (contract 3.3). Running the installation again publishes nothing twice.
        from app.form_data.bundled import publish_bundled
        from app.form_data.definition import Rejected
        from app.form_data.delivered import check_overlap, publish_delivered
        from app.form_data.publish import Busy
        try:
            # Before any form is published: a delivered form may not share a code with a form a Kit ships with (D229).
            check_overlap()
            await publish_bundled(database.get_db_context, tenant_id)
            # Forms of the Composer flow document the system was delivered with (D229), after the Kits' own forms, in
            # one transaction. A form changed on site is never overwritten: a conflict fails the installation and
            # names the forms.
            await publish_delivered(database.get_db_context, tenant_id)
        except (Rejected, Busy) as error:
            # These two are written for a person and name forms only; the installation still fails (D232).
            report_reason("forms", error)
            raise
    finally:
        await database.close_db()
@@FACTORY_INIT@@

if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["upgrade"], ["versions"]):
        raise SystemExit("usage: python -m app.system_init [upgrade | versions]")
    if sys.argv[1:] == ["versions"]:
        asyncio.run(versions())
    else:
        asyncio.run(initialize(upgrade=sys.argv[1:] == ["upgrade"]))
