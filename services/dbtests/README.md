# Database tests (real PostgreSQL)

Tests of the form table data contract (`docs/form-table-data-contract.md`, D209) that only mean something on a real
database: creating and altering tables, locks, unique indexes, and the tenant and scope filter of the common data
entry. They are kept out of the Kits' own `tests/` on purpose: Kit tests must not connect to a database
(`docs/kit-authoring.md` section 6), and these do nothing else.

Nothing is replaced by a stand-in. The tests import the backend of an assembled system, create all of its tables
with `create_all`, as the installer's initialisation does, and work in a tenant of their own each, so they can run
in any order and never clean up.

## Running

Needs Docker. Assemble a system first, so the tests run against the code that ships:

```text
node services/package/assemble-system.mjs <dir> --recipe <recipe.json>
```

Lay out a work directory: `backend/` = `<dir>/backend`, `dbtests/` = this directory, `req.txt` =
`<dir>/deployment/backend/requirements.txt`. Then:

```text
docker network create dbtests
docker run -d --name dbtests-pg --network dbtests -e POSTGRES_USER=dbtests -e POSTGRES_PASSWORD=dbtests-local-only -e POSTGRES_DB=dbtests postgres:16.6-bookworm
docker run --rm --network dbtests -v <work-dir>:/work python:3.12.8-slim-bookworm sh /work/dbtests/run.sh
docker rm -f -v dbtests-pg; docker network rm dbtests
```

`run.sh` passes its arguments on to pytest (`sh /work/dbtests/run.sh -v`). The password above is a test value for a
throwaway container. All data is synthetic.

## What is covered

- `test_publish.py`: the publish service. The table, columns, types and indexes a first publish creates; item
  tables; refusal of definitions that cannot be stored; later versions may only add fields; nothing is left behind
  when a publish is refused, fails midway or cannot get its lock in time.
- `test_entry.py`: the common data entry. A caller sees its tenant and its scopes only; outside the scope a record
  looks exactly like a missing one; the scope of a new record; value types; unique keys; items; paging, sorting and
  filters; a process noticing a publish made by another.

Not covered here: the HTTP routes, the scope tables of `entry-permission-kit`, import, audit and links. They belong
to later checkpoints of the vertical slice.
