#!/usr/bin/env bash
# Install from the exact reviewed staging bundle delivered by staging ops.
# Socket clients may request only the pinned window. No input is interpreted.
set -euo pipefail
umask 077
[[ "$EUID" == 0 && $(hostname -s) == vmi3171522 && $# == 1 && $1 == staging ]]
id cf-staging-deploy >/dev/null
[[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' admin-server-staging-db-1) == admin-server-staging ]]
base=/usr/local/lib/ca-staging-migrations
units=/etc/systemd/system
[[ ! -L "$base" ]]
install -d -m 0700 "$base"
pin=$(sha256sum manifest.json | cut -d' ' -f1)
python3 -I ca-manual-migration-window.py manifest.json staging >/dev/null
version=$(mktemp -d "$base/release.XXXXXXXX")
install -m 0600 ca-manual-migration-window.py ca-verification-reconcile.py ca-mail-staging-ops.sh manifest.json "$version/"
cat >"$version/run" <<'RUN'
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Reject images with an unreviewed window, including rollbacks that omit
# an already applied migration. Never fetch SQL from the invoking client.
pin=$(sha256sum manifest.json | cut -d' ' -f1)
live=$(docker exec admin-server-staging-app-1 cat /app/prisma/manual-migrations/manifest.json | tr -d '\r' | sha256sum | cut -d' ' -f1)
[[ $pin == "$live" ]]
CA_RECONCILE_VERIFICATION=true bash ca-mail-staging-ops.sh --migrate-apply >&2
printf 'VERIFIED %s\n' "$pin"
RUN
chmod 0700 "$version/run"
cat >"$version/ca-staging-migrations.socket" <<'UNIT'
[Unit]
Description=Central Admin staging migration check
[Socket]
ListenStream=/run/ca-staging-migrations.sock
Accept=yes
MaxConnections=1
SocketUser=cf-staging-deploy
SocketMode=0600
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
UNIT
cat >"$version/ca-staging-migrations@.service" <<UNIT
[Unit]
Description=Reconcile the approved Central Admin staging migration window
After=docker.service
[Service]
Type=oneshot
StandardInput=socket
StandardOutput=socket
StandardError=journal
ExecStart=$version/run
NoNewPrivileges=true
PrivateTmp=true
TimeoutStartSec=20min
UMask=0077
UNIT
systemd-analyze verify "$version"/ca-staging-migrations{.socket,@.service}
install -m 0644 "$version"/ca-staging-migrations{.socket,@.service} "$units/"
systemctl daemon-reload
systemctl enable --now ca-staging-migrations.socket
systemctl is-active --quiet ca-staging-migrations.socket
echo "Installed staging manifest $pin"
