#!/usr/bin/env bash
# No network or host database. Use the runner functions verbatim, interleaving
# a committed write AFTER snapshot export and BEFORE pg_dump starts.
set -euo pipefail
ops="$(dirname "$0")/../ca-mail-staging-ops.sh"
target=staging
DEST=source_test
run_dir=$(mktemp -d)
DB=$(docker run -d --rm --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB="$DEST" postgres:16-alpine)
cleanup() { docker rm -fv "$DB" >/dev/null; rm -rf "$run_dir"; }
trap cleanup EXIT
for _ in {1..60}; do docker exec "$DB" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
source <(sed -n '/^psql_db() {/,/^}/p; /^table_counts() {/,/^}/p; /^staging_snapshot_backup() (/,/^)/p' "$ops")
psql_db "$DEST" -c 'CREATE TABLE live_records(id integer primary key); INSERT INTO live_records VALUES (1)'
docker() {
  if [[ "$*" == *"exec pg_dump "* ]]; then
    command docker exec "$DB" psql -X -U postgres -d "$DEST" -c 'INSERT INTO live_records VALUES (2)' >/dev/null
  fi
  command docker "$@"
}
# Rehearse the observed 38-43 window on a disposable restore with both
# unrecorded table groups. Then run it again without reconciliation enabled.
BUNDLE_DIR=$(dirname "$ops")
migration_dir="$BUNDLE_DIR/../../services/central-admin-api/prisma/manual-migrations"
migration_sql() { cat "$migration_dir/$1"; }
source <(sed -n '/^history_source() {/,/^table_counts() {/ { /^table_counts() {/!p; }' "$ops")
mapfile -t MIGRATIONS < <(python3 "$BUNDLE_DIR/ca-manual-migration-window.py" "$migration_dir/manifest.json" staging 43 | tail -6)
MIGRATION_COUNT=6
RANGE=38-43
RUN_ID=20261218T100000Z-1
LEDGER=social_manual_migrations
BASELINE_ORDERS='39 40'
psql_db "$DEST" <<'SQL'
CREATE TYPE "AuditAction" AS ENUM ('TEST');
CREATE TYPE "Department" AS ENUM ('TEST');
SQL
for i in 1 2; do
  read -r order file sha <<<"${MIGRATIONS[i]}"
  migration_sql "$file" | psql_db "$DEST" --single-transaction >/dev/null
done
staging_snapshot_backup
grep -Fxq 'public.live_records|1' "$run_dir/source-counts.txt"
table_counts "$DEST" | grep -Fx 'public.live_records|2'
psql_db postgres -c 'CREATE DATABASE restore_test'
docker exec -i "$DB" pg_restore -U postgres --exit-on-error --single-transaction -d restore_test < "$run_dir/$DEST.dump"
table_counts restore_test | sort > "$run_dir/restore"
cmp "$run_dir/source-counts.txt" "$run_dir/restore"
echo 'PASS accurate staging backup with concurrent insert'

scratch=restore_test
apply_all restore_test
verify_applied restore_test
psql_db "$DEST" -c 'CREATE TABLE public.social_manual_migrations(file text primary key, sha256 text, applied_at timestamptz)'
check_original_schemas "$DEST"
[[ "$(psql_db "$DEST" -c "SELECT to_regclass('public.ca_verified_baselines') IS NULL")" == t ]]
apply_all "$DEST"
verify_applied "$DEST"
BASELINE_ORDERS=''
apply_all restore_test
verify_applied restore_test
[[ "$(psql_db restore_test -c 'SELECT count(*) FROM public.ca_verified_baselines')" == 2 ]]
[[ "$(psql_db restore_test -c 'SELECT count(*) FROM public.social_manual_migrations')" == 4 ]]
[[ "$(psql_db restore_test -c 'SELECT count(*) FROM live_records')" == 1 ]]
echo 'PASS original checksums, separate receipts, repeatable 38-43'
# A duplicate reconciliation receipt plus a missing original can have the
# correct total count. It must still be rejected. Disposable restore only.
psql_db restore_test -c "UPDATE public.social_manual_migrations SET (file,sha256)=(SELECT file,sha256 FROM public.ca_verified_baselines ORDER BY file LIMIT 1) WHERE file=(SELECT min(file) FROM public.social_manual_migrations)"
if verify_applied restore_test; then echo 'ambiguous history was accepted'; exit 1; fi
echo 'PASS duplicate history cannot mask a missing migration'
