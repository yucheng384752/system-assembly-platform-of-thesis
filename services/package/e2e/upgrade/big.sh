#!/bin/sh
# Brings the large form's table to 200000 rows directly in the database (the upload route is too slow for that many);
# the rows have the same shape as the uploaded ones. Synthetic data only. The table name below is the one the form
# UPGBIG got on the run of 2026-11-20; a form gets another name on every installation (see form_tables), so put the
# name of the run in before using this.
set -eu
P=$(sudo docker ps --format '{{.Names}}' | grep 'upg-.*postgres')
sudo docker exec -i "$P" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
\timing on
insert into form_066b6eea0b85 (id, tenant_id, scope_code, schema_version_id, f_field_1, f_field_2, f_field_3)
select gen_random_uuid(), r.tenant_id, r.scope_code, r.schema_version_id, 'BIG-' || lpad(n::text, 7, '0'), n % 97, r.f_field_3
from generate_series((select count(*) + 1 from form_066b6eea0b85), 200000) n,
     (select tenant_id, scope_code, schema_version_id, f_field_3 from form_066b6eea0b85 limit 1) r;
select count(*), count(distinct f_field_1) from form_066b6eea0b85;
select pg_size_pretty(pg_database_size(current_database())), pg_size_pretty(pg_total_relation_size('form_066b6eea0b85'));
SQL
