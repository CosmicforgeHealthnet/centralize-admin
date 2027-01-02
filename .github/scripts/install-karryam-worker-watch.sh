#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" == 0 && $(hostname -s) == vmi3171522 && $# == 1 && $1 == staging ]]
lib=/usr/local/lib/karryam-admin-lifecycle
units=/etc/systemd/system
[[ $(stat -c %u "$lib") == 0 && ! -L "$lib" && -z $(find "$lib" -maxdepth 0 -perm /022 -print) ]]
install -m 0700 karryam-worker-watch.py "$lib/"
cat >"$units/karryam-admin-worker-watch.service" <<'UNIT'
[Unit]
Description=Restore missing staging Karryam worker from certified release
After=docker.service
OnFailure=karryam-admin-lifecycle-alert.service
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -I /usr/local/lib/karryam-admin-lifecycle/karryam-worker-watch.py
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/run/lock /srv/cosmicforge/staging/run/pic
RestrictAddressFamilies=AF_UNIX
TimeoutStartSec=2min
UNIT
cat >"$units/karryam-admin-worker-watch.timer" <<'UNIT'
[Unit]
Description=Check the staging Karryam feed worker after reboot and every five minutes
[Timer]
OnBootSec=2min
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
UNIT
chmod 0644 "$units"/karryam-admin-worker-watch.{service,timer}
systemd-analyze verify "$units"/karryam-admin-worker-watch.{service,timer}
systemctl daemon-reload
systemctl enable --now karryam-admin-worker-watch.timer
systemctl start karryam-admin-worker-watch.service
systemctl is-active --quiet karryam-admin-worker-watch.timer
