#!/bin/bash
# A system of one Kit combination (configs.json) on the test machine, for the page operation tests (D219).
#
# usage: deploy.sh up <combination> | down <combination> | status
#
#   up      assemble the combination (with the frontend bundle), ship it, issue a throwaway license, start it until its
#           four containers are healthy, then make the synthetic accounts (accounts.py). On the machine the stack is the
#           folder ~/pt-<combination> and the Compose project pt-<combination>, its proxy on PT_PORT. Only one stack at a
#           time: refused when a pt- stack or the folder is already there, or the port is in use.
#   down    remove the stack: containers, volumes, networks, its images and the folder; then list untagged images.
#   status  the pt- stacks and folders on the machine.
#
# Accounts (synthetic, made at up, passwords only in ~/pt-<combination>/private, 0600, never printed):
#   browser-accounts.json  pt_admin (built-in admin role) and pt_line_a (line-a only, no forms.design)
#   admin.json             the built-in administrator, after its first password change
#
# Reuses the machine-side steps of ../vertical-slice (up.sh, make_env.py, make_input.py) under its own name, through
# SLICE4_ROOT, SLICE4_PROJECT, SLICE4_PORT and SLICE4_EDGE_PREFIX. Nothing here touches any other stack.
#
# Settings (environment):
#   PT_VM        ssh target of the test machine              default gslab@192.168.200.63
#   PT_PORT      proxy port on the machine                   default 18090
#   PT_EDGE      first three numbers of the edge network     default 10.255.80
#   PT_WORK      local folder for builds and throwaway keys  default ${TMPDIR:-/tmp}/pt-deploy (outside the repository)
#   PREVIEW_PYTHON  Python with jsonschema, for the assembler (services/preview/requirements.txt)
#   PT_ACCOUNTS  "none": the synthetic accounts are not made and the administrator keeps the installation password
#                (~/pt-<name>/private/install-input.json); for a run that must start from a system nobody has used.
#   PT_DELIVERY  optional: an unzipped Composer configuration delivery package; it is merged into the system before
#                shipping, and the forms of its flow document are published at installation (D229). Two uses:
#                - up <combination of configs.json>: the package must be for that combination (recipe name
#                  pt-<combination>, the same Kits);
#                - up <any other name>: the system is the package's own, as the Composer wrote it: its recipe is
#                  assembled unchanged, whatever its name and Kits. The stack is still pt-<name>; down <name> removes it.
set -eu -o pipefail
# No restrictive umask here: the package is shipped with the modes of the files as they are made, and the backend's
# user in the container must be able to read them (with umask 077 the image has no readable app and the installation
# step fails with "No module named app.system_init"). The throwaway key folder is closed by itself below.
VM=${PT_VM:-gslab@192.168.200.63}
PORT=${PT_PORT:-18090}
EDGE=${PT_EDGE:-10.255.80}
WORK=${PT_WORK:-${TMPDIR:-/tmp}/pt-deploy}
HERE=$(cd "$(dirname "$0")" && pwd)
SLICE=$(cd "$HERE/../vertical-slice" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
remote() { ssh -o BatchMode=yes "$VM" "$@"; }
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
say() { echo "[deploy $(date +%H:%M:%S)] $*"; }
mkdir -p "$WORK"

combination() {
  [ $# -ge 1 ] && [ -n "$1" ] || { echo "usage: deploy.sh up|down <combination>" >&2; exit 2; }
  case "$1" in *[!a-z0-9-]*) echo "the name '$1' may hold only a-z, 0-9 and -" >&2; exit 2 ;; esac
  NAME=pt-$1
  RECIPE=$NAME
  OWN=
  KITS=$(node -e "const c = require(process.argv[1]).configs[process.argv[2]]; if (!c) process.exit(3); console.log(c.enabledKits.join(','))" \
    "$(win "$HERE/configs.json")" "$1") || {
    # Not a combination of configs.json: with a delivery package, the system is the package's own (up); a stack that
    # is on the machine under this name can be taken down. Anything else is a mistyped combination.
    if [ "$2" = up ] && [ -n "${PT_DELIVERY:-}" ]; then
      OWN=1
      KITS=$(node -e "console.log(require(process.argv[1]).enabledKits.join(','))" "$(win "$PT_DELIVERY/config/system.recipe.json")")
      RECIPE=$(node -e "console.log(require(process.argv[1]).name)" "$(win "$PT_DELIVERY/config/system.recipe.json")")
    elif [ "$2" != down ]; then echo "unknown combination '$1'; see configs.json" >&2; exit 2
    fi
  }
  LOCAL=$WORK/$1
  # what the machine-side steps of ../vertical-slice need to run under this stack's name
  STACK="SLICE4_ROOT=\$HOME/$NAME SLICE4_PROJECT=$NAME SLICE4_PORT=$PORT SLICE4_EDGE_PREFIX=$EDGE"
}

case "${1:-}" in
up)
  combination "${2:-}" up
  began=$SECONDS
  : "${PREVIEW_PYTHON:?set PREVIEW_PYTHON to a Python that has jsonschema (services/preview/requirements.txt)}"
  # One stack at a time, and never over one that is there: its volumes may hold what a test is looking at.
  remote "set -e
    if ls -d \$HOME/pt-* >/dev/null 2>&1; then echo 'a pt- stack folder is already there:' \$HOME/pt-*; exit 1; fi
    left=\$(docker ps -a --format '{{.Label \"com.docker.compose.project\"}}' | grep '^pt-' | sort -u | tr '\n' ' ')
    if [ -n \"\$left\" ]; then echo \"pt- containers are still there: \$left\"; exit 1; fi
    if ss -ltn 2>/dev/null | grep -q ':$PORT '; then echo 'port $PORT is in use'; exit 1; fi
    if docker network ls --format '{{.Name}}' | xargs -r docker network inspect --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' | grep -q '^$EDGE\\.\\| $EDGE\\.'; then
      echo 'a network already uses $EDGE.x'; exit 1; fi" || { echo "refused: see above" >&2; exit 1; }
  rm -rf "$LOCAL" && mkdir -p "$LOCAL"
  if [ -n "${PT_DELIVERY:-}" ]; then
    # A Composer configuration delivery package (unzipped): the system is built from its recipe, which must be this
    # combination's, and the package is merged into the system before it is shipped (D124, D229).
    cp "$PT_DELIVERY/config/system.recipe.json" "$LOCAL/recipe.json"
    [ -n "$OWN" ] || node -e "const r = require(process.argv[1]); const want = process.argv[3].split(',');
      if (r.name !== process.argv[2]) { console.error('the delivery package is for ' + r.name + ', not ' + process.argv[2]); process.exit(1); }
      if ([...r.enabledKits].sort().join() !== [...want].sort().join()) { console.error('the delivery package selects other Kits than ' + process.argv[2]); process.exit(1); }" \
      "$(win "$LOCAL/recipe.json")" "$NAME" "$KITS" || exit 1
  else
  node -e "const fs = require('fs'); const r = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
    r.name = process.argv[3]; r.enabledKits = process.argv[4].split(',');
    const navigation = JSON.parse(fs.readFileSync(process.argv[5], 'utf8')).configs[process.argv[6]].navigation;
    if (navigation) r.frontendNavigation = navigation; else delete r.frontendNavigation;
    fs.writeFileSync(process.argv[2], JSON.stringify(r, null, 2) + '\n');" \
    "$(win "$SLICE/recipe.json")" "$(win "$LOCAL/recipe.json")" "$NAME" "$KITS" "$(win "$HERE/configs.json")" "${NAME#pt-}"
  fi
  say "assemble $NAME: $KITS"
  (cd "$REPO" && PREVIEW_PYTHON="$PREVIEW_PYTHON" node services/package/assemble-system.mjs "$(win "$LOCAL/out")" --recipe "$(win "$LOCAL/recipe.json")" >"$LOCAL/assemble.log" 2>&1 \
    && node services/package/bundle-frontend.mjs "$(win "$LOCAL/out")" >>"$LOCAL/assemble.log" 2>&1) \
    || { tail -15 "$LOCAL/assemble.log" >&2; echo "assembly failed; log: $LOCAL/assemble.log" >&2; exit 1; }
  if [ -n "${PT_DELIVERY:-}" ]; then
    say "merge the delivery package $PT_DELIVERY"
    (cd "$REPO" && node services/package/merge-delivery.mjs "$(win "$LOCAL/out")" --delivery "$(win "$PT_DELIVERY")") \
      || { echo "merging the delivery package failed" >&2; exit 1; }
  fi
  say "ship to $VM:~/$NAME"
  remote "mkdir -p \$HOME/$NAME/pkg \$HOME/$NAME/engine \$HOME/$NAME/e2e \$HOME/$NAME/trust"
  # Every image that is on the machine before this stack builds anything: down removes the untagged images that are
  # not in this list, which are the ones this stack's builds left behind.
  remote "docker images -a -q --no-trunc | sort -u > \$HOME/$NAME/images-before.txt"
  tar -C "$LOCAL/out" -czf - . | remote "tar -C \$HOME/$NAME/pkg -xzf -"
  tar -C "$REPO/services/installer/engine" --exclude __pycache__ --exclude wizard_static -czf - . | remote "tar -C \$HOME/$NAME/engine -xzf -"
  tar -C "$SLICE" -czf - up.sh make_env.py make_input.py | remote "tar -C \$HOME/$NAME/e2e -xzf -"
  tar -C "$HERE" -czf - accounts.py | remote "tar -C \$HOME/$NAME/e2e -xzf -"
  remote "cat > \$HOME/$NAME/e2e/attempt-settings.json" < "$REPO/docs/thesis-case/form-analysis-install-settings.example.json"
  say "license"
  # A throwaway root key (kept in PT_WORK for the next combination), and a subkey and license for this one. The
  # passphrase is made here and never printed.
  KEYS=$WORK/keys
  mkdir -p "$KEYS" && chmod 700 "$KEYS"
  [ -f "$KEYS/pass.txt" ] || "$PREVIEW_PYTHON" -c "import secrets, sys; open(sys.argv[1], 'w').write(secrets.token_urlsafe(24))" "$(win "$KEYS/pass.txt")"
  [ -f "$KEYS/root/signing-private-key.pem" ] || (cd "$REPO" && node scripts/security/generate-keys.mjs --out-dir "$(win "$KEYS/root")" >/dev/null)
  rm -rf "$LOCAL/sub" "$LOCAL/license"
  remote "$STACK sh \$HOME/$NAME/e2e/up.sh fingerprints" > "$LOCAL/fingerprints.json"
  expires=$("$PREVIEW_PYTHON" -c "import datetime; print((datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=30)).strftime('%Y-%m-%dT%H:%M:%SZ'))")
  (cd "$REPO" \
    && node scripts/security/issue-subkey.mjs --root-key "$(win "$KEYS/root/signing-private-key.pem")" --client-name "$NAME" \
         --passphrase-file "$(win "$KEYS/pass.txt")" --out-dir "$(win "$LOCAL/sub")" \
    && node scripts/security/issue-license.mjs --key "$(win "$LOCAL/sub/subkey.enc.pem")" --certificate "$(win "$LOCAL/sub/subkey.cert.json")" \
         --passphrase-file "$(win "$KEYS/pass.txt")" --root-public-key "$(win "$KEYS/root/signing-public-key.pem")" \
         --fingerprints "$(win "$LOCAL/fingerprints.json")" --manifest "$(win "$LOCAL/out/system-manifest.json")" --client-name "$NAME" \
         --recipe "$RECIPE" --enabled-kits "$KITS" --expires-at "$expires" --out-dir "$(win "$LOCAL/license")") >"$LOCAL/license.log" 2>&1 \
    || { cat "$LOCAL/license.log" >&2; exit 1; }
  remote "cat > \$HOME/$NAME/license.lic" < "$LOCAL/license/license.lic"
  remote "cat > \$HOME/$NAME/trust/root.pem" < "$KEYS/root/signing-public-key.pem"
  say "start (images are built on the machine)"
  remote "$STACK sh \$HOME/$NAME/e2e/up.sh env && $STACK sh \$HOME/$NAME/e2e/up.sh license && $STACK sh \$HOME/$NAME/e2e/up.sh start" \
    >"$LOCAL/start.log" 2>&1 || { tail -20 "$LOCAL/start.log" >&2; echo "start failed; log: $LOCAL/start.log" >&2; exit 1; }
  if [ "${PT_ACCOUNTS:-}" = none ]; then say "no accounts made (PT_ACCOUNTS=none)"; else
  say "accounts"
  remote "python3 \$HOME/$NAME/e2e/accounts.py \$HOME/$NAME"
  fi
  remote "docker ps --filter label=com.docker.compose.project=$NAME --format '{{.Names}} {{.Status}}'; df -BM --output=avail / | tail -1 | sed 's/^/free on the machine: /'"
  if [ "${PT_ACCOUNTS:-}" = none ]; then say "$NAME is up on port $PORT after $((SECONDS - began)) s; no accounts were made"
  else say "$NAME is up on port $PORT after $((SECONDS - began)) s; accounts in ~/$NAME/private/browser-accounts.json"; fi
  ;;
down)
  combination "${2:-}" down
  began=$SECONDS
  remote "test -d \$HOME/$NAME" || { echo "no ~/$NAME on $VM" >&2; exit 1; }
  # The images of this stack by id, taken before down, so that what down leaves of them can be named afterwards.
  images=$(remote "docker images --format '{{.Repository}} {{.ID}}' | awk '\$1 ~ /^$NAME-/ {print \$2}' | sort -u | tr '\n' ' '")
  remote "$STACK sh \$HOME/$NAME/e2e/up.sh compose --profile init down -v" >"$WORK/$NAME-down.log" 2>&1 \
    || { tail -10 "$WORK/$NAME-down.log" >&2; echo "down failed; log: $WORK/$NAME-down.log" >&2; exit 1; }
  # By name, not with down --rmi local: that removes only the tagged image of each service and leaves the untagged
  # image it was built on (about 500MB each). docker rmi of the name also removes those untagged parents.
  remote "names=\$(docker images --format '{{.Repository}}:{{.Tag}}' | grep '^$NAME-'); [ -z \"\$names\" ] || docker rmi \$names" >>"$WORK/$NAME-down.log" 2>&1 \
    || { tail -10 "$WORK/$NAME-down.log" >&2; echo "removing the images of $NAME failed; log: $WORK/$NAME-down.log" >&2; exit 1; }
  # The builds also leave untagged images that removing by name does not reach (about 500MB each). They are listed,
  # not removed: an untagged image that appeared meanwhile may belong to other work on the machine (Codex review,
  # user's decision of 2026-11-24). The list is taken before the folder goes, from the snapshot made at up.
  NEWIMAGES=$(remote "before=\$HOME/$NAME/images-before.txt; test -f \$before || exit 0; docker images -f dangling=true -q --no-trunc | sort -u | comm -23 - \$before | cut -c8-19 | tr '
' ' '" || true)
  # The folder holds files the containers made as other users; removed from a container, as on the way in.
  remote "docker run --rm -v \$HOME:/h python:3.12.8-slim-bookworm rm -rf /h/$NAME"
  remote "echo 'left of $NAME:'; docker ps -a --filter label=com.docker.compose.project=$NAME --format '  container {{.Names}}';
    docker volume ls -q --filter label=com.docker.compose.project=$NAME | sed 's/^/  volume /';
    docker network ls --filter label=com.docker.compose.project=$NAME --format '  network {{.Name}}';
    docker images --format '{{.Repository}}' | grep '^$NAME-' | sed 's/^/  image /'; test -e \$HOME/$NAME && echo '  folder ~/$NAME';
    for i in $images; do docker image inspect \$i >/dev/null 2>&1 && echo \"  image of this stack still present: \$i\"; done; true
    echo 'untagged images that appeared since this stack was shipped (not removed; if no other build ran meanwhile they came from this stack and docker rmi <id> removes them): ${NEWIMAGES:-none}'
    echo 'all untagged images on the machine:'
    docker images -f dangling=true --format '  {{.ID}} {{.CreatedAt}} {{.Size}}'
    df -BM --output=avail / | tail -1 | sed 's/^/free on the machine: /'"
  say "$NAME taken down after $((SECONDS - began)) s; anything listed under \"left of $NAME\" above is still there"
  ;;
status)
  remote "stacks=\$(docker ps -a --format '{{.Label \"com.docker.compose.project\"}} {{.Names}} {{.Status}}' | grep '^pt-');
    folders=\$(ls -d \$HOME/pt-* 2>/dev/null);
    echo 'pt- stacks:'; if [ -n \"\$stacks\" ]; then echo \"\$stacks\" | sed 's/^/  /'; else echo '  none'; fi
    echo 'pt- folders:'; if [ -n \"\$folders\" ]; then echo \"\$folders\" | sed 's/^/  /'; else echo '  none'; fi
    df -BM --output=avail / | tail -1 | sed 's/^/free on the machine: /'"
  ;;
*)
  sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac
