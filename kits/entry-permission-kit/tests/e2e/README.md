# Entry-permission end-to-end check (real PostgreSQL, real HTTP)

Run by Claude on 2026-10-22: 48/48 HTTP checks, bootstrap race, fail-loud startup (49 checks since the token
checks were added; 49/49 on 2026-11-16). Uses the real entry-permission
middleware, the unchanged `endpoint_permission_middleware` and the real generic-forms and audit-edit routers.
The machine API-key middleware is a **test double** (the baseline `api_key_auth_middleware` is not in `kits/`).

Layout expected by `run.sh` (mounted at `/work`): `asm/` = `node services/preview/assemble.mjs asm` output with
`kits/entry-permission-kit/src/backend/app/.` copied over `asm/app/`; `e2e/` = this directory; `req.txt` =
`services/preview/requirements.txt`; `ep-req.txt` = `kits/entry-permission-kit/requirements.txt`.

```text
docker network create epe2e
docker run -d --name epe2e-pg --network epe2e -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e-local-only -e POSTGRES_DB=e2e postgres:16.6-bookworm
docker run --rm --network epe2e -v <work-dir>:/work python:3.12.8-slim-bookworm sh /work/e2e/run.sh
docker rm -f -v epe2e-pg; docker network rm epe2e
```

`-v` matters: without it the PostgreSQL container leaves its anonymous data volume behind. Files that `run.sh`
writes under the mounted work directory belong to root, so remove that directory from a container as well.

`entry_points.json` is a test directory (four entry points), not the Kit's real directory (EP4).
All data is synthetic; passwords in the scripts are test values only.

## Second part: failed attempts and custom roles (2026-11-16)

After the 49 checks of `run_e2e.py`, `run.sh` confirms that a throttle switched on without its limits stops startup,
restarts the server with the settings of the Form-analysis reproduction case and runs `run_attempts.py main`, then
restarts it once more and runs `run_attempts.py after-restart`. The exit code of `run.sh` covers all three parts.

`run_attempts.py` prints two things that must not be confused:

- PASS/FAIL lines assert what this Kit is meant to do, on real PostgreSQL: the limit is asked before the password,
  failures expire one by one and are deleted, keys are hashes, the count survives a restart, and what the two custom
  roles `system_admin` and `account_admin` (created through the existing role API) can and cannot do.
- A table sets each inventory row T1 to T10 beside the status codes of the source baseline
  (`docs/thesis-source-inventory.md` 3.5). A row that differs is printed as DIFFERENT and stays that way.

Run by Claude on the test VM, last on 2026-11-17 (Python 3.12.8 and PostgreSQL 16.6 containers): six startup
refusals, 49/49, then 29/29, no error in any server log. Every one of these decides the exit code of `run.sh`.

Compared with the source, status codes only, 11 steps: 9 the same. By the fields each inventory row states, T1 to
T10 are 9 of 10 the same. **T6 differs and is a known failure of the reproduction**: right after a restart the source
answers 401 because its count lives in memory, this Kit answers 429 because the count is in the database. The other
difference is step L5, the normal password change that ends the harness scenario T9-T10: 204 in the source, 200
here, because this Kit returns a new token. It is an accepted difference, and it means the harness will report
scenario T9-T10 as different although rows T9 and T10 themselves match.

The run also lists differences outside these steps: `account_admin` cannot create an operator (the operator role
opens entry points that `account_admin` does not); neither custom role can change a Manager account; role
management is open only to the built-in administrator.

T4 uses two addresses of the same container (127.0.0.1 and the container's own address), so it shows that the key
separates addresses, not that a deployed system sees real client addresses. That part belongs to the deployment and
is checked on a running system by `services/package/e2e/client_address_e2e.py`: the generated proxy overwrites
`X-Forwarded-For` with the address it saw and the backend believes it from the proxy's fixed address only (run by
Claude on the test VM on 2026-11-17 with real nginx and the real backend: 9 of 9; with the earlier templates, where
the backend saw the proxy as every client, the same script failed T4 and the check that one address cannot use up
another's attempts).

## Two administrators deactivating each other (2026-12-03)

`run_e2e.py` has a 50th check: two concurrent requests, each deactivating one of the two administrators, 20 rounds.
One must succeed, the other must be refused (409 as the last administrator, or 401 when the acting administrator was
the one deactivated first), and one administrator must stay active. Run by Claude on 2026-12-03 on the development
machine (Docker, Python 3.12.8 and PostgreSQL 16.6 containers): 50/50, then 27/27 and 29/29. The same run with
`routes_ep_users.py` as it was before the lock order was fixed fails this check with 500 answers (deadlock).
