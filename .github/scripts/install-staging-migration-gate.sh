#!/usr/bin/env bash
# One-time installation of the staging release gate, as root on the host, from
# the exact reviewed bundle delivered by staging ops. Releases never run this.
# It changes no database, no container and no application.
#
# The installed history (reviewed.json) is staging-reviewed-migrations.json.
# Later releases may only add to it, with SQL that only adds to the schema.
# Run it again only to approve an exceptional migration or a new gate version.
set -euo pipefail
umask 077
[[ "$EUID" == 0 && $(hostname -s) == vmi3171522 && $# == 1 && $1 == staging ]]
id cf-staging-deploy >/dev/null
[[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' admin-server-staging-db-1) == admin-server-staging ]]
for tool in python3 git docker systemd-analyze; do command -v "$tool" >/dev/null; done
base=/usr/local/lib/ca-staging-release-gate
state=/var/lib/ca-staging-release-gate
units=/etc/systemd/system
[[ ! -L "$base" && ! -L "$state" ]]
install -d -m 0700 "$base" "$state" "$state/receipts"
files=(ca-staging-release-gate.py ca-manual-migration-window.py ca-verification-reconcile.py ca-mail-staging-ops.sh)
python3 -I ca-manual-migration-window.py staging-reviewed-migrations.json staging >/dev/null
version=$(mktemp -d "$base/release.XXXXXXXX")
install -m 0600 "${files[@]}" "$version/"
install -m 0600 staging-reviewed-migrations.json "$version/reviewed.json"
# An accepted history is never shortened or changed by installing a new gate.
if [[ -f "$state/accepted.json" ]]; then
  python3 -I - "$state/accepted.json" "$version/reviewed.json" <<'PY'
import json, sys
old, new = ({m["order"]: (m["file"], m["sha256"]) for m in json.load(open(p))["migrations"]} for p in sys.argv[1:])
if any(new.get(order) != entry for order, entry in old.items()):
    raise SystemExit("The bundle does not contain the accepted migration history.")
PY
fi
cat >"$version/ca-staging-release-gate.socket" <<'UNIT'
[Unit]
Description=Central Admin staging release gate
[Socket]
ListenStream=/run/ca-staging-release-gate.sock
Accept=yes
MaxConnections=1
SocketUser=cf-staging-deploy
SocketMode=0600
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
UNIT
cat >"$version/ca-staging-release-gate@.service" <<UNIT
[Unit]
Description=Check one Central Admin staging release
After=docker.service network-online.target
[Service]
Type=oneshot
StandardInput=socket
StandardOutput=socket
StandardError=journal
ExecStart=/usr/bin/python3 -I $version/ca-staging-release-gate.py serve
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=read-only
ProtectKernelModules=true
ProtectKernelTunables=true
RestrictSUIDSGID=true
TimeoutStartSec=27min
UMask=0077
UNIT
systemd-analyze verify "$version"/ca-staging-release-gate{.socket,@.service}
install -m 0644 "$version"/ca-staging-release-gate{.socket,@.service} "$units/"
systemctl daemon-reload
systemctl enable ca-staging-release-gate.socket
systemctl restart ca-staging-release-gate.socket
systemctl is-active --quiet ca-staging-release-gate.socket
# The earlier gate compared one fixed manifest with the running container.
if systemctl cat ca-staging-migrations.socket >/dev/null 2>&1; then systemctl disable --now ca-staging-migrations.socket; fi
echo "Installed staging release gate; reviewed history $(sha256sum "$version/reviewed.json" | cut -d' ' -f1)"
