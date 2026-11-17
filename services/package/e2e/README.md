# Deployed-system end-to-end check (Docker Compose, real PostgreSQL, real HTTP through the proxy)

Run by Claude on 2026-10-25 against the full 11-kit system package: 48/48 checks, zero backend errors. All data is
synthetic; the passwords in `system_e2e.py` are test values only. The machine API key path is not provided in this
package version, so the script checks that it is rejected.

```text
node services/package/assemble-system.mjs <new-dir> --recipe <recipe.json>      # needs PREVIEW_PYTHON with jsonschema
cd <new-dir>/deployment
# create .env (non-secret fields, LICENSE_DIR/ROOT_KEY_FILE/MANIFEST_FILE, HTTP_PORT=18080), ../secrets/* (0400, UID 10001 for
# database_url/secret_key/entry_permission_jwt_secret) and a license issued for this system-manifest.json, then:
# (build before creating secrets, or rely on the generated .dockerignore)
docker compose -p wp3a --env-file .env -f docker-compose.yml --profile init build
docker compose -p wp3a --env-file .env -f docker-compose.yml up -d postgres
docker compose -p wp3a --env-file .env -f docker-compose.yml --profile init run --rm init
docker compose -p wp3a --env-file .env -f docker-compose.yml up -d --wait backend proxy
printf '{"username":"admin","password":"bootstrap-secret-1","display_name":"Admin"}' | docker compose -p wp3a --env-file .env -f docker-compose.yml exec -T backend python -m app.secret_files app.entry_permission.create_admin
python services/package/e2e/system_e2e.py .env        # needs httpx
docker compose -p wp3a --env-file .env -f docker-compose.yml down -v
```

`docker compose run --rm init` does not rebuild a cached image: run `--profile init build` after changing a template.

## Client address behind the proxy

`client_address_e2e.py` checks on a running system that failed sign-ins are counted by the address the proxy saw and
that an `X-Forwarded-For` sent by the client changes nothing (its header comment has the usage). It needs the sign-in
throttle on, counting by address and counting unknown accounts, and two URLs through which the proxy sees two client
addresses; on the Docker host `http://127.0.0.1:<port>` and `http://<LAN address of the host>:<port>` are two
(the proxy must be bound to `0.0.0.0` for the second).

Run by Claude on the test VM on 2026-11-17 (nginx 1.28.0, uvicorn 0.30.6, PostgreSQL 16.6, the seven-Kit package of
`vertical-slice/`): 9 of 9. Against the same stack with the earlier `nginx.conf` (appending) and no
`FORWARDED_ALLOW_IPS`: 7 of 9; the two failures were the sign-in from the second address (429, T4) and the check
that failures sent from one address do not use up the attempts of another.
