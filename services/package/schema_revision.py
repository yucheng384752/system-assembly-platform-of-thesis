"""Writes the next schema revision of every Kit whose models differ from its revisions (D213).

Run inside the backend's Python against an EMPTY PostgreSQL database, with an assembled system that selects every
Kit whose revisions are wanted:

    PYTHONPATH=<assembled>/backend DATABASE_URL=postgresql+psycopg2://... \
        python schema_revision.py <assembled>/system-manifest.json <repository>/kits "<what changed>"

It runs the revisions that exist, compares the result with the models, and for each Kit that owns a difference
writes `kits/<kit>/src/backend/app/schema_migrations/<kit_module>/<nnnn>_<slug>.py`. A Kit without revisions gets
its first one (everything its models declare). The author reads and commits the files; nothing else is changed.
Only additions are written: a difference that is not one stops the run and is named.
"""
import json
import os
from pathlib import Path
import re
import sys

from alembic.autogenerate import produce_migrations, render_python_code
from alembic.operations import ops
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine

import app.models  # noqa: F401  registers every model of the assembled system
from app.schema_migrations import runner as schema_migrations
from app.core.database import Base

ADDITIONS = (ops.CreateTableOp, ops.AddColumnOp, ops.CreateIndexOp)


def module_of(name):
    return name.replace("-", "_")


def owners(manifest):
    """Table name -> Kit, by the Kit that supplied the module of the model."""
    files = {entry["path"]: entry["kit"] for entry in manifest.get("files", []) if entry.get("kit")}
    found = {}
    for mapper in Base.registry.mappers:
        base = "backend/" + mapper.class_.__module__.replace(".", "/")
        found[mapper.local_table.name] = files.get(base + ".py") or files.get(base + "/__init__.py")
    missing = sorted(name for name in Base.metadata.tables if not found.get(name))
    if missing:
        raise SystemExit("tables whose Kit cannot be determined: " + ", ".join(missing))
    return found


def flatten(upgrade_ops):
    for op in upgrade_ops.ops:
        if isinstance(op, ops.ModifyTableOps):
            yield from op.ops
        else:
            yield op



def referenced(op):
    """Tables this operation points at with a foreign key."""
    if isinstance(op, ops.CreateTableOp):
        columns = [c for c in op.columns if hasattr(c, "foreign_keys")]
    elif isinstance(op, ops.AddColumnOp):
        columns = [op.column]
    else:
        columns = []
    found = {fk.column.table.name for column in columns for fk in column.foreign_keys}
    if isinstance(op, ops.CreateTableOp):
        found |= {element.column.table.name for constraint in op.columns if hasattr(constraint, "elements")
                  for element in constraint.elements if hasattr(element, "column")}
    return found


def main(manifest_path, kits_root, message):
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    owner = owners(manifest)
    engine = create_engine(os.environ["DATABASE_URL"])
    with engine.begin() as connection:
        if schema_migrations.kit_directories():
            schema_migrations.run_all(connection)
        context = MigrationContext.configure(connection, opts={
            "compare_type": True, "version_table": schema_migrations.VERSION_TABLE,
            "include_object": lambda obj, name, kind, reflected, compare_to: not (kind == "table" and reflected and name not in Base.metadata.tables)})
        script = produce_migrations(context, Base.metadata)
        operations = list(flatten(script.upgrade_ops))
        for op in operations:
            if not isinstance(op, ADDITIONS):
                raise SystemExit(f"not an addition, so no revision is written: {type(op).__name__} on {getattr(op, 'table_name', '?')}")
            if isinstance(op, ops.AddColumnOp) and not op.column.nullable and op.column.server_default is None:
                raise SystemExit(f"column {op.table_name}.{op.column.name} is NOT NULL without a server default; existing rows cannot satisfy it")
        connection.rollback()
    # Kits refer to each other's tables in both directions (platform-core and generic-forms do), so one revision per
    # Kit cannot be ordered. Each new table gets a level: one more than the highest level of a new table of ANOTHER Kit
    # it points at. A Kit's operations of one level form one revision; it depends on the revisions that hold the
    # tables it points at, which are always of a lower level.
    creates = {op.table_name: op for op in operations if isinstance(op, ops.CreateTableOp)}
    levels = {}

    def level(name, path=()):
        if name in path:
            raise SystemExit("tables that point at each other in a circle: " + " -> ".join(path + (name,)))
        if name not in levels:
            levels[name] = max((level(other, path + (name,)) + (owner[other] != owner[name])
                                for other in referenced(creates[name]) if other in creates and other != name), default=0)
        return levels[name]

    def level_of(op):
        if op.table_name in creates:
            return level(op.table_name)
        return max((level(other) + (owner[other] != owner[op.table_name]) for other in referenced(op) if other in creates), default=0)

    grouped = {}
    for op in operations:
        grouped.setdefault(owner[op.table_name], {}).setdefault(level_of(op), []).append(op)
    existing = schema_migrations.heads() if schema_migrations.kit_directories() else {}
    slug = re.sub(r"[^a-z0-9]+", "_", message.lower()).strip("_") or "revision"
    number = {kit: int(existing[kit].rsplit("_", 1)[1]) if kit in existing else 0 for kit in grouped}
    identifier = {}  # (kit, level) -> revision id
    for kit in sorted(grouped):
        for index, step in enumerate(sorted(grouped[kit]), start=1):
            identifier[kit, step] = f"{module_of(kit)}_{number[kit] + index:04d}"
    written = []
    for kit in sorted(grouped):
        previous = existing.get(kit)
        for step in sorted(grouped[kit]):
            revision = identifier[kit, step]
            depends = set()
            for op in grouped[kit][step]:
                for other in referenced(op):
                    if owner.get(other) and owner[other] != kit:
                        depends.add(identifier[owner[other], level(other)] if other in creates else existing[owner[other]])
            body = render_python_code(ops.UpgradeOps(ops=grouped[kit][step]), sqlalchemy_module_prefix="sa.", alembic_module_prefix="op.")
            body = "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("# ###"))
            text = (f'"""{message}\n\nKit: {kit}\n"""\n'
                    "from alembic import op\nimport sqlalchemy as sa\nfrom sqlalchemy import Text\nfrom sqlalchemy.dialects import postgresql\n\n"
                    f"revision = {revision!r}\n"
                    f"down_revision = {previous!r}\n"
                    f"branch_labels = {((kit,) if previous is None else None)!r}\n"
                    f"depends_on = {(tuple(sorted(depends)) or None)!r}\n\n\n"
                    "def upgrade() -> None:\n" + body.rstrip() + "\n\n\n"
                    "def downgrade() -> None:\n    raise NotImplementedError(\"upgrades are undone by restoring the backup taken before them\")\n")
            target = Path(kits_root) / kit / "src/backend/app/schema_migrations" / module_of(kit)
            target.mkdir(parents=True, exist_ok=True)
            path = target / f"{revision.rsplit('_', 1)[1]}_{slug}.py"
            path.write_text(text, encoding="utf-8", newline="\n")
            written.append(str(path))
            previous = revision
    print(json.dumps({"written": written, "unchanged": sorted(set(existing) - set(grouped))}, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
