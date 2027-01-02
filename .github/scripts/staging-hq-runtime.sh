#!/usr/bin/env bash
# HQ runtime of Central Admin STAGING, kept by the staging deployment itself.
# Runs as the deploy account (docker group); no root, no credential from GitHub.
#
#   prepare IMAGE          evidence volume, keys made on this host, backup of the
#                          evidence volume, and the HQ part of the app's override
#   worker IMAGE REVISION  the HQ worker on exactly that image, then proof that it
#                          works: heartbeat, dependencies, evidence store
#   journeys IMAGE         every business journey through that image, on a copy of
#                          the staging database that is dropped afterwards
#   live                   the CMO journey through the running staging API, in the
#                          synthetic company only; its accounts are closed after
#   withdraw IMAGE         a release that failed its HQ checks: API, Mail worker and
#                          HQ worker go back to IMAGE, the release before it
#   status [SECONDS]       read-only; waits that long for a fresh worker
#
# Keys are created inside a Docker volume by the release image and never leave
# it: only fingerprints are printed. An existing key is never replaced.
# HQ_RUNTIME_ENV (base64) holds infrastructure/hq/staging-runtime.env.
set -Eeuo pipefail
export LC_ALL=C
umask 077

APP=admin-server-staging-app-1
DB=admin-server-staging-db-1
DATABASE=cosmicforge_admin
WORKER=admin-server-staging-hq-worker
CLAMAV=admin-server-staging-mail-clamav
EVIDENCE=admin-server-staging-hq-evidence
KEYS=admin-server-staging-hq-keys
BACKUPS=admin-server-staging-hq-backups
EVIDENCE_DIR=/var/lib/cosmicforge-hq
KEYS_DIR=/run/secrets/cosmicforge-hq
DIR="${HOME:?}/hq"
APP_ENV_FILE="${HQ_APP_ENV_FILE:-/var/www/admin-server-staging/.env}"
mkdir -p "$DIR"
fail() { echo "HQ runtime: $*" >&2; exit 1; }

settings() { # the reviewed switches plus what this host provides
  printf '%s' "${HQ_RUNTIME_ENV:?}" | base64 -d | grep -E '^HQ_[A-Z_]+=[A-Za-z0-9,._-]*$' || fail 'no usable switches'
  echo "HQ_EVIDENCE_STORAGE_DIR=$EVIDENCE_DIR"
  echo "HQ_EVIDENCE_ENCRYPTION_KEYS_FILE=$KEYS_DIR/evidence"
  # Used only where the staging env file has no keys of its own.
  echo "AUTH_MFA_ENCRYPTION_KEYS_FILE=$KEYS_DIR/mfa"
  # The scanner of Mail is shared. Without it files stay quarantined.
  if [[ "$(docker inspect -f '{{.State.Running}}' "$CLAMAV" 2>/dev/null)" == true ]]; then echo HQ_EVIDENCE_CLAMD_HOST=clamav; echo HQ_EVIDENCE_CLAMD_PORT=3310; fi
}

volume() {
  if docker volume inspect "$1" >/dev/null 2>&1; then
    [[ "$(docker volume inspect -f '{{index .Labels "ca.environment"}}/{{index .Labels "ca.component"}}' "$1")" == "staging/$2" ]] || fail "volume $1 exists but is not ours"
  else
    docker volume create --label ca.environment=staging --label "ca.component=$2" "$1" >/dev/null; echo "HQ runtime: created volume $1"
  fi
}

prepare() {
  local image="$1"
  # A release without HQ support keeps the app exactly as it was.
  docker run --rm --network none --entrypoint test "$image" -f /app/scripts/hq/runtime-keys.js || { echo 'HQ runtime: this release has none'; return 0; }
  volume "$EVIDENCE" hq-evidence; volume "$KEYS" hq-keys; volume "$BACKUPS" hq-backups
  docker run --rm --network none -v "$KEYS:$KEYS_DIR" --entrypoint node -w /app "$image" scripts/hq/runtime-keys.js "--directory=$KEYS_DIR"
  # Daily copy of the (encrypted) files; seven are kept. Keys are not in it.
  docker run --rm --network none -v "$EVIDENCE:/from:ro" -v "$BACKUPS:/to" --entrypoint node -w /app "$image" scripts/hq/evidence-backup.js --from=/from --to=/to --keep=7
  {
    echo '    environment:'
    settings | sed -E 's/^([A-Z_]+)=(.*)$/      \1: "\2"/'
    printf '    volumes: ["%s:%s", "%s:%s:ro"]\n' "$EVIDENCE" "$EVIDENCE_DIR" "$KEYS" "$KEYS_DIR"
  } > "$DIR/app-service.yml.new"
  printf '  %s: { external: true }\n  %s: { external: true }\n' "$EVIDENCE" "$KEYS" > "$DIR/app-volumes.yml.new"
  mv "$DIR/app-service.yml.new" "$DIR/app-service.yml"; mv "$DIR/app-volumes.yml.new" "$DIR/app-volumes.yml"
}

network() { docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}' "$APP" | head -n 1; }

started() { docker inspect -f '{{.State.StartedAt}}' "$WORKER"; }

worker() {
  local image="$1" revision="$2" old=''
  [[ -f "$DIR/app-service.yml" ]] || { echo 'HQ runtime: not prepared; no worker'; return 0; }
  old="$(docker inspect -f '{{.Config.Image}}' "$WORKER" 2>/dev/null || true)"
  {
    printf 'name: admin-server-staging-hq\nservices:\n  hq-worker:\n    container_name: %s\n    image: %s\n    pull_policy: never\n' "$WORKER" "$image"
    printf '    command: ["node", "src/hq-worker.js"]\n    restart: unless-stopped\n    stop_grace_period: 40s\n    env_file: [%s]\n' "$APP_ENV_FILE"
    cat "$DIR/app-service.yml"
    printf '    security_opt: ["no-new-privileges:true"]\n    mem_limit: 768m\n    cpus: 1.0\n    networks: [app]\n'
    printf '    labels: { ca.environment: staging, ca.component: hq-worker }\n    logging: { driver: json-file, options: { max-size: "10m", max-file: "5" } }\n'
    printf '    healthcheck: { test: ["CMD", "node", "scripts/hq/worker-alive.js"], interval: 60s, timeout: 20s, retries: 3, start_period: 60s }\n'
    printf 'volumes:\n'; cat "$DIR/app-volumes.yml"
    printf 'networks:\n  app: { external: true, name: %s }\n' "$(network)"
  } | sed "s|^    environment:\$|    environment:\n      HQ_BUILD_SHA: \"$revision\"|" > "$DIR/docker-compose.yml"
  docker compose -f "$DIR/docker-compose.yml" up -d --no-build --pull never --force-recreate hq-worker
  local out
  out="$(docker exec -w /app "$APP" node scripts/hq/verify-runtime.js "--revision=$revision" "--started=$(started)" --wait=120 | grep '^HQ_RUNTIME ' || true)"
  echo "$out"
  if [[ "$out" == *'"applicable":false'* ]]; then echo 'HQ runtime: the worker is switched off; it idles'; return 0; fi
  if [[ "$out" != *'"ok":true'* ]]; then
    docker logs --tail 30 "$WORKER" 2>&1 | cut -c1-300
    # A queue left to an older worker is better than one left to nobody.
    if [[ -n "$old" && "$old" != "$image" ]] && docker image inspect "$old" >/dev/null 2>&1; then
      sed -i "s|^    image: .*|    image: $old|" "$DIR/docker-compose.yml"
      docker compose -f "$DIR/docker-compose.yml" up -d --no-build --pull never --force-recreate hq-worker; echo "HQ runtime: worker returned to $old"
    fi
    fail 'the HQ worker did not prove that it works'
  fi
  [[ "$(docker inspect -f '{{.State.Status}} {{.Config.Image}} {{.RestartCount}}' "$WORKER")" == "running $image 0" ]] || fail 'the HQ worker is not stable on this release'
  echo "HQ runtime: worker runs $image, verified"
}

psqlc() { docker exec -i "$DB" sh -c 'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$0"' "$1"; }

journeys() {
  local image="$1" tag code=0
  tag="$(date -u +%H%M%S)$$"; copy="hq_acceptance_$tag"; api="hq-acceptance-api-$tag"; runner="hq-acceptance-worker-$tag"
  cleanup() {
    docker rm -f "${api:?}" "${runner:?}" >/dev/null 2>&1 || true
    docker volume rm -f "${copy:?}" >/dev/null 2>&1 || true
    echo "DROP DATABASE IF EXISTS \"${copy:?}\" WITH (FORCE);" | psqlc postgres || true
    : > "${DIR:?}/acceptance.env" # throwaway secrets
  }
  trap cleanup EXIT
  echo "CREATE DATABASE \"$copy\";" | psqlc postgres
  docker exec "$DB" bash -c 'set -eo pipefail; pg_dump -U "$POSTGRES_USER" --no-owner --no-acl "$0" | psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$1" >/dev/null' "$DATABASE" "$copy"
  docker volume create --label ca.environment=staging --label ca.component=hq-acceptance "$copy" >/dev/null
  # Throwaway secrets, and nothing of the staging env file but the database
  # address: this copy cannot send mail, publish or reach another system.
  docker exec -e COPY="$copy" -e STORE="$EVIDENCE_DIR" "$APP" node -e '
    const c = require("crypto"), k = () => c.randomBytes(32).toString("base64"), u = new URL(process.env.DATABASE_URL); u.pathname = "/" + process.env.COPY;
    const e = { DATABASE_URL: u.href, NODE_ENV: "production", ADMIN_JWT_SECRET: k(), ADMIN_JWT_REFRESH_SECRET: k(), AUTH_MFA_ENCRYPTION_KEYS: "t1:" + k(), AUTH_SESSION_MODE: "dual", HQ_READS: "true", HQ_WRITES: "true", HQ_WORKER: "true", HQ_ENVIRONMENT: "STAGING", HQ_EVIDENCE_STORAGE_DIR: process.env.STORE, HQ_EVIDENCE_ENCRYPTION_KEYS: "h1:" + k(), HQ_BUILD_SHA: "acceptance" };
    for (const [n, v] of Object.entries(e)) console.log(n + "=" + v);' > "$DIR/acceptance.env"
  settings | grep CLAMD >> "$DIR/acceptance.env" || fail 'the virus scanner is not running on this host; the journeys need it'
  local -a common=(-d --network "$(network)" --env-file "$DIR/acceptance.env" --memory 768m --cpus 1.0 -v "$copy:$EVIDENCE_DIR" --label ca.environment=staging --label ca.component=hq-acceptance)
  docker run "${common[@]}" --name "$api" "$image" node -e 'require("./src/app").listen(4000)' >/dev/null
  docker run "${common[@]}" --name "$runner" "$image" node src/hq-worker.js >/dev/null
  for _ in $(seq 1 60); do docker exec "$api" node -e 'fetch("http://127.0.0.1:4000/health").then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))' && break; sleep 1; done
  docker exec -w /app -e HQ_DEPLOYED_ORIGIN=http://127.0.0.1:4000 "$api" sh -c 'node --test --test-reporter=spec --test-concurrency=2 tests/hq/journey-*.test.js' > "$DIR/journeys.log" 2>&1 || code=$?
  grep -E '^\s*(ok|not ok|✔|✖) |^(#|ℹ) (tests|pass|fail|skipped)|HQ_SYNTHETIC' "$DIR/journeys.log" || true
  if (( code )); then tail -n 160 "$DIR/journeys.log"; docker logs --tail 30 "$runner" 2>&1 | cut -c1-300; fail 'a business journey failed on this release'; fi
  echo 'HQ runtime: every journey passed on the released image; the copy is dropped'
}

live() {
  local port code=0
  port="$(docker exec "$APP" printenv PORT || echo 4000)"
  docker exec -w /app -e "HQ_DEPLOYED_ORIGIN=http://127.0.0.1:$port" "$APP" node --test --test-reporter=spec tests/hq/journey-cmo.test.js > "$DIR/live.log" 2>&1 || code=$?
  grep -E '^\s*(ok|not ok|✔|✖) |^(#|ℹ) (tests|pass|fail|skipped)|HQ_SYNTHETIC' "$DIR/live.log" || true
  if (( code )); then tail -n 60 "$DIR/live.log"; fail 'the CMO journey failed on the running staging API'; fi
  echo 'HQ runtime: the CMO journey passed on the running staging API'
}

withdraw() {
  local image="$1" site=/var/www/admin-server-staging mail=/var/www/admin-server-staging-mail override="$HOME/docker-compose.github-staging.yml" mail_override="$HOME/docker-compose.github-staging-mail.yml" revision f
  local -a files
  docker image inspect "$image" >/dev/null 2>&1 || fail "the previous image $image is gone; the failed release keeps running"
  echo "HQ runtime: withdrawing this release; returning to $image. The database stays as it is."
  sed -i "s|^    image: .*|    image: $image|" "$override"
  files=(-f docker-compose.yml -f "$override")
  for f in docker-compose.mail-storage.yml docker-compose.product-admin-gateway.yml; do if [[ -f "$site/$f" ]]; then files+=(-f "$f"); fi; done
  (cd "$site" && docker compose "${files[@]}" up -d --no-deps --no-build --pull never --force-recreate app)
  if docker inspect admin-server-staging-mail-mail-worker >/dev/null 2>&1 && [[ -f "$mail_override" ]]; then
    sed -i -E "s|^(    image: ).*|\1$image|; s|^(      MAIL_RELEASE_IMAGE: ).*|\1\"$image\"|" "$mail_override"
    (cd "$mail" && docker compose -f docker-compose.yml -f "$mail_override" up -d --no-deps --no-build --pull never --force-recreate mail-worker)
  fi
  if docker run --rm --network none --entrypoint test "$image" -f /app/src/hq-worker.js; then
    revision="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")"
    sed -i -E "s|^(    image: ).*|\1$image|; s|^(      HQ_BUILD_SHA: ).*|\1\"$revision\"|" "$DIR/docker-compose.yml"
    docker compose -f "$DIR/docker-compose.yml" up -d --no-build --pull never --force-recreate hq-worker
  else
    docker rm -f "$WORKER" >/dev/null 2>&1 || true # that release has no HQ
  fi
  for _ in $(seq 1 40); do curl -fsS --max-time 4 http://127.0.0.1:4001/health >/dev/null 2>&1 && { echo 'HQ runtime: the previous release answers again'; return 0; }; sleep 3; done
  fail 'the previous release does not answer'
}

status() {
  docker ps -a --filter "name=$WORKER" --format 'HQ worker: {{.Image}} {{.Status}}'
  docker volume ls --filter label=ca.environment=staging --format '{{.Name}}' | grep -- -hq- || true
  docker exec -w /app "$APP" node scripts/hq/verify-runtime.js "--revision=$(docker exec "$WORKER" printenv HQ_BUILD_SHA)" "--started=$(started)" --wait="${1:-5}" | grep '^HQ_RUNTIME ' || true
}

case "${1:-}" in
  prepare) prepare "${2:?image}" ;;
  worker) worker "${2:?image}" "${3:?revision}" ;;
  journeys) journeys "${2:?image}" ;;
  live) live ;;
  withdraw) withdraw "${2:?image}" ;;
  status) status "${2:-5}" ;;
  *) echo 'usage: staging-hq-runtime.sh prepare|worker|journeys|live|withdraw|status' >&2; exit 2 ;;
esac
