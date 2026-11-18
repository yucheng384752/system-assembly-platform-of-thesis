# Upgrade check on a real machine (D213)

Installs a released version with the installation engine, then upgrades it: twice with a faulty next version
(the upgrade must go back), once with a good one, once more to a third version. Before and after each step it
compares everything a site would lose: records, items and links read through the API, every row of every table,
the volumes, the license. The record of the run is in `.codex-claude-mailbox/threads/20261118-upgrade.md`.

The paths and the address in the commands of that record are this project's test machine; all data is synthetic,
keys are throwaway test keys made for the run and passwords are generated on the machine and never printed.

| File | Where it runs | What it does |
|---|---|---|
| `next_version.py` | development machine, on a temporary copy of the repository | makes the next version: a route, a table, a column, a field of the shipped form; or one of two faulty variants |
| `vm.sh` | test machine | builds and tests the images, packs and signs, installs, plans and runs an upgrade |
| `upgrade_e2e.py` | test machine | seeds data, takes snapshots, compares them, checks what only the next version has, records availability |

The test machine needs Docker, Python 3, passwordless sudo, Node under `~/upg/node`, a snapshot of the repository
under `~/upg/repo` (and one of the next version under `~/upg/repo11`: the Kit tests the release gate runs come from
the snapshot), the modules `scripts/security` imports under its `node_modules`, and test keys under `~/upg/keys`.
The schema revision of the next version is written by `services/package/schema_revision.py`, as a Kit author would.

Not covered: an upgrade under load, a large database, a host reboot of an upgraded system, the wizard.
