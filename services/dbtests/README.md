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

Lay out a work directory: `backend/` = `<dir>/backend`, `permissions/` = `<dir>/permissions` (the real entry
directory, used by the scope tests), `dbtests/` = this directory, `req.txt` = `<dir>/deployment/backend/requirements.txt`.
Use a recipe without `factory-core-kit` and `analytical-four-kit`: one test runs the assembled installation step
(`app.system_init`), and those two add installation work of their own that these tests do not set up.
Then:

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
- `test_attempt_store.py`: the failed-attempt store of entry-permission-kit. The window boundary, the limit,
  simultaneous attempts, clearing.
- `test_scopes.py`: data scopes. Resolving a caller to a tenant and scopes (role, unlimited role, machine key,
  unknown caller); the built-in roles and the default scope; and over HTTP, through the real entry middleware and
  routers, two accounts of two units each seeing their own, 404 outside one's scopes, switching a scope off, and the
  administrator-only scope routes; the items of a record over HTTP (file order, typed values, 404 outside one's
  scopes exactly like a missing record, 422 for a form without items).
- `test_entry.py`: the common data entry. A caller sees its tenant and its scopes only; outside the scope a record
  looks exactly like a missing one; the scope of a new record; value types; unique keys; items; paging, sorting and
  filters; a process noticing a publish made by another.

- `test_form_limits.py`: limits, options and fields switched off (D214, contract 13.3). The next write after a
  publish is held to the new version in every process; limits are compared exactly (0.1 is 0.1); a change is held
  only in the fields it changes; a required field cannot be emptied; records written before stay as they were.

- `test_tiered_publish.py`: publishing a client's change by tier (D214, contract 13.4, 13.5). First-tier changes
  go ahead; second-tier ones wait for the confirmation of their impact check and count, exactly, the older records
  that no longer fit; records written after the check do not undo the confirmation, a change made after it is not
  published on its strength; a change of the table itself is refused; switching off a field a link compares, at
  either end of the link, is held.

- `test_group_one.py`: a form designed and published on the screen, uploaded by two units, edited with a history
  entry, and a later version that adds a field.
- `test_group_two.py`: the P2 form a Kit ships with. The installation step publishes it and can be run again; the
  list of forms names its item fields and key fields for the screen, and the screen's route cannot save a
  definition over a form with items; the upload page of the forms screen turns the rows of a file into records and
  items exactly as the job import does, within the caller's scope, or writes nothing; the
  job import turns rows into records and items, writes only into the scope recorded on the job, and refuses a job
  whole when a row cannot be read or a key is taken; a job does not exist for another unit; links between two
  published forms, their rules, loops, and reading across a link within the caller's scopes; the two older routes
  (`/api/dataflows/links`, `/api/import`) refusing a published form and working as before for any other.

The installation test publishes the form under its real code, `P2`, and the test of the older import publishes one
under `P1`; a code is registered once per deployment, so the suite needs a database of its own for every run (the
commands above start a new container).

Not covered here: editing items and the screens. A deployed system is checked by
`services/package/e2e/vertical-slice/` (checkpoint four of the vertical slice).

- `test_query_published.py`: the lot search and trace of query-traceability-kit over published forms (D221). A lot
  uploaded to a published form is found with its values; a record of another unit looks exactly like a lot nobody
  uploaded; every record of a lot when the key is the lot and something more. Skipped, and counted as skipped, when
  the assembled system has no query-traceability-kit: assemble with that Kit to run it.
  The trace along the links between published forms (D256): two records of a lot are joined only where the fields a
  link compares are equal and not empty, in the flow that is traced; a record of another unit is neither a node nor
  the end of an edge; without station-data-link-kit the trace answers as before.
- `test_delivered_links.py`: the links between forms the Composer delivered with the system (D256). A first
  installation writes them and records are read across them; running it again changes nothing; a new delivery
  changes or removes its own links and never the site's; a conflict with a link made at the site, a loop, a form not
  published and a field switched off each fail the installation naming the link, with nothing written; the
  installation step says why in the one line the engine reads; two installations at once write each link once; a
  system without station-data-link-kit does nothing, and a links file without it fails; a package no delivery was
  merged into (no links file) leaves every link as it is, and only a delivery that says it has no relation (an empty
  list) removes the last delivered link.

- `test_legacy_record_search.py`: the specification search over the P1/P2/P3 record tables (D247). The `extras`
  column of the three tables is `jsonb`, and a search that asks for DISTINCT records answers instead of failing on a
  column the database cannot compare.
- `test_analytics_published.py`: the trend of analytics-kit over published forms (D222), and the per-day count of
  the common data entry. Each caller's own records only; both ends of a date range included; a sum over a published
  form refused rather than answered as empty. Skipped, and counted as skipped, without analytics-kit.
