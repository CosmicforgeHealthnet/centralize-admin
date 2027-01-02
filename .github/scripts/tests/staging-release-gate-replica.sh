#!/usr/bin/env bash
# The whole staging release gate on a disposable machine: real Docker, a real
# PostgreSQL 16 holding the schema as it was at migration 44, and the real
# migration files. Only GitHub is replaced: its key, its branch head and the
# registry digest. NEVER run on the VPS.
#
#   sudo --preserve-env=PATH CA_REPLICA_TEST=1 bash staging-release-gate-replica.sh
set -Eeuo pipefail
export LC_ALL=C
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
api="$repo/services/central-admin-api"
work=/var/tmp/ca-release-gate-replica
[[ "${CA_REPLICA_TEST:-}" == 1 && "$(id -u)" -eq 0 ]] || { echo 'Set CA_REPLICA_TEST=1 and run as root on a disposable machine.' >&2; exit 2; }
for c in $(docker ps -a --format '{{.Names}}' | grep -E '^(admin-server|cosmicforge-db$)' || true); do
  [[ "$(docker inspect -f '{{index .Config.Labels "ca.replica"}}' "$c")" == 1 ]] || { echo "Refusing: $c is not a replica container." >&2; exit 2; }
done
app=admin-server-staging-app-1; db=admin-server-staging-db-1
teardown() {
  docker rm -f "$app" "$db" >/dev/null 2>&1 || true
  docker volume rm -f admin-server-staging_postgres_data_staging >/dev/null 2>&1 || true
  docker network rm admin-server-staging_default >/dev/null 2>&1 || true
  rm -rf "$work"
}
[[ ! -e /var/backups/centralize-admin || -f /var/backups/centralize-admin/.replica ]] || { echo 'Refusing: this machine has Central Admin backups.' >&2; exit 2; }
trap 'teardown; rm -rf /var/backups/centralize-admin' EXIT
teardown
mkdir -p "$work" /var/backups/centralize-admin; touch /var/backups/centralize-admin/.replica
failures=0
check() { local n="$1"; shift; if "$@"; then echo "ok   - $n"; else echo "FAIL - $n"; failures=$((failures + 1)); fi; }
psqlc() { docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -U caadmin -d "$1" "${@:2}"; }

# A stand-in for the service: what the migration script asks the app.
build() { # tag commit migrations-directory
  rm -rf "$work/app"; mkdir -p "$work/app/src/shared/config" "$work/app/prisma" "$work/app/scripts"
  cp -R "$3" "$work/app/prisma/manual-migrations"; cp -R "$api/scripts/release" "$work/app/scripts/"
  cp -R "$api/node_modules/pg" "$work/pg" 2>/dev/null || true
  cat > "$work/app/src/shared/config/database.js" <<'JS'
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
module.exports.prisma = {
  async $queryRawUnsafe(sql) { return (await pool.query(sql)).rows; },
  adminUser: { async count() { return Number((await pool.query('SELECT count(*) AS n FROM admin_users')).rows[0].n); } },
  async $disconnect() { await pool.end(); },
};
JS
  cat > "$work/app/server.js" <<'JS'
const http = require('http');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
http.createServer(async (req, res) => {
  try {
    if (req.url === '/health') { await pool.query('SELECT 1'); res.writeHead(200); return res.end('{}'); }
    if (req.url === '/api/auth/login') { await pool.query('SELECT 1 FROM admin_users'); res.writeHead(401); return res.end('{}'); }
    res.writeHead(404); res.end();
  } catch { res.writeHead(500); res.end(); }
}).listen(4000);
JS
  printf 'FROM %s\nWORKDIR /app\nCOPY . .\nLABEL org.opencontainers.image.revision=%s\nCMD ["node","server.js"]\n' ca-gate-replica-base "$2" > "$work/app/Dockerfile"
  docker build -q -t "$1" "$work/app" >/dev/null
}
# Dependencies of the stand-in come from the already installed service.
mkdir -p "$work/base/node_modules"
(cd "$api/node_modules" && cp -R pg pg-* pgpass split2 postgres-* xtend "$work/base/node_modules/" 2>/dev/null || true)
printf 'FROM node:22-alpine\nWORKDIR /app\nCOPY node_modules ./node_modules\n' > "$work/base/Dockerfile"
docker build -q -t ca-gate-replica-base "$work/base" >/dev/null

docker network create admin-server-staging_default >/dev/null
docker run -d --name "$db" --network admin-server-staging_default --network-alias db -p 127.0.0.1::5432 \
  --label ca.replica=1 --label com.docker.compose.project=admin-server-staging --label com.docker.compose.service=db \
  -e POSTGRES_USER=caadmin -e POSTGRES_PASSWORD=disposable -e POSTGRES_DB=postgres \
  -v admin-server-staging_postgres_data_staging:/var/lib/postgresql/data postgres:16 >/dev/null
port="$(docker port "$db" 5432/tcp | sed 's/.*://')"
for _ in $(seq 1 60); do docker exec "$db" pg_isready -h 127.0.0.1 -U caadmin >/dev/null 2>&1 && break; sleep 1; done; sleep 2
# Every reviewed migration, then Phase 1 taken back out: the schema at 44.
url="$(cd "$api" && DATABASE_URL="postgresql://caadmin:disposable@127.0.0.1:$port/postgres" NODE_ENV=test node -e '
  require("./scripts/social-operations/db-replay-verify").replayVerify({ keep: true }).then((r) => { console.log("REPLAY " + new URL(r.replayUrl).pathname.slice(1)); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); });' | sed -n 's/^REPLAY //p')"
psqlc postgres -c "ALTER DATABASE \"$url\" RENAME TO cosmicforge_admin"
psqlc cosmicforge_admin --single-transaction < "$repo/docs/sql/hq-organization-rollback.sql" >/dev/null
psqlc cosmicforge_admin <<'SQL'
DROP TABLE IF EXISTS public.social_manual_migrations;
CREATE TABLE public.social_manual_migrations (file TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO admin_users (id, email, password, name, "updatedAt") SELECT gen_random_uuid(), 'admin' || g || '@replica.example', 'x', 'A', now() FROM generate_series(1, 4) g;
SQL
node -e '
  const m = require(process.argv[1]).migrations.filter((x) => x.order >= 27 && x.order <= 44);
  for (const x of m) console.log(`INSERT INTO social_manual_migrations (file, sha256) VALUES (\x27${x.file}\x27, \x27${x.sha256}\x27);`);' "$api/prisma/manual-migrations/manifest.json" | psqlc cosmicforge_admin
check 'the replica holds the schema before Phase 1' test "$(psqlc cosmicforge_admin -c "SELECT to_regclass('hq_entities') IS NULL")" = t

# Old release running; candidate releases built beside it.
old="$work/m44"; new="$work/m51"; cp -R "$api/prisma/manual-migrations" "$new"; cp -R "$new" "$old"
node -e 'const fs=require("fs"),f=process.argv[1]+"/manifest.json",m=JSON.parse(fs.readFileSync(f));for(const x of m.migrations.filter((x)=>x.order>44))fs.unlinkSync(process.argv[1]+"/"+x.file);m.migrations=m.migrations.filter((x)=>x.order<=44);fs.writeFileSync(f,JSON.stringify(m,null,2))' "$old"
add() { # directory file sql
  printf '%s' "$3" > "$1/$2"
  node -e 'const fs=require("fs"),c=require("crypto"),[d,f]=process.argv.slice(1),p=d+"/manifest.json",m=JSON.parse(fs.readFileSync(p));m.migrations.push({order:Math.max(...m.migrations.map((x)=>x.order))+1,file:f,sha256:c.createHash("sha256").update(fs.readFileSync(d+"/"+f)).digest("hex")});fs.writeFileSync(p,JSON.stringify(m,null,2))' "$1" "$2"
}
build replica:old "$(printf '0%.0s' {1..40})" "$old"
build replica:a "$(printf 'a%.0s' {1..40})" "$new"
cp -R "$new" "$work/mb"; add "$work/mb" 20300101_next_things.sql 'CREATE TABLE "next_things" ("id" UUID PRIMARY KEY);'
build replica:b "$(printf 'b%.0s' {1..40})" "$work/mb"
cp -R "$work/mb" "$work/mc"; add "$work/mc" 20300102_removes.sql 'DROP TABLE "next_things";'
build replica:c "$(printf 'c%.0s' {1..40})" "$work/mc"
cp -R "$work/mb" "$work/md"; add "$work/md" 20300102_good.sql 'CREATE TABLE "good_things" ("id" UUID PRIMARY KEY);'; add "$work/md" 20300103_fails.sql 'CREATE TABLE "bad_things" ("id" UUID PRIMARY KEY, "x" UUID REFERENCES "absent"("id"));'
build replica:d "$(printf 'd%.0s' {1..40})" "$work/md"
cp -R "$work/mb" "$work/mf"; add "$work/mf" 20300102_good.sql 'CREATE TABLE "good_things" ("id" UUID PRIMARY KEY);'; add "$work/mf" 20300104_more.sql 'CREATE TABLE "more_things" ("id" UUID PRIMARY KEY);'
build replica:f "$(printf 'f%.0s' {1..40})" "$work/mf"
cp -R "$new" "$work/me"; echo '-- changed' >> "$work/me/20270102_07_hq_integrity.sql"
build replica:e "$(printf 'e%.0s' {1..40})" "$work/me"
docker run -d --name "$app" --network admin-server-staging_default --label ca.replica=1 --label com.docker.compose.project=admin-server-staging --label com.docker.compose.service=app \
  -e DATABASE_URL='postgresql://caadmin:disposable@db:5432/cosmicforge_admin?schema=public' -e MAIL_ENABLED=false replica:old >/dev/null
sleep 3

mkdir -m 700 "$work/host" "$work/state"
install -m 600 "$repo"/.github/scripts/{ca-staging-release-gate.py,ca-manual-migration-window.py,ca-verification-reconcile.py,ca-mail-staging-ops.sh} "$work/host/"
install -m 600 "$repo/.github/scripts/staging-reviewed-migrations.json" "$work/host/reviewed.json"
gate() { # tag letter -> answer
  CA_GATE_STATE="$work/state" python3 -I "$here/staging-release-gate-drive.py" "$work/host" "$here" "$1" "$2" 2> "$work/gate.log" | tee "$work/answer"
}
ledger() { psqlc cosmicforge_admin -c 'SELECT count(*) FROM social_manual_migrations'; }
started="$(docker inspect -f '{{.State.StartedAt}} {{.RestartCount}}' "$app")"
users="$(psqlc cosmicforge_admin -c 'SELECT md5(string_agg(x::text, chr(10) ORDER BY id)) FROM admin_users x')"
show() { [[ "$1" == 0 ]] || tail -40 "$work/gate.log"; }

gate replica:e e >/dev/null
check 'a changed migration file is refused' grep -q 'REFUSED MIGRATION_CHECKSUM_MISMATCH' "$work/answer"
gate replica:a b >/dev/null
check 'an image of another commit is refused' grep -q 'REFUSED IMAGE_COMMIT_MISMATCH' "$work/answer"
check 'nothing was applied by refused releases' test "$(ledger)" = 18
gate replica:a a
check 'the Phase 1 release is verified' grep -qE '^VERIFIED a{40} ' "$work/answer"; grep -q VERIFIED "$work/answer" || show 1
check 'backup, restore check and rehearsal ran first' bash -c "grep -q 'restored and row counts matched' $work/gate.log && grep -q 'rehearsal: orders 45-51 applied' $work/gate.log"
check 'orders 45-51 were applied once, with receipts' test "$(ledger)" = 25
check 'the running release was not restarted' test "$(docker inspect -f '{{.State.StartedAt}} {{.RestartCount}}' "$app")" = "$started"
check 'existing accounts are unchanged' test "$(psqlc cosmicforge_admin -c 'SELECT md5(string_agg(x::text, chr(10) ORDER BY id)) FROM admin_users x')" = "$users"
docker run --rm --network admin-server-staging_default -e DATABASE_URL='postgresql://caadmin:disposable@db:5432/cosmicforge_admin?schema=public' replica:a node scripts/release/verify-schema.js
check 'the new release finds its schema' test $? = 0
check 'the older release still passes its own check' docker exec "$app" node scripts/release/verify-schema.js
gate replica:a a >/dev/null
check 'the same release again changes nothing' bash -c "grep -q '^VERIFIED' $work/answer && grep -q 'nothing to apply' $work/gate.log"
gate replica:b b
check 'a later additive migration needs no host change' bash -c "grep -q '^VERIFIED' $work/answer"
check 'it is applied' test "$(ledger)" = 26
gate replica:a a >/dev/null
check 'a release without an accepted migration is refused' grep -q 'REFUSED ACCEPTED_MIGRATION_CHANGED' "$work/answer"
gate replica:c c
check 'a destructive migration needs a reviewed exception' grep -q 'REFUSED MIGRATION_NEEDS_REVIEW 20300102_removes.sql' "$work/answer"
gate replica:d d
check 'a failing migration is found in the rehearsal' bash -c "grep -q 'REFUSED MIGRATION_FAILED' $work/answer && grep -q 'cosmicforge_admin was NOT changed' $work/gate.log"
check 'and leaves staging exactly as it was' test "$(ledger) $(psqlc cosmicforge_admin -c "SELECT to_regclass('good_things') IS NULL")" = '26 t'
# The host went down after the first of two files: that file and its receipt are
# one transaction, so the database holds exactly one of them.
{ cat "$work/mf/20300102_good.sql"; echo; echo "INSERT INTO social_manual_migrations (file, sha256) VALUES ('20300102_good.sql', '$(sha256sum "$work/mf/20300102_good.sql" | cut -d' ' -f1)');"; } | psqlc cosmicforge_admin --single-transaction >/dev/null
gate replica:f f
check 'an interrupted release continues where it stopped' bash -c "grep -q '^VERIFIED' $work/answer"
check 'nothing is applied twice' test "$(ledger) $(psqlc cosmicforge_admin -c "SELECT to_regclass('more_things') IS NOT NULL")" = '28 t'
check 'no rehearsal database is left' test "$(psqlc postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'ca_mail_rehearsal_%'")" = 0
check 'receipts are kept' test "$(ls "$work/state/receipts" | wc -l)" = 3
echo
if (( failures )); then tail -60 "$work/gate.log"; echo "RELEASE GATE REPLICA TESTS FAILED: $failures"; exit 1; fi
echo 'RELEASE GATE REPLICA TESTS PASSED'
