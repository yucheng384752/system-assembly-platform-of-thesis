#!/bin/sh
# Runs on the machine that hosts the stack (Docker, Python 3, no root). See README.md.
# usage: up.sh fingerprints | env | license | start | compose <args...>
set -eu
R=${SLICE4_ROOT:-$HOME/slice4}
PKG=$R/pkg
PORT=${SLICE4_PORT:-18080}
IMAGE=python:3.12.8-slim-bookworm
compose() {
  # SLICE4_PROJECT lets another stack (the page tests, services/package/e2e/pages) use these steps under its own name.
  docker compose -p "${SLICE4_PROJECT:-slice4}" --project-directory "$PKG/deployment" --env-file "$PKG/.env" -f "$PKG/deployment/docker-compose.yml" "$@"
}
case "$1" in
fingerprints)
  # The hashed hardware sources the license is bound to, read as the guard container reads them: root inside a
  # container, no network, host /sys read-only. Nothing on the host is changed.
  docker run --rm --user 0:0 --network none --read-only -v /sys:/host/sys:ro -v "$PKG/backend/app/guard.py:/guard.py:ro" "$IMAGE" \
    python -c "import json, sys; sys.path.insert(0, '/'); import guard; print(json.dumps(guard.collect('/host/sys')))"
  ;;
env)
  # .env and secrets/ by the installation engine's own unprivileged code (make_env.py). Only handing the secret
  # files to the backend's user (UID 10001) needs root, and that is done inside a container.
  mkdir -p "$R/private" && chmod 700 "$R/private"
  [ -f "$R/private/install-input.json" ] || python3 "$R/e2e/make_input.py" "$R/e2e/attempt-settings.json" "$R/private/install-input.json" "$PORT"
  owned=$(python3 "$R/e2e/make_env.py" "$R/engine" "$PKG" "$R/trust" "$R/private/install-input.json")
  docker run --rm -v "$PKG:$PKG" "$IMAGE" chown 10001:10001 $owned
  ;;
license)
  # The backend replaces license.lic when a new one is uploaded, so it owns the directory (as the engine sets it up).
  docker run --rm -v "$PKG:$PKG" -v "$R/license.lic:/license.lic:ro" "$IMAGE" sh -c \
    "mkdir -p $PKG/license && cp /license.lic $PKG/license/license.lic && chmod 755 $PKG/license && chmod 644 $PKG/license/license.lic && chown -R 10001:10001 $PKG/license"
  ;;
start)
  # The order of the engine's steps db-init, migration, guard-up, compose-up.
  compose --profile init build
  compose up -d --wait --wait-timeout 180 postgres
  compose --profile init run --rm -T init python -m app.system_init
  python3 -c "import json, sys; sys.stdout.write(json.dumps(json.load(open(sys.argv[1], encoding='utf-8'))['admin']))" "$R/private/install-input.json" \
    | compose --profile init run --rm -T init python -m app.secret_files app.entry_permission.create_admin
  compose up -d --wait --wait-timeout 180 guard
  compose up -d --wait --wait-timeout 180 backend
  compose up -d --wait --wait-timeout 180 proxy
  ;;
compose)
  shift
  compose "$@"
  ;;
*)
  echo "usage: up.sh fingerprints | env | license | start | compose <args...>" >&2
  exit 2
  ;;
esac
