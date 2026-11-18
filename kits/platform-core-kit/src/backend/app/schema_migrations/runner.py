"""Schema versions of the Kits' tables (D213).

Every Kit that declares tables keeps its revisions in `app/schema_migrations/<kit_module>/`, as one Alembic branch
labelled with the Kit's id. All branches share one version table, so one database holds one head per selected Kit.

A new installation creates the tables from the models and is then stamped at every head; only an upgrade runs
revisions. A test keeps the two the same (the revisions, run from nothing, must leave what the models declare).

The first stage of upgrades only adds: a revision may create a table, add a column that existing rows can live with
(nullable or with a server default) and create an index. Anything else is refused before any revision runs.
"""
from __future__ import annotations

import ast
from pathlib import Path

VERSION_TABLE = "kit_schema_versions"
ROOT = Path(__file__).resolve().parent
ALLOWED_OPERATIONS = frozenset({"create_table", "add_column", "create_index", "f"})


class SchemaVersionError(Exception):
    """The revisions or the database are not in a state an installation or upgrade may proceed from."""


def kit_directories(root: Path = ROOT) -> list[Path]:
    return sorted(p for p in root.iterdir() if p.is_dir() and any(p.glob("[0-9]*.py")))


def _config(connection, root: Path = ROOT):
    from alembic.config import Config

    config = Config()
    config.set_main_option("script_location", str(root))
    config.set_main_option("version_path_separator", "newline")
    config.set_main_option("version_locations", "\n".join(str(p) for p in kit_directories(root)))
    config.attributes["connection"] = connection
    return config


def _script(root: Path = ROOT):
    from alembic.script import ScriptDirectory

    return ScriptDirectory.from_config(_config(None, root))


def _kit_of(script, revision_id: str) -> str:
    """The Kit a revision belongs to: the label of its branch."""
    try:
        revision = script.get_revision(revision_id)
    except Exception as error:  # Alembic raises its own errors for an identifier it has no file for
        raise SchemaVersionError(f"the database is at revision {revision_id}, which this package does not carry") from error
    labels = sorted(revision.branch_labels or ())
    if len(labels) != 1:
        raise SchemaVersionError(f"revision {revision_id} does not belong to exactly one Kit")
    return labels[0]


def heads(root: Path = ROOT) -> dict[str, str]:
    """Kit id -> the newest revision this package carries for it. Reads files only."""
    script = _script(root)
    return {_kit_of(script, head): head for head in script.get_heads()}


def current(connection, root: Path = ROOT) -> dict[str, str]:
    """Kit id -> the revision the database is at; empty when the database has never been stamped."""
    from alembic.runtime.migration import MigrationContext

    script = _script(root)
    context = MigrationContext.configure(connection, opts={"version_table": VERSION_TABLE})
    # The version table keeps only the revisions nothing else stands on: a revision another Kit's revision depends on
    # is implied by it and not listed. So everything below the listed ones is walked, and each Kit's newest is kept.
    applied, pending = {}, list(context.get_current_heads())
    while pending:
        identifier = pending.pop()
        if identifier in applied:
            continue
        kit = _kit_of(script, identifier)
        revision = script.get_revision(identifier)
        applied[identifier] = (kit, revision)
        for below in (revision.down_revision, revision.dependencies):
            pending += [below] if isinstance(below, str) else list(below or ())
    older = {revision.down_revision for _, revision in applied.values() if isinstance(revision.down_revision, str)}
    return {kit: identifier for identifier, (kit, _) in applied.items() if identifier not in older}


def _violations_in(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    upgrade = next((node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "upgrade"), None)
    if upgrade is None:
        return [f"{path.name}: no upgrade()"]
    found = []
    # Every use of `op.<name>`, called or not: raw SQL, the bind and batch mode are ways around the list of additions.
    for node in ast.walk(upgrade):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "op" and node.attr not in ALLOWED_OPERATIONS:
            found.append(f"{path.name}: op.{node.attr} is not an addition")
    for node in ast.walk(upgrade):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "op" and node.func.attr == "add_column"):
            column = node.args[1] if len(node.args) > 1 else None
            keywords = {k.arg: k.value for k in column.keywords} if isinstance(column, ast.Call) else {}
            nullable = keywords.get("nullable")
            not_null = isinstance(nullable, ast.Constant) and nullable.value is False
            if not isinstance(column, ast.Call) or (not_null and "server_default" not in keywords):
                found.append(f"{path.name}: op.add_column adds a column that existing rows cannot satisfy")
    return sorted(set(found))


def violations(root: Path = ROOT) -> list[str]:
    """Why this package's revisions cannot be run by a first-stage upgrade; empty when they can."""
    found = []
    for directory in kit_directories(root):
        for path in sorted(directory.glob("[0-9]*.py")):
            found += [f"{directory.name}/{item}" for item in _violations_in(path)]
    return found


def _refuse_violations(root: Path) -> None:
    found = violations(root)
    if found:
        raise SchemaVersionError("revisions that do more than add: " + "; ".join(found))


def stamp(connection, root: Path = ROOT) -> None:
    """Mark a database whose tables were just created from the models as being at every head.

    Running the installation again (it is repeatable) finds the versions already there and leaves them.
    """
    from alembic import command

    _refuse_violations(root)
    expected, found = heads(root), current(connection, root)
    if found == expected:
        return
    if found:
        raise SchemaVersionError("the database already has other schema versions; this is an upgrade, not an installation")
    command.stamp(_config(connection, root), "heads")


def upgrade(connection, root: Path = ROOT) -> dict[str, str]:
    """Run every revision the database has not had. Refuses a database that was never stamped. Returns the versions before."""
    from alembic import command

    _refuse_violations(root)
    before = current(connection, root)
    if not before:
        raise SchemaVersionError("the database has no schema versions; it was installed before upgrades were supported")
    command.upgrade(_config(connection, root), "heads")
    return before


def run_all(connection, root: Path = ROOT) -> None:
    """Every revision from nothing. For the test that compares the revisions with the models; never for an installation."""
    from alembic import command

    command.upgrade(_config(connection, root), "heads")
