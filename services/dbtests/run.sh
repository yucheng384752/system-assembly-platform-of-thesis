#!/bin/sh
# Runs inside python:3.12.8-slim-bookworm on the same docker network as a PostgreSQL container named dbtests-pg.
# /work/backend = the backend of an assembled system; /work/dbtests = this directory; /work/req.txt = that
# system's deployment/backend/requirements.txt. See README.md.
set -u
pip install -q --no-cache-dir -r /work/req.txt pytest==9.1.1 >/tmp/pip.log 2>&1 || { tail -5 /tmp/pip.log; exit 90; }
export PYTHONPATH=/work/backend:/work/dbtests
export DATABASE_URL=postgresql+asyncpg://dbtests:dbtests-local-only@dbtests-pg:5432/dbtests
export ENTRY_POINTS_FILE=/work/permissions/entry_points.json
cd /work/dbtests
python -B -m pytest -p no:cacheprovider -q "$@" .
