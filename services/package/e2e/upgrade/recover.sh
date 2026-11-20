#!/bin/sh
# What an engineer has to do by hand after exit code 14, with an intact copy of the backup: put the database back,
# put the entry declaration back, start the installed version, remove what the failed upgrade staged.
# usage: recover.sh <intact database.dump>
set -eu
U=$HOME/upg
P=$(sudo docker ps --format '{{.Names}}' | grep 'upg-.*postgres')
echo "tables left by the failed restore: $(sudo docker exec "$P" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from pg_tables where schemaname = '"'"'public'"'"'"' 2>&1 | tail -1)"
sudo docker cp "$1" "$P":/tmp/manual.dump
sudo docker exec "$P" sh -c 'set -e; psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE)" -c "CREATE DATABASE \"$POSTGRES_DB\" OWNER \"$POSTGRES_USER\"" >/dev/null; pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error /tmp/manual.dump; rm -f /tmp/manual.dump'
echo "database restored, tables: $(sudo docker exec "$P" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from pg_tables where schemaname = '"'"'public'"'"'"')"
echo "== entry declaration in the volume"
V=$(sudo docker volume ls --format '{{.Name}}' | grep 'upg-.*permissions')
sudo docker run --rm -v "$V":/target python:3.12.8-slim-bookworm sh -c 'ls -la /target | tail -n +2 | awk "{print \$5, \$9}"; sha256sum /target/*.json | cut -c1-16,65-'
