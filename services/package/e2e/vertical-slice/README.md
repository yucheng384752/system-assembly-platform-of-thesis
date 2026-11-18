# Vertical slice on a machine of its own (checkpoint four)

Checkpoint four of `docs/form-table-data-contract.md` section 5 (D209): a system assembled from a hand-written
Recipe, packaged, run as containers (nginx, backend, PostgreSQL, the built frontend) on the test VM, used through
the proxy over HTTP by two accounts of two data scopes, then taken down and brought up again with its volumes kept.

Everything is synthetic. No secret value is in this folder: keys, the license, the install input and the test
accounts' passwords are made at run time, outside the repository, and are never printed.

## What is here

| File | Runs on | Purpose |
|---|---|---|
| `recipe.json` | | The Recipe: the seven required Kits. No `analytical-four-kit`, nothing that needs torch |
| `data/*.csv` | | Synthetic files. Lot numbers start with `L2611`; every run replaces that with a prefix of its own |
| `run.sh` | development machine | `build`, `ship`, `license`, `start`, `check`, `address` |
| `up.sh` | VM | Hardware sources, environment file, license, start of the stack, `compose` pass-through |
| `make_input.py` | VM | Writes the private install input (random secrets, the ten sign-in settings of the reproduction case) |
| `make_env.py` | VM | `.env` and `secrets/` by the installation engine's own code, without root (see below) |
| `slice_e2e.py` | VM | The check: 92 lines of PASS or FAIL in eight sections |

`services/package/e2e/client_address_e2e.py` is shipped along and run as section 8.

## Running

The paths at the top of `run.sh` (VM address, output folder, Python with `jsonschema` for the assembler) are this
machine's. The VM needs Docker with Compose, Python 3 and key-based ssh; nothing is installed on it and no root is used.

```text
bash services/package/e2e/vertical-slice/run.sh build      # assemble from recipe.json, build the frontend bundle
bash services/package/e2e/vertical-slice/run.sh ship       # package, engine and these scripts to ~/slice4 on the VM
bash services/package/e2e/vertical-slice/run.sh license    # throwaway root key and subkey, license for this VM and package
bash services/package/e2e/vertical-slice/run.sh start      # .env and secrets, images, installation step, administrator, stack
bash services/package/e2e/vertical-slice/run.sh check --lan http://<LAN address of the VM>:18080
```

`check` can be repeated against the same stack: each run designs a form of its own (`QC<run>`) and uses lot numbers
of its own; the scopes `line-a` and `line-b`, the roles and the accounts `slice_alice`, `slice_bob` and `slice_probe`
are made once and kept. It stops the stack and starts it again (section 5) and takes about three minutes, one of
them waiting for the sign-in throttle window before section 8.

Where things are on the VM: the stack is Compose project `slice4` (containers `slice4-*`, volumes `slice4_*`), the
package is `~/slice4/pkg`, and `~/slice4/private/` (mode 0700) holds `install-input.json` and `accounts.json`
(both 0600): the installation secrets and the current passwords of `admin` and the three test accounts.

Removing it:

```text
ssh <vm> 'sh ~/slice4/e2e/up.sh compose --profile init down -v --rmi local; docker run --rm -v $HOME:/h python:3.12.8-slim-bookworm rm -rf /h/slice4'
```

The secret files belong to the backend's user, so the folder is removed from a container, as it was filled.

## What the eight sections show

1. After installation: the P2 form that ships with `station-data-link-kit` is published and its two tables exist;
   the `default` scope and the built-in roles are as decided (contract sections 8 and 10).
2. Group one: a form that is not P1, P2 or P3, designed through the API the screen uses, published, uploaded by two
   units, read, corrected with a history entry, and given a later version whose new field older records read as empty.
3. Group two: a P2 file imported by job (one record with two items, read through the route for a record's items and
   compared with the database; a file with a taken key refused whole), the same kind of file taken by the upload
   page of the forms screen (rows grouped into records and items by the same rule, no record without items, a taken
   key refused whole), and one link from the form of group one to P2, read in both directions.
4. Data scopes: each account sees its own unit; a record, its items, a correction, a link start and an import job of
   the other unit answer 404 exactly like something that does not exist. A form without items answers 422 for items.
5. Restart: `docker compose down` (containers and networks removed, volumes kept), then up. The database is compared
   before and after (table registrations, the tables, every item, the link, the history, every form version) and so
   is everything each of the three accounts sees. Then work goes on: an upload, the commit of an import job that was
   waiting before the restart, and another version of the form.
6. The two older routes answer 409 for a published form (contract section 11, point 3).
7. The ten sign-in settings travel install input, engine, `.env`, Compose template, backend container, and work.
8. The client address: failed sign-ins are counted by the address nginx saw (see `../README.md`).

## What stands in for the installation engine's `apply`

`apply` needs sudo and changes the machine (packages, a trust store, directories owned by other users), so it is not
run here. `make_env.py` runs the two parts of the engine that need no privilege, unchanged: `private_input` (the
validation and the allow-list of names) and the `env-secrets` step of `Installer.run_step` (what is written to `.env`
and which secret files exist). Its runner executes the engine's own `fsops.py` as the calling user and leaves file
ownership out; `up.sh` then hands the secret files to UID 10001 from inside a container. `up.sh start` issues the
same Compose commands as the steps `db-init`, `migration`, `guard-up` and `compose-up`, but builds the images
instead of loading them from an archive.

Not covered, therefore: the engine's own steps as the engine runs them (`docker-ensure`, `trust-store`,
`images-load`, `network-volumes`, `license-install`, `health-check`), its Compose override (labels, image identities,
`--no-build`), its rollback, and a signed package archive. Those were last run end to end for the kit matrix
(`../kit-matrix/`), before this branch's changes.

On 2026-11-18 they were run for real on the same VM, beside this stack, for a package of the same seven Kits: signed
archive, `verify`, `issue-license`, `plan`, `apply`, restart, `rollback`. The record is in the thread named below.

## Results

Run by Claude on the test VM on 2026-11-17 (Docker Compose v5.6.0, nginx 1.28.0, PostgreSQL 16.6, Python 3.12.8,
uvicorn 0.30.6), package assembled from commit 7b5c3f1: 84 of 84, twice in a row against the same stack. With
`down` changed to `down -v` in a copy of the script (the volumes deliberately deleted at the restart), four of the
six checks of section 5 that still run fail and the script ends with a failure, as it must. How that stack came to
be, and what was not verified, is in the thread `.codex-claude-mailbox/threads/20261112-thesis-form-analysis-reproduction.md`.

On 2026-11-17 the same stack was brought up to the code that adds `GET /api/form-records/{form}/{record}/items`
(see below) and the script, now 87 lines, passed 87 of 87 twice in a row. The items are read through that route
(sections 3, 4 and, before and after the restart, 5); the database query of section 3 is kept as the comparison.

On 2026-11-18 the stack was brought up to commit dbf311b (the forms screen for a bundled form) in the same way;
the entry declarations had not changed, so step 4 below was not needed. 87 of 87.

On 2026-11-18 the stack was brought up again, to the code that lets the upload page of the forms screen take a file
for a form with items, and the script, now 92 lines, passed 92 of 92. Two files of the earlier build were removed
from `~/slice4/pkg` (the replaced frontend file and a backend module that moved); step 4 was not needed.

## Bringing a stack that is already there up to newer code

`ship` refuses an existing `~/slice4`, and the product has no upgrade step (a known limit: a new installation
only). What was done on 2026-11-17, with every volume and `~/slice4/private/` kept:

1. `run.sh build`; unpack the new package over `~/slice4/pkg` and these scripts over `~/slice4/e2e`; remove the one
   built frontend file the new build replaced.
2. `run.sh license` and `up.sh license`: the license is bound to the package's manifest, which changed.
3. `up.sh compose --profile init build`, then `up.sh compose up -d --wait` for `guard`, `backend`, `proxy`.
4. Copy `pkg/permissions/entry_points.json` into the `slice4_permissions` volume (from a container, owner 10001) and
   restart the backend. The volume was filled from the image when it was first created and is not refreshed by a
   newer image, so without this step the backend's self-check finds the new route undeclared and the system answers
   503. The file that was replaced is kept as `~/slice4/entry_points.before-items-route.json`.
