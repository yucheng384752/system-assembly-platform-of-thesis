"""Schema versions of the Kits' tables (D213), on a real PostgreSQL.

Why it matters: a new installation creates its tables from the models, an upgrade runs revisions. If the two ever
disagree, a site that was upgraded has a different database from a site that was installed, and nothing notices
until a request fails there. And an upgrade that runs something it cannot undo by itself must not start at all.

Each test works in a PostgreSQL schema of its own, so the tables the other tests created are not in its way.
"""
import importlib.util
import os
import secrets
import shutil
import tempfile
import unittest
from pathlib import Path

from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

import app.models  # noqa: F401
from app.core.database import Base
from app import selfcheck
from app.schema_migrations import runner

FIRST = '''from alembic import op
import sqlalchemy as sa

revision = 'demo_kit_0001'
down_revision = None
branch_labels = ('demo-kit',)
depends_on = None


def upgrade() -> None:
    op.create_table('demo_things', sa.Column('id', sa.Integer(), primary_key=True), sa.Column('name', sa.String(20), nullable=False))
'''
SECOND = '''from alembic import op
import sqlalchemy as sa

revision = 'demo_kit_0002'
down_revision = 'demo_kit_0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    %s
'''
ADD_COLUMN = "op.add_column('demo_things', sa.Column('note', sa.String(50), nullable=True))"


class SchemaVersionCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine(os.environ["DATABASE_URL"], poolclass=NullPool)
        self.addAsyncCleanup(self.engine.dispose)
        self.schema = "sv_" + secrets.token_hex(6)
        async with self.engine.begin() as connection:
            await connection.execute(text(f'CREATE SCHEMA "{self.schema}"'))

    async def in_schema(self, work):
        """Runs work(sync connection) in one transaction that sees only this test's schema."""
        async with self.engine.begin() as connection:
            await connection.execute(text(f'SET LOCAL search_path TO "{self.schema}"'))
            return await connection.run_sync(work)

    def demo_root(self, second=None):
        root = Path(tempfile.mkdtemp(prefix="schema-versions-"))
        self.addCleanup(shutil.rmtree, root, True)
        shutil.copy(runner.ROOT / "env.py", root / "env.py")
        (root / "demo_kit").mkdir()
        (root / "demo_kit" / "0001_first.py").write_text(FIRST, encoding="utf-8")
        if second:
            (root / "demo_kit" / "0002_second.py").write_text(SECOND % second, encoding="utf-8")
        return root


class RevisionsAndModelsTests(SchemaVersionCase):
    async def test_the_revisions_run_from_nothing_leave_exactly_what_the_models_declare(self):
        def differences(connection):
            runner.run_all(connection)
            context = MigrationContext.configure(connection, opts={"compare_type": True, "version_table": runner.VERSION_TABLE})
            return compare_metadata(context, Base.metadata)

        found = await self.in_schema(differences)
        self.assertEqual(found, [], "a model was changed without a revision (services/package/schema_revision.py writes it)")

    async def test_every_table_of_the_models_belongs_to_a_kit_that_has_revisions(self):
        # A Kit that declares tables but ships no revisions would be created by an installation and never upgraded.
        def tables(connection):
            runner.run_all(connection)
            return {row[0] for row in connection.execute(text("select tablename from pg_tables where schemaname = current_schema()"))}

        self.assertEqual(set(Base.metadata.tables) - await self.in_schema(tables), set())

    async def test_a_new_installation_is_stamped_at_every_head_and_stamping_again_changes_nothing(self):
        def install(connection):
            Base.metadata.create_all(connection)
            runner.stamp(connection)
            first = runner.current(connection)
            runner.stamp(connection)
            return first, runner.current(connection)

        first, second = await self.in_schema(install)
        self.assertEqual(first, runner.heads())
        self.assertEqual(second, first)
        self.assertGreaterEqual(set(first), {"platform-core-kit", "entry-permission-kit"})


class UpgradeTests(SchemaVersionCase):
    async def install_demo(self):
        root = self.demo_root()

        def install(connection):
            runner.run_all(connection, root)
            connection.execute(text("insert into demo_things (id, name) values (1, 'kept')"))

        await self.in_schema(install)

    async def test_an_upgrade_runs_only_what_the_database_has_not_had_and_keeps_the_rows(self):
        await self.install_demo()
        root = self.demo_root(ADD_COLUMN)
        before = await self.in_schema(lambda connection: runner.upgrade(connection, root))
        self.assertEqual(before, {"demo-kit": "demo_kit_0001"})
        rows = await self.in_schema(lambda connection: connection.execute(text("select id, name, note from demo_things")).all())
        self.assertEqual([tuple(row) for row in rows], [(1, "kept", None)])
        self.assertEqual(await self.in_schema(lambda connection: runner.current(connection, root)), {"demo-kit": "demo_kit_0002"})
        # Running it again has nothing to do.
        self.assertEqual(await self.in_schema(lambda connection: runner.upgrade(connection, root)), {"demo-kit": "demo_kit_0002"})

    async def test_a_database_that_was_never_stamped_is_refused(self):
        root = self.demo_root(ADD_COLUMN)

        def unversioned(connection):
            connection.execute(text("create table demo_things (id integer primary key, name varchar(20) not null)"))

        await self.in_schema(unversioned)
        with self.assertRaisesRegex(runner.SchemaVersionError, "no schema versions"):
            await self.in_schema(lambda connection: runner.upgrade(connection, root))

    async def test_the_installation_step_refuses_a_database_that_is_at_an_older_version(self):
        # Running the installation of a newer package on an installed system would mark it upgraded without upgrading it.
        await self.install_demo()
        root = self.demo_root(ADD_COLUMN)
        with self.assertRaisesRegex(runner.SchemaVersionError, "an upgrade, not an installation"):
            await self.in_schema(lambda connection: runner.stamp(connection, root))
        self.assertEqual(await self.in_schema(lambda connection: runner.current(connection, root)), {"demo-kit": "demo_kit_0001"})

    async def test_a_revision_that_does_more_than_add_stops_the_upgrade_before_anything_runs(self):
        await self.install_demo()
        for statement, named in (("op.drop_column('demo_things', 'name')", "op.drop_column"),
                                 ("op.alter_column('demo_things', 'name', new_column_name='title')", "op.alter_column"),
                                 ("op.execute('drop table demo_things')", "op.execute"),
                                 ("op.drop_table('demo_things')", "op.drop_table"),
                                 ("op.add_column('demo_things', sa.Column('must', sa.String(5), nullable=False))", "existing rows cannot satisfy"),
                                 (ADD_COLUMN + "\n    op.get_bind().exec_driver_sql('drop table demo_things')", "op.get_bind")):
            with self.subTest(statement=statement):
                root = self.demo_root(statement)
                with self.assertRaisesRegex(runner.SchemaVersionError, named.replace(".", r"\.")):
                    await self.in_schema(lambda connection: runner.upgrade(connection, root))
                columns = await self.in_schema(lambda connection: [row[0] for row in connection.execute(text(
                    "select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'demo_things' order by 1"))])
                self.assertEqual(columns, ["id", "name"])
                self.assertEqual(await self.in_schema(lambda connection: runner.current(connection, root)), {"demo-kit": "demo_kit_0001"})

    async def test_a_column_with_a_server_default_may_be_not_null(self):
        await self.install_demo()
        root = self.demo_root("op.add_column('demo_things', sa.Column('state', sa.String(5), nullable=False, server_default='new'))")
        await self.in_schema(lambda connection: runner.upgrade(connection, root))
        self.assertEqual(await self.in_schema(lambda connection: connection.execute(text("select state from demo_things")).scalar_one()), "new")

    async def test_a_database_at_a_revision_the_package_does_not_carry_is_refused(self):
        # Installing an older package over a newer database, or a package of another system.
        await self.install_demo()
        newer = self.demo_root(ADD_COLUMN)
        await self.in_schema(lambda connection: runner.upgrade(connection, newer))
        older = self.demo_root()
        with self.assertRaisesRegex(runner.SchemaVersionError, "does not carry"):
            await self.in_schema(lambda connection: runner.upgrade(connection, older))

    async def test_a_failing_revision_leaves_the_database_at_the_version_before(self):
        await self.install_demo()
        root = self.demo_root(ADD_COLUMN + "\n    op.create_index('ix_missing', 'demo_things', ['no_such_column'])")
        with self.assertRaises(Exception):
            await self.in_schema(lambda connection: runner.upgrade(connection, root))
        columns = await self.in_schema(lambda connection: [row[0] for row in connection.execute(text(
            "select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'demo_things' order by 1"))])
        self.assertEqual(columns, ["id", "name"])
        self.assertEqual(await self.in_schema(lambda connection: runner.current(connection, root)), {"demo-kit": "demo_kit_0001"})


@unittest.skipIf(importlib.util.find_spec("app.models.form_link") is None, "the assembled system has no station-data-link-kit")
class FormLinkCreatedByUpgradeTests(SchemaVersionCase):
    """The real revision that adds form_links.created_by (D256), run over a database that stopped one revision before."""

    async def test_a_site_at_the_revision_before_keeps_its_links_and_they_count_as_the_sites_own(self):
        # Why: sites installed before D256 have links and no column that says who made them. The upgrade must add the
        # column without touching a row, and leave it empty there: an empty mark is "made at the site", which is what
        # every link of such a site is, so no later delivery removes one of them.
        import uuid
        from app.models.core.tenant import Tenant
        from app.models.station import Station

        older = Path(tempfile.mkdtemp(prefix="schema-versions-"))
        self.addCleanup(shutil.rmtree, older, True)
        shutil.copytree(runner.ROOT, older, dirs_exist_ok=True)
        added = list((older / "station_data_link_kit").glob("0004_*.py"))
        self.assertEqual(len(added), 1, "the revision that adds form_links.created_by")
        added[0].unlink()
        tenant, first, second, link = (uuid.uuid4() for _ in range(4))

        def install_older(connection):
            runner.run_all(connection, older)
            connection.execute(Tenant.__table__.insert().values(id=tenant, name="older", code="older-" + self.schema, is_active=True, is_default=False))
            for station, code in ((first, "a"), (second, "b")):
                connection.execute(Station.__table__.insert().values(id=station, tenant_id=tenant, code=code, name=code, has_items=False))
            connection.execute(text("insert into form_links (id, tenant_id, from_station_id, to_station_id, flow_code, rules, sort_order) "
                                    "values (:id, :t, :a, :b, 'default', cast(:r as jsonb), 0)"),
                               {"id": link, "t": tenant, "a": first, "b": second, "r": '[{"from": "lot", "to": "lot"}]'})
            return [row[0] for row in connection.execute(text(
                "select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'form_links'"))]

        self.assertNotIn("created_by", await self.in_schema(install_older))
        before = await self.in_schema(lambda connection: runner.upgrade(connection))
        self.assertEqual(before["station-data-link-kit"], "station_data_link_kit_0003")
        self.assertEqual((await self.in_schema(lambda connection: runner.current(connection)))["station-data-link-kit"], runner.heads()["station-data-link-kit"])
        rows = await self.in_schema(lambda connection: connection.execute(text("select id, flow_code, rules, sort_order, created_by from form_links")).all())
        self.assertEqual([tuple(row) for row in rows], [(link, "default", [{"from": "lot", "to": "lot"}], 0, None)])

        def differences(connection):
            context = MigrationContext.configure(connection, opts={"compare_type": True, "version_table": runner.VERSION_TABLE})
            return compare_metadata(context, Base.metadata)
        self.assertEqual(await self.in_schema(differences), [], "the upgraded database is what the models declare")


class SelfCheckSchemaTests(SchemaVersionCase):
    """What the running system reads about its own database (the on-site self-check, D182 and D213)."""

    class Database:
        Base = Base

        def __init__(self, engine):
            self.engine = engine

    async def read(self):
        engine = create_async_engine(os.environ["DATABASE_URL"], poolclass=NullPool,
                                     connect_args={"server_settings": {"search_path": self.schema}})
        self.addAsyncCleanup(engine.dispose)
        return await selfcheck.collect_schema(self.Database(engine))

    async def findings(self):
        columns, versions = await self.read()
        declared = {name: "" for name in Base.metadata.tables}
        return selfcheck.database_findings(True, set(columns), declared, True, {}, columns=columns, versions=versions)

    async def install(self):
        def work(connection):
            Base.metadata.create_all(connection)
            runner.stamp(connection)

        await self.in_schema(work)

    async def test_a_newly_installed_database_has_nothing_to_report(self):
        await self.install()
        columns, versions = await self.read()
        self.assertEqual(set(columns), set(Base.metadata.tables))
        self.assertEqual(versions, (runner.heads(), runner.heads()))
        self.assertEqual(await self.findings(), [])

    async def test_a_dropped_column_is_reported_by_table_and_name(self):
        await self.install()
        await self.in_schema(lambda connection: connection.execute(text("alter table tenants drop column name")))
        found = await self.findings()
        self.assertEqual([f["check"] for f in found], ["database-column-missing"])
        self.assertIn("「tenants」缺少欄位「name」", found[0]["reason"])

    async def test_tables_without_schema_versions_are_reported_for_every_kit_that_has_them(self):
        await self.in_schema(Base.metadata.create_all)
        found = await self.findings()
        self.assertEqual({f["check"] for f in found}, {"database-schema-version"})
        self.assertEqual({f["kit"] for f in found}, set(runner.heads()))

    async def test_a_database_that_cannot_be_reached_gives_nothing_rather_than_an_error(self):
        engine = create_async_engine("postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none", poolclass=NullPool)
        self.addAsyncCleanup(engine.dispose)
        self.assertEqual(await selfcheck.collect_schema(self.Database(engine)), (None, None))
