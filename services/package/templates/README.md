# WP3a deployment artifacts

This package supplies backend wiring and first-install initialization. It is not a
complete installer (`installable: false`); signature/license verification and the
installation engine remain separate work. Runtime validation is pending Claude.

Images are pinned to python:3.12.8-slim-bookworm and postgres:16.6-bookworm,
matching the validated baseline. nginx:1.28.0-bookworm pins the 1.28 stable release
and the same Debian family for reproducibility; this does not assert a current
security audit. Python requirements combine the baseline pins and selected Kit
pins, including PyJWT and bcrypt. A hash-locked dependency file is not provided;
`--require-hashes` remains recommended. Image acquisition/offline provisioning is
not supplied here.

Run from this deployment directory. Non-secret fields (see `.env.example`) go in a private `.env`
passed with `--env-file`, including the host paths of the license directory (`LICENSE_DIR`, writable by
UID 10001), the trusted root public key (`ROOT_KEY_FILE`) and the installed `system-manifest.json`
(`MANIFEST_FILE`). Private values are never environment variables: provide each as a file in
`../secrets/` (one value per file, mode 0400, owned by UID 10001; `postgres_password` may stay
root-owned): `postgres_password`, `database_url`, `secret_key`, `entry_permission_jwt_secret` and, when
the package includes mod-subscription-kit, `mod_webhook_secret`. Compose mounts them under
`/run/secrets` and the backend loads `<NAME>_FILE` before any settings are created, so `docker inspect`
shows paths only. The `database_url` must use the PostgreSQL asyncpg driver, host `postgres`, port 5432,
and the same credentials/database as POSTGRES_USER/POSTGRES_DB (URL-encode the password). SYSTEM_ID
supplies the initial tenant name/code (maximum 50 characters); DEFAULT_TENANT_ID must be a UUID.
`.dockerignore` keeps `secrets/`, `license/` and `.env` out of the build context.

Failed sign-in and password-change attempts can be limited with ten optional public settings, all starting
with `ENTRY_PERMISSION_` (listed in `.env.example`). With none set the system behaves as before: no
throttling, and five failed sign-ins lock the account for 15 minutes. A throttle switched `on` needs its
window and limit (the sign-in throttle also its two `on`/`off` choices); the backend refuses to start on an
incomplete or unreadable set and names the setting. Counting by source address uses the client address the
proxy saw: nginx overwrites `X-Forwarded-For` with it (a value the client sent is dropped), and the backend
believes that header from one peer only, the proxy at its fixed address on the edge network
(`FORWARDED_ALLOW_IPS`; the pinned uvicorn matches exact addresses, not ranges or names). That network is
`10.255.77.0/29` unless `EDGE_NETWORK_PREFIX` names other first three numbers. A client on the Docker host
itself that reaches the published port is seen as the gateway of that network. Change the prefix only when
that range is already in use on the host or on the site's network. On a system that is already running, change
it in `.env`, then take the stack down (`down` without `-v`, so the volumes stay) and bring it up again: the
network is created anew only then, a restart of the containers keeps the old one.

<!-- MOD_RUNTIME -->
For subscription synchronization, `MOD_API_BASE_URL` is an optional public setting: an http(s) URL
without credentials. Omit it to leave synchronization unavailable. `MOD_API_KEY` is an optional
secret supplied through protected installer input only. When provided, the installer creates
`secrets/mod_api_key` and adds its file secret and `MOD_API_KEY_FILE` to the backend and init services
in `compose.override.yml`. When omitted, neither the file nor the Compose reference is created.
Never put the key value in an environment file, command line, log or installation record.
<!-- END_MOD_RUNTIME -->

License gate (D142): the backend verifies the installed license (root key, sub-key certificate,
manifest hash, expiry) and returns 503 for everything except `/healthz` and the license routes while it
is invalid. `/license` is a minimal status page, `/api/license/status` reports the state and
`/api/license/upload` installs a new license, but only one that passes the full check. Hardware binding
is checked by the guard container (D136, D143): a root, capability-free, read-only, network-less container that
reports hashed fingerprint sources to the backend through the read-only `guard` volume. A mismatch warns, then allows
24 hours of grace, then blocks once the block window (`LICENSE_BLOCK_WINDOW`, `LICENSE_TIMEZONE`) is open; a guard that
stops reporting is tolerated for 24 hours. `/api/license/rebind-request` downloads what the issuer needs for new
hardware. This stops moving and copying a system; it does not stop a determined person.

Explicit first-install sequence (commands have not been run by Codex):

```sh
docker compose build backend init
docker compose up -d --wait postgres
docker compose --profile init run --rm init
docker compose --profile init run --rm -T init python -m app.secret_files app.entry_permission.create_admin < /protected/admin-input.json
docker compose up -d --wait backend proxy
```

The protected administrator input is JSON with username, password, display_name,
as required by the Kit; the installer supplies stdin and removes its private
temporary file. Password change is required at first login. `system_init` creates
the registered models and missing default tenant explicitly, without altering an
existing tenant. It can be repeated; it is not an executable upgrade migration.
Backend startup never creates tables. `/healthz` checks connectivity, all registered
tables, and the configured tenant; missing initialization returns 503.

PostgreSQL uses only the internal data network and publishes no port. Backend
publishes no port and runs as UID/GID 10001; only nginx publishes a port, defaulting
to 127.0.0.1:8080. The installation engine must explicitly configure PROXY_BIND for
LAN access. TLS is not provided. nginx forwards `/api/`, `/healthz` and `/license`
to the backend and serves every other path from the prebuilt `frontend/dist`
(mounted read-only; a missing `frontend/dist` leaves the directory empty and `/` returns 404).

Database, uploaded files/logs, and permission configuration use named volumes.
The permissions volume is initialized from this image on first use; existing
volumes are not refreshed by rebuilds. Upgrades must explicitly reconcile the
entry directory and endpoint permissions; upgrade automation is not provided.
Do not delete volumes to upgrade. Endpoint permission edits persist in that volume.
If endpoint permissions are nonempty, their restrictions intersect entry grants;
`/api/entry-points/me` reflects only entry grants. Existing Kit role-name checks
still apply. Machine API key authentication is unavailable (401); no replacement
authentication is implemented. JWT revocation, SSO and MFA are outside this work.

Python syntax/import/FK checks, startup, init idempotency, actual HTTP authorization,
Compose validation and Docker smoke checks: **to be run by Claude**.
