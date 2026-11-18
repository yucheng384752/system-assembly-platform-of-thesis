"""The Kits' schema revisions follow the rules an upgrade relies on (D213). Standard library only, no database.

Why it matters: an upgrade on site runs these files against a database that holds a customer's data. A Kit that
declares a table but ships no revisions is installed and then never upgraded; a revision filed under the wrong Kit or
doing more than adding is refused on site, in the middle of an upgrade. Both are cheaper to find here.

That the revisions produce exactly the tables the models declare needs a database: services/dbtests/test_schema_versions.py.
"""
import ast
import importlib.util
import re
import tempfile
import unittest
from pathlib import Path

KITS = Path(__file__).resolve().parents[2]
RUNNER = KITS / "platform-core-kit/src/backend/app/schema_migrations/runner.py"


def load_runner():
    spec = importlib.util.spec_from_file_location("schema_runner_under_test", RUNNER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def assignments(path):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    return {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
            if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)}


def kits_with_tables():
    found = set()
    for path in KITS.glob("*/src/backend/app/models/**/*.py"):
        if re.search(r"^\s*__tablename__\s*=", path.read_text(encoding="utf-8-sig"), re.M):
            found.add(path.relative_to(KITS).parts[0])
    return found


def revision_directories():
    return {path.relative_to(KITS).parts[0]: path for path in KITS.glob("*/src/backend/app/schema_migrations/*/")
            if path.is_dir() and any(path.glob("[0-9]*.py"))}


class RevisionFilesTests(unittest.TestCase):
    def test_every_kit_that_declares_tables_ships_revisions_and_no_other_kit_does(self):
        self.assertEqual(set(revision_directories()), kits_with_tables())

    def test_each_kit_is_one_chain_labelled_with_its_id(self):
        for kit, directory in sorted(revision_directories().items()):
            module = kit.replace("-", "_")
            with self.subTest(kit=kit):
                self.assertEqual(directory.name, module)
                files = sorted(directory.glob("[0-9]*.py"))
                previous = None
                for number, path in enumerate(files, start=1):
                    values = assignments(path)
                    self.assertTrue(path.name.startswith(f"{number:04d}_"), path.name)
                    self.assertEqual(values["revision"], f"{module}_{number:04d}")
                    self.assertEqual(values["down_revision"], previous)
                    self.assertEqual(values["branch_labels"], (kit,) if previous is None else None)
                    for other in values["depends_on"] or ():
                        self.assertFalse(other.startswith(module + "_"), "a Kit orders its own revisions with down_revision")
                    previous = values["revision"]

    def test_no_committed_revision_does_more_than_add(self):
        runner = load_runner()
        for kit, directory in sorted(revision_directories().items()):
            with self.subTest(kit=kit):
                self.assertEqual(runner.violations(directory.parent), [])


class AdditionsOnlyTests(unittest.TestCase):
    """The rule itself, on files written here."""

    def found(self, body):
        runner = load_runner()
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "demo_kit"
            directory.mkdir()
            (directory / "0001_x.py").write_text("from alembic import op\nimport sqlalchemy as sa\n\n\ndef upgrade():\n" + body, encoding="utf-8")
            return runner.violations(Path(root))

    def test_what_is_allowed(self):
        self.assertEqual(self.found(
            "    op.create_table('t', sa.Column('id', sa.Integer(), nullable=False))\n"
            "    op.create_index(op.f('ix_t_id'), 't', ['id'])\n"
            "    op.add_column('t', sa.Column('note', sa.String(5), nullable=True))\n"
            "    op.add_column('t', sa.Column('plain', sa.String(5)))\n"
            "    op.add_column('t', sa.Column('state', sa.String(5), nullable=False, server_default='new'))\n"), [])

    def test_what_is_refused(self):
        for body, named in (
                ("    op.drop_table('t')\n", "op.drop_table"),
                ("    op.drop_column('t', 'c')\n", "op.drop_column"),
                ("    op.alter_column('t', 'c', nullable=False)\n", "op.alter_column"),
                ("    op.rename_table('t', 'u')\n", "op.rename_table"),
                ("    op.drop_index('ix')\n", "op.drop_index"),
                ("    op.create_foreign_key('fk', 't', 'u', ['a'], ['b'])\n", "op.create_foreign_key"),
                ("    op.execute('delete from t')\n", "op.execute"),
                ("    run = op.execute\n    run('delete from t')\n", "op.execute"),
                ("    op.get_bind().exec_driver_sql('delete from t')\n", "op.get_bind"),
                ("    with op.batch_alter_table('t') as batch:\n        batch.drop_column('c')\n", "op.batch_alter_table"),
                ("    op.add_column('t', sa.Column('must', sa.String(5), nullable=False))\n", "existing rows cannot satisfy"),
                ("    column = sa.Column('must', sa.String(5), nullable=False)\n    op.add_column('t', column)\n", "existing rows cannot satisfy")):
            with self.subTest(body=body):
                found = self.found(body)
                self.assertTrue(any(named in item for item in found), found)
                self.assertTrue(all(item.startswith("demo_kit/0001_x.py: ") for item in found), found)

    def test_a_file_without_an_upgrade_is_named(self):
        runner = load_runner()
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "demo_kit"
            directory.mkdir()
            (directory / "0001_x.py").write_text("revision = 'demo_kit_0001'\n", encoding="utf-8")
            self.assertEqual(runner.violations(Path(root)), ["demo_kit/0001_x.py: no upgrade()"])


if __name__ == "__main__":
    unittest.main()
