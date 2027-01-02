#!/usr/bin/env bash
# The activation and acceptance parts of the staging deployment, exactly as
# staging.yml sends them, on a disposable machine: the real API image, the real
# HQ worker, PostgreSQL 16 with every migration, and the real ClamAV.
# NEVER run on the VPS.
#
#   sudo --preserve-env=PATH CA_REPLICA_TEST=1 bash staging-deploy-replica.sh IMAGE
#
# IMAGE is a build of this commit, tagged ...admin-backend:staging-<40 hex>.
set -Eeuo pipefail
export LC_ALL=C
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
api="$repo/services/central-admin-api"
image="${1:?image}"
work=/var/tmp/ca-deploy-replica
site=/var/www/admin-server-staging
[[ "${CA_REPLICA_TEST:-}" == 1 && "$(id -u)" -eq 0 ]] || { echo 'Set CA_REPLICA_TEST=1 and run as root on a disposable machine.' >&2; exit 2; }
[[ "$image" =~ ^ghcr\.io/cosmicforgehealthnet/admin-backend:staging-[0-9a-f]{40}$ ]] || { echo 'Unexpected image name.' >&2; exit 2; }
[[ ! -e "$site" || -f "$site/.replica" ]] || { echo "Refusing: $site exists." >&2; exit 2; }
app=admin-server-staging-app-1; db=admin-server-staging-db-1; clamav=admin-server-staging-mail-clamav; worker=admin-server-staging-hq-worker
for c in $(docker ps -a --format '{{.Names}}' | grep -E '^admin-server' || true); do
  [[ -f "$site/.replica" || "$(docker inspect -f '{{index .Config.Labels "ca.replica"}}' "$c")" == 1 ]] || { echo "Refusing: $c is not a replica container." >&2; exit 2; }
done
teardown() {
  docker rm -f "$worker" "$app" "$db" "$clamav" >/dev/null 2>&1 || true
  docker volume rm -f admin-server-staging-hq-evidence admin-server-staging-hq-keys admin-server-staging-hq-backups >/dev/null 2>&1 || true
  docker network rm admin-server-staging_default >/dev/null 2>&1 || true
  rm -rf /var/tmp/ca-deploy-replica /var/www/admin-server-staging
}
trap teardown EXIT
teardown
mkdir -p "$work/home" "$work/bin" "$site"; touch "$site/.replica"
failures=0
check() { local n="$1"; shift; if "$@"; then echo "ok   - $n"; else echo "FAIL - $n"; failures=$((failures + 1)); fi; }
psqlc() { docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -U caadmin -d "$1" "${@:2}"; }

# The exact scripts of the workflow.
python3 - "$repo/.github/workflows/staging.yml" "$work" <<'PY'
import re, sys, yaml
steps = yaml.safe_load(open(sys.argv[1]))["jobs"]["deploy-staging-api"]["steps"]
run = next(s["run"] for s in steps if s.get("name", "").startswith("Deploy staging"))
for name in ("STAGING_REMOTE_SCRIPT", "STAGING_ACCEPTANCE_SCRIPT"):
    open(f"{sys.argv[2]}/{name}", "w").write(re.search(rf"<<'{name}'\n(.*?)\n{name}\n", run, re.S)[1])
PY

docker network create --label com.docker.compose.project=admin-server-staging --label com.docker.compose.network=default admin-server-staging_default >/dev/null
docker run -d --name "$db" --network admin-server-staging_default --network-alias db -p 127.0.0.1::5432 --label ca.replica=1 \
  -e POSTGRES_USER=caadmin -e POSTGRES_PASSWORD=disposable -e POSTGRES_DB=postgres postgres:16 >/dev/null
docker run -d --name "$clamav" --network admin-server-staging_default --network-alias clamav --label ca.replica=1 \
  -v "$repo/infrastructure/mail/clamav/clamd.conf:/etc/clamav/clamd.conf:ro" -e CLAMAV_NO_FRESHCLAMD=true clamav/clamav:1.4 >/dev/null
port="$(docker port "$db" 5432/tcp | sed 's/.*://')"
for _ in $(seq 1 60); do docker exec "$db" pg_isready -h 127.0.0.1 -U caadmin >/dev/null 2>&1 && break; sleep 1; done; sleep 2
name="$(cd "$api" && DATABASE_URL="postgresql://caadmin:disposable@127.0.0.1:$port/postgres" NODE_ENV=test node -e '
  require("./scripts/social-operations/db-replay-verify").replayVerify({ keep: true }).then((r) => { console.log("REPLAY " + new URL(r.replayUrl).pathname.slice(1)); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); });' | sed -n 's/^REPLAY //p')"
psqlc postgres -c "ALTER DATABASE \"$name\" RENAME TO cosmicforge_admin"
{ echo 'CREATE TABLE IF NOT EXISTS public.social_manual_migrations (file TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);'
  node -e 'for (const x of require(process.argv[1]).migrations.filter((m) => m.order >= 27)) console.log(`INSERT INTO social_manual_migrations (file, sha256) VALUES (\x27${x.file}\x27, \x27${x.sha256}\x27) ON CONFLICT DO NOTHING;`);' "$api/prisma/manual-migrations/manifest.json"; } | psqlc cosmicforge_admin

secret() { openssl rand -base64 32; }
cat > "$site/.env" <<ENV
NODE_ENV=production
PORT=4000
MAIN_DB_ENV=dev
SOCIAL_OPERATIONS_ENV=test
SOCIAL_WORKERS_ENABLED=false
MAIN_DATABASE_URL=postgresql://none:none@127.0.0.1:1/none
DATABASE_URL=postgresql://caadmin:disposable@db:5432/cosmicforge_admin?schema=public
ADMIN_JWT_SECRET=$(secret)
ADMIN_JWT_REFRESH_SECRET=$(secret)
ENV
cat > "$site/docker-compose.yml" <<'YML'
services:
  app:
    image: set-by-the-override
    env_file: .env
    ports: ["127.0.0.1:4001:4000"]
YML
# The public address is the only thing the replica cannot have.
cat > "$work/bin/curl" <<SH
#!/usr/bin/env bash
case "\$*" in *https://stagingca.*) while (( \$# )); do [[ "\$1" == -D ]] && printf 'access-control-allow-origin: https://centralize-admin-staging.vercel.app\r\naccess-control-allow-credentials: true\r\n' > "\$2"; shift; done; printf 200 ;; *) exec $(command -v curl) "\$@" ;; esac
SH
chmod +x "$work/bin/curl"
# The release before this one.
printf 'services:\n  app: { image: "%s" }\n' "$image" > "$work/before.yml"
(cd "$site" && docker compose -p admin-server-staging -f docker-compose.yml -f "$work/before.yml" up -d --no-deps --no-build --pull never app)
docker image tag "$image" "$image-ref"

script="$(base64 -w0 "$repo/.github/scripts/staging-hq-runtime.sh")"
switches="$(base64 -w0 "$repo/infrastructure/hq/staging-runtime.env")"
part() { # NAME [switches]
  { printf 'IMAGE_TAG=%q\nIMAGE_REF=%q\nDEPLOY_RUN_ID=replica\nHQ_DIGEST=replica\nHQ_RUNTIME_SCRIPT=%q\nHQ_RUNTIME_ENV=%q\n' "$image" "$image-ref" "$script" "${2:-$switches}"; cat "$work/$1"; } \
    | HOME="$work/home" PATH="$work/bin:$PATH" bash -se
}
tables() { psqlc cosmicforge_admin -c "SELECT count(*) FROM hq_entities" ; }
legacy() { psqlc cosmicforge_admin -c "SELECT md5(coalesce(string_agg(x::text, chr(10) ORDER BY id), '')) FROM admin_users x WHERE email NOT LIKE '%.example.invalid'"; }
psqlc cosmicforge_admin -c "INSERT INTO admin_users (id, email, password, name, \"updatedAt\") SELECT gen_random_uuid(), 'person' || g || '@staging.example', 'x', 'P', now() FROM generate_series(1, 5) g"
people="$(legacy)"
echo 'Waiting for ClamAV'; for _ in $(seq 1 120); do docker exec "$clamav" sh -c "printf 'zPING\\000' | nc -w 3 127.0.0.1 3310 | grep -q PONG" 2>/dev/null && break; sleep 1; done

code=0; part STAGING_REMOTE_SCRIPT > "$work/first.log" 2>&1 || code=$?
grep -E '^HQ|SUCCESS' "$work/first.log" || true
check 'the release is activated and the HQ worker verified' test "$code" = 0; (( code == 0 )) || tail -60 "$work/first.log"
check 'the worker runs the image of the API' test "$(docker inspect -f '{{.Config.Image}}' "$worker")" = "$image"
check 'no key or password is in the log' bash -c "! grep -qE '(h1|k1):[A-Za-z0-9+/]{43}=|disposable' $work/first.log"
check 'the key files are readable by their owner only' test "$(docker exec "$app" stat -c '%a' /run/secrets/cosmicforge-hq/evidence)" = 400
check 'the API cannot change its keys' bash -c "! docker exec $app sh -c 'echo x > /run/secrets/cosmicforge-hq/new' 2>/dev/null"
keys="$(grep -o 'h1:[0-9a-f]*' "$work/first.log" | head -1)"

code=0; part STAGING_ACCEPTANCE_SCRIPT > "$work/acceptance.log" 2>&1 || code=$?
grep -E 'HQ runtime|HQ_SYNTHETIC|(#|ℹ) (tests|pass|fail|skipped)' "$work/acceptance.log" || true
check 'every journey passes on the copy, and the CMO journey on the running API' test "$code" = 0; (( code == 0 )) || tail -230 "$work/acceptance.log"
check 'the copy is gone' test "$(psqlc postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'hq_acceptance%'") $(docker ps -aq --filter label=ca.component=hq-acceptance | wc -l)" = '0 0'
check 'only the synthetic company exists' test "$(psqlc cosmicforge_admin -c "SELECT string_agg(code, ',') FROM hq_entities")" = SYN-ACCEPTANCE
check 'no synthetic account can still sign in' test "$(psqlc cosmicforge_admin -c "SELECT count(*) FROM admin_users WHERE email LIKE '%.example.invalid' AND status <> 'INACTIVE'")" = 0
check 'real accounts are unchanged' test "$(legacy)" = "$people"

code=0; part STAGING_REMOTE_SCRIPT > "$work/second.log" 2>&1 || code=$?
check 'the next release goes the same way' test "$code" = 0; (( code == 0 )) || tail -60 "$work/second.log"
check 'keys and files are kept' test "$(grep -o 'h1:[0-9a-f]*' "$work/second.log" | head -1)" = "$keys"
part STAGING_ACCEPTANCE_SCRIPT > "$work/again.log" 2>&1
check 'an accepted HQ release is not tested twice' grep -q 'already accepted' "$work/again.log"
rm -f "$work/home/hq/accepted"
code=0; HOME="$work/home" HQ_RUNTIME_ENV="$switches" bash "$repo/.github/scripts/staging-hq-runtime.sh" live > "$work/live.log" 2>&1 || code=$?
check 'the synthetic company can be used again' test "$code" = 0; (( code == 0 )) || tail -60 "$work/live.log"
docker kill "$worker" >/dev/null; docker start "$worker" >/dev/null
check 'a killed worker comes back and works' bash -c "HOME=$work/home HQ_RUNTIME_ENV=$switches bash $repo/.github/scripts/staging-hq-runtime.sh status 90 | grep -q '\"ok\":true'"
# Releases that fail their HQ checks do not stay.
good="$(docker image inspect -f '{{.Id}}' "$image")"; docker image tag "$good" ca-replica-good
running() { echo "$(docker inspect -f '{{.Image}}' "$app") $(docker inspect -f '{{.Image}} {{.State.Status}}' "$worker")"; }
variant() { printf 'FROM ca-replica-good\nUSER root\nRUN %s\n' "$1" | docker build -q -t "$image" - >/dev/null; docker image tag "$image" "$image-ref"; }
variant 'echo "setInterval(() => {}, 1000);" > /app/src/hq-worker.js'
code=0; part STAGING_REMOTE_SCRIPT > "$work/idle.log" 2>&1 || code=$?
check 'a release whose HQ worker does nothing is refused' test "$code" != 0
check 'and the previous release runs again, app and worker' test "$(running)" = "$good $good running"; [[ "$(running)" == "$good $good running" ]] || tail -40 "$work/idle.log"
variant 'rm /app/tests/hq/journey-[!c]*.test.js && echo "throw new Error(1);" > /app/tests/hq/journey-cmo.test.js'
code=0; part STAGING_REMOTE_SCRIPT > "$work/bad.log" 2>&1 || code=$?
check 'a release with a working worker starts' test "$code" = 0
rm -f "$work/home/hq/accepted"
code=0; part STAGING_ACCEPTANCE_SCRIPT > "$work/refused.log" 2>&1 || code=$?
check 'a release that fails a business journey is refused' test "$code" != 0
check 'and the previous release runs again' test "$(running)" = "$good $good running"; [[ "$(running)" == "$good $good running" ]] || tail -40 "$work/refused.log"
check 'it is not recorded as accepted' test ! -e "$work/home/hq/accepted"
check 'the worker of the previous release works' bash -c "HOME=$work/home HQ_RUNTIME_ENV=$switches bash $repo/.github/scripts/staging-hq-runtime.sh status 90 | grep -q '\"ok\":true'"
docker image tag "$good" "$image"; docker image tag "$good" "$image-ref"
off="$(base64 -d <<<"$switches" | sed -E 's/^(HQ_(READS|WRITES|WORKER))=true/\1=false/' | base64 -w0)"
part STAGING_REMOTE_SCRIPT "$off" > "$work/off.log" 2>&1 || true
check 'HQ can be switched off by the same route' bash -c "grep -q 'switched off' $work/off.log && docker exec $app printenv HQ_READS | grep -qx false"
echo
if (( failures )); then echo "STAGING DEPLOYMENT REPLICA TESTS FAILED: $failures"; exit 1; fi
echo 'STAGING DEPLOYMENT REPLICA TESTS PASSED'
