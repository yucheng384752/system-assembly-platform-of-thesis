#!/bin/sh
# Runs inside python:3.12.8-slim-bookworm on the same docker network as the PostgreSQL container.
set -u
pip install -q --no-cache-dir -r /work/req.txt -r /work/ep-req.txt >/tmp/pip.log 2>&1 || { tail -5 /tmp/pip.log; exit 90; }
cp /work/e2e/e2e_main.py /work/asm/app/e2e_main.py
cd /work/asm
export PYTHONPATH=/work/asm DEFAULT_TENANT_ID=00000000-0000-4000-8000-000000000001 ENTRY_POINTS_FILE=/work/e2e/entry_points.json \
  DATABASE_URL=postgresql+asyncpg://e2e:e2e-local-only@epe2e-pg:5432/e2e PG_DSN=postgresql://e2e:e2e-local-only@epe2e-pg:5432/e2e \
  SECRET_KEY=e2e-only-secret-key-0123456789-abcdefghij ENVIRONMENT=e2e LOG_DIR=/tmp/logs UPLOAD_TEMP_DIR=/tmp/up \
  ENDPOINT_PERMISSIONS_FILE=/tmp/endpoint_permissions.json
mkdir -p /tmp/logs /tmp/up; echo '{}' > /tmp/endpoint_permissions.json

# A server that must refuse to start: exit code neither 0 nor 124 (timeout's code when it kept running), and the
# log names what is wrong. Prints FAIL and remembers it otherwise.
rc0=0
refuses() {  # $1 = what is being checked, $2 = text the log must contain; the settings come from the environment
  timeout 20 python -m uvicorn app.e2e_main:app --port 8001 >/tmp/fail.log 2>&1
  code=$?; named=$(grep -c -i -e "$2" /tmp/fail.log)
  if [ $code -ne 0 ] && [ $code -ne 124 ] && [ "$named" -ge 1 ]; then echo "PASS  $1 stops startup (exit=$code, named $named times)"
  else echo "FAIL  $1 did not stop startup or did not say why (exit=$code, named $named times)"; rc0=1; fi
}
echo "== startup fail-loud: missing / short JWT secret"
ENTRY_PERMISSION_JWT_SECRET="" refuses "a missing signing secret" "ENTRY_PERMISSION_JWT_SECRET"
ENTRY_PERMISSION_JWT_SECRET="0123456789012345678901234567890" refuses "a 31-character signing secret" "ENTRY_PERMISSION_JWT_SECRET"

export ENTRY_PERMISSION_JWT_SECRET=e2e-jwt-secret-0123456789-0123456789-abc
up() {  # $1 = log file
  i=0; until python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/healthz',timeout=2)" 2>/dev/null; do
    i=$((i+1)); [ $i -gt 40 ] && { echo "server did not start"; tail -30 "$1"; exit 91; }; sleep 1; done
}
python -m uvicorn app.e2e_main:app --host 127.0.0.1 --port 8000 >/tmp/server.log 2>&1 &
server=$!
up /tmp/server.log
echo "== server up"

echo "== bootstrap race: two simultaneous create_admin with the same username"
printf '{"username":"admin","password":"bootstrap-secret-1","display_name":"Admin"}' > /tmp/in.json
python -m app.entry_permission.create_admin < /tmp/in.json >/tmp/c1.out 2>/tmp/c1.err & p1=$!
python -m app.entry_permission.create_admin < /tmp/in.json >/tmp/c2.out 2>/tmp/c2.err & p2=$!
wait $p1; e1=$?; wait $p2; e2=$?
echo "create_admin exits: $e1 $e2 (expected one 0 and one 1)"
if grep -q "bootstrap-secret-1" /tmp/c1.out /tmp/c1.err /tmp/c2.out /tmp/c2.err /tmp/server.log; then echo "LEAK: password found in output"; else echo "no password in create_admin output or server log"; fi
printf '{"username":"admin2","password":"bootstrap-secret-1","display_name":"Admin"}' | python -m app.entry_permission.create_admin >/dev/null 2>&1
echo "second bootstrap after the first exit=$? (expected 1)"
printf '{"username":"x","password":"short","display_name":"X"}' | python -m app.entry_permission.create_admin >/dev/null 2>&1
echo "weak password bootstrap exit=$? (expected 1)"

echo "== HTTP end to end"
python /work/e2e/run_e2e.py
rc=$?
echo "== server log errors"
grep -c -E "Traceback|ERROR" /tmp/server.log
grep -E "Traceback|ERROR" -A3 /tmp/server.log | head -20
kill $server; wait $server 2>/dev/null

echo "== startup fail-loud: attempt settings the backend cannot read"
ENTRY_PERMISSION_LOGIN_THROTTLE=on refuses "a throttle switched on without its limits" "ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS"
ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES=0 refuses "a bad limit for a throttle that is off" "ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES"
ENTRY_PERMISSION_ACCOUNT_LOCKOUT=no refuses "a lockout switch that is neither on nor off" "ENTRY_PERMISSION_ACCOUNT_LOCKOUT"
ENTRY_PERMISSION_ACCOUNT_LOCKOUT=off refuses "the lockout off with no login throttle" "ENTRY_PERMISSION_ACCOUNT_LOCKOUT"

# The values of the Form-analysis reproduction case. The second address of T4 needs the server on every interface.
export ENTRY_PERMISSION_LOGIN_THROTTLE=on ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS=60 ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES=5 \
  ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS=on ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS=on \
  ENTRY_PERMISSION_PASSWORD_THROTTLE=on ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS=60 ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES=10 \
  ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS=401 ENTRY_PERMISSION_ACCOUNT_LOCKOUT=off
echo "== failed attempts and roles under the case settings"
python -m uvicorn app.e2e_main:app --host 0.0.0.0 --port 8000 >/tmp/server2.log 2>&1 &
server=$!
up /tmp/server2.log
python /work/e2e/run_attempts.py main
rc2=$?
kill $server; wait $server 2>/dev/null
echo "== restart, then the second half of T6"
python -m uvicorn app.e2e_main:app --host 0.0.0.0 --port 8000 >/tmp/server3.log 2>&1 &
server=$!
up /tmp/server3.log
python /work/e2e/run_attempts.py after-restart
rc3=$?
echo "== server log errors (case settings)"
grep -c -E "Traceback|ERROR" /tmp/server2.log /tmp/server3.log
grep -h -E "Traceback|ERROR" -A3 /tmp/server2.log /tmp/server3.log | head -20
[ $rc0 -eq 0 ] && [ $rc -eq 0 ] && [ $rc2 -eq 0 ] && [ $rc3 -eq 0 ]
