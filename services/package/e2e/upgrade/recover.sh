#!/bin/sh
# What an engineer does by hand after exit code 14, as section 5.2 of the installation manual says: the database from
# an intact copy of the backup (restored beside the one that is there, swapped in only once the whole restore worked),
# the entry declaration from before the attempt, the installed version started one service at a time. After this,
# `vm.sh resolve` tells the engine.
# usage: recover.sh <intact database.dump> <installed directory>
set -eu
P=$(sudo docker ps --format '{{.Names}}' | grep 'upg-.*postgres')
sudo docker cp "$1" "$P":/tmp/manual.dump
sudo docker exec "$P" sh -c 'set -e
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS composer_upgrade_restore WITH (FORCE)" -c "CREATE DATABASE composer_upgrade_restore OWNER \"$POSTGRES_USER\""
  pg_restore -U "$POSTGRES_USER" -d composer_upgrade_restore --exit-on-error /tmp/manual.dump
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE \"$POSTGRES_DB\" WITH (FORCE)" -c "ALTER DATABASE composer_upgrade_restore RENAME TO \"$POSTGRES_DB\""
  rm -f /tmp/manual.dump' >/dev/null
echo "database restored, tables: $(sudo docker exec "$P" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from pg_tables where schemaname = '"'"'public'"'"'"')"
V=$(sudo docker volume ls --format '{{.Name}}' | grep 'upg-.*_permissions')
sudo docker run --rm --network none -v "$V":/target --entrypoint sh "$(sudo docker inspect --format '{{.Image}}' "$P")" -c \
  'test ! -e /target/entry_points.json.before-upgrade || cp -p /target/entry_points.json.before-upgrade /target/entry_points.json'
echo "entry declaration put back"
D=$2
project=upg-$(sudo python3 -c "import json;print(json.load(open('/var/lib/upg/install/state.json'))['installId'])")
for s in postgres guard backend proxy; do
  sudo docker compose -p "$project" --project-directory "$D/deployment" --env-file "$D/.env" \
    -f "$D/deployment/docker-compose.yml" -f "$D/compose.override.yml" up -d --wait --no-build --pull never $s >/dev/null 2>&1
  echo "started $s"
done
