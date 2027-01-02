#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Verify actual templates on the runner without installing anything.
sed -n "/^cat .*socket.*<<'UNIT'/,/^UNIT$/{ /^cat /d; /^UNIT$/d; p; }" install-staging-migration-gate.sh > "$tmp/ca-staging-release-gate.socket"
sed -n '/^cat .*service.*<<UNIT/,/^UNIT$/{ /^cat /d; /^UNIT$/d; s|^ExecStart=.*|ExecStart=/usr/bin/true|; p; }' install-staging-migration-gate.sh > "$tmp/ca-staging-release-gate@.service"
grep -q '^SocketMode=0600$' "$tmp/ca-staging-release-gate.socket"
grep -q '^SocketUser=cf-staging-deploy$' "$tmp/ca-staging-release-gate.socket"
XDG_RUNTIME_DIR="$tmp" systemd-analyze --user verify "$tmp"/ca-staging-release-gate{.socket,@.service}
bash -n install-staging-migration-gate.sh
if bash install-karryam-staging-lifecycle.sh --verify-package "$tmp" >/dev/null 2>&1; then exit 1; fi
python3 -I - <<'PY'
import json, runpy
from unittest.mock import patch

sha, digest, manifest = "a" * 40, "d" * 64, "e" * 64
request = json.dumps({"image": "ghcr.io/cosmicforgehealthnet/admin-backend@sha256:" + digest, "token": "t", "commit": sha}).encode()
good = f"VERIFIED {sha} {digest} {manifest}\n"
for response, success in [("", False), ("VERIFIED wrong\n", False), (good.replace("a", "b", 40), False), (good.replace("d", "c"), False), ("REFUSED MIGRATION_FAILED\n", False), (good, True)]:
    with patch("sys.stdin") as stdin, patch("socket.socket") as sock:
        stdin.buffer.read.return_value = request
        client = sock.return_value.__enter__.return_value
        client.makefile.return_value.__enter__.return_value.readline.return_value = response.encode()
        try:
            runpy.run_path("staging-migration-client.py")
        except SystemExit:
            assert not success, response
        else:
            assert success, response
        client.connect.assert_called_once_with("/run/ca-staging-release-gate.sock")
PY
for kind in service timer; do
  sed -n "/^cat .*commission[.]$kind.*<<'UNIT'/,/^UNIT$/{ /^cat /d; /^UNIT$/d; s|^ExecStart=.*|ExecStart=/usr/bin/true|; p; }" install-karryam-staging-lifecycle.sh > "$tmp/karryam-admin-commission.$kind"
done
XDG_RUNTIME_DIR="$tmp" systemd-analyze --user verify "$tmp"/karryam-admin-commission.{service,timer}
sed -n "/^cat .*commission.*<<'SCRIPT'/,/^SCRIPT$/{ /^cat /d; /^SCRIPT$/d; p; }" install-karryam-staging-lifecycle.sh > "$tmp/commission"
bash -n "$tmp/commission"
test -s "$tmp/commission"
bash -n install-karryam-worker-watch.sh
python3 -I tests/worker-watch-test.py
