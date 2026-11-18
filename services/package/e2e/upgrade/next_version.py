"""Turns a copy of the repository into the "next version" the upgrade check installs over the released one (D213).

usage: python next_version.py <repository copy> [good | bad-migration | bad-start]

Run it on a COPY (a temporary git worktree); it edits Kit sources and is never meant to be committed. `good` makes the
four kinds of change the first stage of upgrades supports:

  1. a new route, declared in the Kit's contract            GET /api/form-links/upgrade-probe
  2. a new table                                            upgrade_probes
  3. a new nullable column on a table that has rows         form_links.note
  4. a new item field on the form the Kit ships             P2: upgrade_note

The schema revision for 2 and 3 is NOT written here: services/package/schema_revision.py writes it from the changed
models, which is the step a Kit author takes. `bad-migration` and `bad-start` are `good` plus one fault each, to see
the upgrade go back: a revision that passes the additions-only rule and fails in the database, and a backend that
cannot start in production although its tests pass.
"""
import json
import sys
from pathlib import Path

KIT = "kits/station-data-link-kit"


def replace_once(path, old, new):
    text = path.read_text(encoding="utf-8")
    newline = "\r\n" if "\r\n" in text else "\n"
    text = text.replace("\r\n", "\n")
    if text.count(old) != 1:
        raise SystemExit(f"{path}: expected exactly one place to change, found {text.count(old)}")
    path.write_text(text.replace(old, new).replace("\n", newline), encoding="utf-8", newline="")


def good(root):
    kit = root / KIT
    replace_once(kit / "src/backend/app/models/form_link.py",
                 "    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)\n",
                 "    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)\n"
                 "    note: Mapped[str | None] = mapped_column(String(200), nullable=True)\n")
    (kit / "src/backend/app/models/upgrade_probe.py").write_text(
        '"""A table that exists only from the next version on (upgrade check, D213)."""\n'
        "import uuid\n\n"
        "from sqlalchemy import ForeignKey, String\n"
        "from sqlalchemy.dialects.postgresql import UUID\n"
        "from sqlalchemy.orm import Mapped, mapped_column\n\n"
        "from app.core.database import Base\n\n\n"
        "class UpgradeProbe(Base):\n"
        '    __tablename__ = "upgrade_probes"\n\n'
        "    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)\n"
        '    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)\n'
        "    label: Mapped[str] = mapped_column(String(50), nullable=False)\n", encoding="utf-8", newline="\n")
    replace_once(kit / "src/backend/app/api/routes_form_links.py",
                 '@router.get("")\nasync def list_form_links(',
                 '@router.get("/upgrade-probe")\n'
                 "async def upgrade_probe(tenant: Tenant = Depends(get_current_tenant), db: AsyncSession = Depends(get_db)):\n"
                 '    """Reads the new column and the new table, so it answers only when the database was upgraded too."""\n'
                 "    from sqlalchemy import func\n"
                 "    from app.models.upgrade_probe import UpgradeProbe\n"
                 "    notes = (await db.execute(select(FormLink.note).where(FormLink.tenant_id == tenant.id))).scalars().all()\n"
                 "    probes = await db.scalar(select(func.count()).select_from(UpgradeProbe).where(UpgradeProbe.tenant_id == tenant.id))\n"
                 '    return {"links": len(notes), "notes": [note for note in notes if note is not None], "probes": probes}\n\n\n'
                 '@router.get("")\nasync def list_form_links(')
    contract_path = kit / "kit.contract.json"
    contract = json.loads(contract_path.read_text(encoding="utf-8"))
    route = {"capability": "form-links.upgrade-probe", "method": "GET", "path": "/api/form-links/upgrade-probe"}
    contract["provides"]["api"].append(route)
    next(entry for entry in contract["entryPoints"] if entry["key"] == "form_links.read")["routes"].append(dict(route))
    contract_path.write_text(json.dumps(contract, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    form_path = kit / "src/backend/app/form_definitions/p2.json"
    form = json.loads(form_path.read_text(encoding="utf-8"))
    form["itemFields"].append({"fieldKey": "upgrade_note", "sourceName": "upgrade_note", "label": "升級後新增的欄位", "type": "string"})
    form_path.write_text(json.dumps(form, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    # The Kit's own test pins the fields of the form it ships; the release gate refuses a package whose Kit tests fail.
    replace_once(kit / "tests/test_form_links.py", '"slitting_result": "integer"}', '"slitting_result": "integer", "upgrade_note": "string"}')


def bad_migration(root):
    """Call after schema_revision.py wrote the revision: adds an index on a column that does not exist."""
    directory = root / KIT / "src/backend/app/schema_migrations/station_data_link_kit"
    newest = sorted(directory.glob("[0-9]*.py"))[-1]
    replace_once(newest, "\n\n\ndef downgrade()",
                 "\n    op.create_index('ix_upgrade_probes_missing', 'upgrade_probes', ['no_such_column'], unique=False)\n\n\ndef downgrade()")


def bad_start(root):
    """The route module refuses to load where ENVIRONMENT is production: only the deployed backend, not the Kit tests."""
    replace_once(root / KIT / "src/backend/app/api/routes_form_links.py",
                 '\n\n@router.get("/upgrade-probe")',
                 '\nimport os\nif os.environ.get("ENVIRONMENT") == "production":\n'
                 '    raise RuntimeError("deliberate fault of the upgrade check: this backend does not start")\n\n\n@router.get("/upgrade-probe")')


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] not in ("good", "bad-migration", "bad-start")):
        raise SystemExit(__doc__)
    {"good": good, "bad-migration": bad_migration, "bad-start": bad_start}[sys.argv[2] if len(sys.argv) == 3 else "good"](Path(sys.argv[1]))
