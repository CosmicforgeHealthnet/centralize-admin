#!/usr/bin/env bash
# Offline checks for ca-manual-migration-window.py (no database, no host).
#   bash .github/scripts/tests/ca-manual-migration-window-test.sh
set -Eeuo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
helper="$repo/.github/scripts/ca-manual-migration-window.py"
manifest="$repo/services/central-admin-api/prisma/manual-migrations/manifest.json"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
failures=0
check() { local n="$1"; shift; if "$@"; then echo "ok   - $n"; else echo "FAIL - $n"; failures=$((failures + 1)); fi; }
win() { python3 -I "$helper" "$@"; }
refuses() { ! win "$@" >/dev/null 2>&1; }

last="$(python3 -I -c 'import json,sys; print(max(e["order"] for e in json.load(open(sys.argv[1]))["migrations"]))' "$manifest")"
check 'staging default window is 27..last manifest order' bash -c "[[ \$(python3 -I '$helper' '$manifest' staging | wc -l) == $((last - 26)) && \$(python3 -I '$helper' '$manifest' staging | tail -n1 | cut -d' ' -f1) == $last ]]"
check 'production default window stays 27..37' bash -c "[[ \$(python3 -I '$helper' '$manifest' production | tail -n1 | cut -d' ' -f1) == 37 && \$(python3 -I '$helper' '$manifest' production | wc -l) == 11 ]]"
check 'through=39 includes product_action_requests and stops there' bash -c "python3 -I '$helper' '$manifest' staging 39 | tail -n1 | grep -q '^39 20261205_product_action_requests.sql [0-9a-f]\{64\}$'"
check 'every window entry matches the actual file checksum (LF)' bash -c "
  python3 -I '$helper' '$manifest' staging | while read -r o f s; do
    [[ \$(tr -d '\r' < '$repo/services/central-admin-api/prisma/manual-migrations/'\$f | sha256sum | cut -d' ' -f1) == \$s ]] || { echo \"  \$o \$f\"; exit 1; }
  done"
check 'through below 27 refused' refuses "$manifest" staging 26
check 'through beyond the manifest refused' refuses "$manifest" staging $((last + 1))
check 'non-numeric through refused' refuses "$manifest" staging 'x;id'
check 'unknown target refused' refuses "$manifest" prod

mutate() { python3 -I -c "import json,sys; m=json.load(open(sys.argv[1])); $1; json.dump(m,open(sys.argv[2],'w'))" "$manifest" "$work/m.json"; }
mutate 'm["migrations"]=[e for e in m["migrations"] if e["order"]!=38]'
check 'gap in orders refused' refuses "$work/m.json" staging
mutate '[e.update(sha256="0"*64) for e in m["migrations"] if e["order"]==33]'
check 'rewritten reviewed entry (33) refused' refuses "$work/m.json" staging
mutate '[e.update(file="../../etc/passwd") for e in m["migrations"] if e["order"]==39]'
check 'unsafe file name refused' refuses "$work/m.json" staging
mutate 'm["migrations"].append(dict(order=39,file="20991231_dup.sql",sha256="a"*64))'
check 'duplicate order refused' refuses "$work/m.json" staging
mutate 'm["migrations"].append(dict(order=max(e["order"] for e in m["migrations"])+1,file="20991231_next.sql",sha256="a"*64))'
check 'a new appended order joins the staging window automatically' bash -c "[[ \$(python3 -I '$helper' '$work/m.json' staging | tail -n1 | cut -d' ' -f2) == 20991231_next.sql ]]"
check '... but not the production default window' bash -c "[[ \$(python3 -I '$helper' '$work/m.json' production | tail -n1 | cut -d' ' -f1) == 37 ]]"
printf '{' > "$work/bad.json"
check 'malformed manifest refused' refuses "$work/bad.json" staging

bash -n "$repo/.github/scripts/ca-mail-staging-ops.sh"
check 'ops script loads the window from the bundled manifest, not a hardcoded range' bash -c "
  grep -q 'ca-manual-migration-window.py\" \"\$BUNDLE_DIR/manifest.json\"' '$repo/.github/scripts/ca-mail-staging-ops.sh' &&
  ! grep -q '^  \"3[0-9] 2026' '$repo/.github/scripts/ca-mail-staging-ops.sh'"
check 'workflow bundles the helper and the manifest of the same commit' bash -c "
  grep -q 'ca-manual-migration-window.py' '$repo/.github/workflows/ca-mail-staging-ops.yml' &&
  grep -q 'manual-migrations\" manifest.json' '$repo/.github/workflows/ca-mail-staging-ops.yml'"

echo; (( failures == 0 )) && echo 'all checks passed' || { echo "$failures check(s) failed"; exit 1; }
