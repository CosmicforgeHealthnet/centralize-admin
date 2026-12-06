#!/usr/bin/env bash
# Installs the HQ side of the CF Meet Admin Bridge credential rotation
# protocol v1 (docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md)
# on the HQ staging host. Root, idempotent: re-running upgrades the tool and
# the systemd units and never touches keys, state, the spool contents, the
# audit log or an existing backup key.
#
#   sudo bash infrastructure/product-admin/staging/bridge-credentials/install.sh
#
# Called at the end of infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh
# (after cfmeet-admin.env, the secrets and the networks exist). Safe before
# that too: the dry run then reports the agent INACTIVE and changes nothing.
#
# Installs:
#   /opt/cosmicforge/hq-cfmeet-bridge-credentials/hq_cfmeet_bridge_credentials.py  root 0755
#   /etc/systemd/system/hq-cfmeet-bridge-credentials.service  (Type=oneshot, run)
#   /etc/systemd/system/hq-cfmeet-bridge-credentials.timer    (daily, RandomizedDelaySec=1h, Persistent=true)
#   /etc/hq-cfmeet-bridge-credentials/backup.key   root 0400 (created once; copy it to the offline vault)
#   /var/lib/hq-cfmeet-bridge-credentials/         root 0700 (state, staged keys, backups)
#   /var/log/hq-cfmeet-bridge-credentials/audit.jsonl  root 0600, chattr +a where supported
#   /var/lib/cfmeet-bridge-rotation/{hq-to-cfmeet,cfmeet-to-hq}{,/processed,/rejected},secrets  root 0700 (shared spool;
#       the CF Meet agent may have created it first: either order is fine)
#   /var/lib/cfmeet-bridge-rotation/status         root 0755 (read-only bind mount into cfmeet-admin)
# Then enables the timer and runs `run --dry-run`, printing its JSON report.
#
# Environment (tests and non-default hosts only): ROTATION_ROOT, PA_CONFIG_ROOT,
# PA_HOST_ROOT, PA_BUNDLE are written to /etc/hq-cfmeet-bridge-credentials/agent.env
# when set; HQ_BCR_SKIP_SYSTEMD=1 skips systemctl (container rehearsal).
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOL_SRC="$HERE/hq_cfmeet_bridge_credentials.py"
PREFIX=/opt/cosmicforge/hq-cfmeet-bridge-credentials
TOOL="$PREFIX/hq_cfmeet_bridge_credentials.py"
ETC=/etc/hq-cfmeet-bridge-credentials
STATE=/var/lib/hq-cfmeet-bridge-credentials
LOG=/var/log/hq-cfmeet-bridge-credentials
SPOOL="${ROTATION_ROOT:-/var/lib/cfmeet-bridge-rotation}"
UNIT=hq-cfmeet-bridge-credentials

die() { echo "BLOCKED: $*" >&2; exit 1; }
[[ "$(id -u)" == 0 ]] || die "run as root"
[[ -f "$TOOL_SRC" ]] || die "missing $TOOL_SRC"
command -v python3 >/dev/null || die "python3 is required"
command -v openssl >/dev/null || die "the openssl CLI is required"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' || die "python3 >= 3.8 is required"

echo "== installing the HQ CF Meet Bridge credential agent"
install -d -o root -g root -m 0755 /opt/cosmicforge "$PREFIX"
install -o root -g root -m 0755 "$TOOL_SRC" "$TOOL"
install -d -o root -g root -m 0700 "$ETC" "$STATE" "$LOG"
[[ -e "$LOG/audit.jsonl" ]] || install -o root -g root -m 0600 /dev/null "$LOG/audit.jsonl"
if command -v chattr >/dev/null && ! lsattr -d "$LOG/audit.jsonl" 2>/dev/null | awk '{print $1}' | grep -q a; then
  chattr +a "$LOG/audit.jsonl" 2>/dev/null && echo "audit log is append-only (chattr +a)" || echo "note: chattr +a not supported on this filesystem; the agent still only appends"
fi

# Backup key: created once, never rotated by this script.
if [[ ! -s "$ETC/backup.key" ]]; then
  openssl rand -base64 48 > "$ETC/backup.key.tmp"
  chown root:root "$ETC/backup.key.tmp"; chmod 0400 "$ETC/backup.key.tmp"
  mv -f "$ETC/backup.key.tmp" "$ETC/backup.key"
  echo "created $ETC/backup.key (root 0400): copy it to the operator vault; backups cannot be restored without it"
fi

# Optional path overrides for the service.
: > "$ETC/agent.env.tmp"
for v in ROTATION_ROOT PA_CONFIG_ROOT PA_HOST_ROOT PA_BUNDLE; do
  if [[ -n "${!v:-}" ]]; then printf '%s=%s\n' "$v" "${!v}" >> "$ETC/agent.env.tmp"; fi
done
chmod 0600 "$ETC/agent.env.tmp"; mv -f "$ETC/agent.env.tmp" "$ETC/agent.env"

# Shared spool: root 0700, except status/ (0755, files 0644, no secrets) which
# cfmeet-admin reads through a read-only bind mount. Tolerates the CF Meet
# agent (or Docker's create_host_path) having created any of it first.
install -d -o root -g root -m 0700 "$SPOOL"
chmod 0700 "$SPOOL"
# The full shared layout (identical to the CF Meet agent's SPOOL_DIRS): either
# agent's dry run refuses a spool missing any of these, whichever side installed first.
for d in hq-to-cfmeet hq-to-cfmeet/processed hq-to-cfmeet/rejected          cfmeet-to-hq cfmeet-to-hq/processed cfmeet-to-hq/rejected secrets; do
  install -d -o root -g root -m 0700 "$SPOOL/$d"
  chmod 0700 "$SPOOL/$d"
done
install -d -o root -g root -m 0755 "$SPOOL/status"
chmod 0755 "$SPOOL/status"

cat > "/etc/systemd/system/$UNIT.service.tmp" <<EOF
[Unit]
Description=HQ CF Meet Admin Bridge credential rotation (protocol v1, HQ side)
Documentation=file:$PREFIX
After=docker.service network-online.target
Wants=docker.service

[Service]
Type=oneshot
User=root
UMask=0077
EnvironmentFile=-$ETC/agent.env
ExecStart=/usr/bin/env python3 $TOOL run
TimeoutStartSec=45min
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
Nice=10
EOF
cat > "/etc/systemd/system/$UNIT.timer.tmp" <<EOF
[Unit]
Description=Daily HQ CF Meet Admin Bridge credential rotation pass

[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=true
Unit=$UNIT.service

[Install]
WantedBy=timers.target
EOF
for f in service timer; do
  chmod 0644 "/etc/systemd/system/$UNIT.$f.tmp"
  mv -f "/etc/systemd/system/$UNIT.$f.tmp" "/etc/systemd/system/$UNIT.$f"
done

if [[ "${HQ_BCR_SKIP_SYSTEMD:-0}" != 1 ]]; then
  systemctl daemon-reload
  systemctl enable --now "$UNIT.timer" >/dev/null
  echo "timer: $(systemctl is-enabled "$UNIT.timer") / $(systemctl is-active "$UNIT.timer"); next: $(systemctl show -p NextElapseUSecRealtime --value "$UNIT.timer" 2>/dev/null || echo unknown)"
fi

echo "== dry run (changes nothing)"
set -a
# shellcheck disable=SC1091
[[ -s "$ETC/agent.env" ]] && . "$ETC/agent.env"
set +a
rc=0
python3 "$TOOL" run --dry-run || rc=$?
if [[ "$rc" == 0 ]]; then
  echo "installed: $TOOL, $UNIT.service + $UNIT.timer (daily). Status: python3 $TOOL status"
else
  echo "BLOCKED: the dry run failed (exit $rc); see the JSON reason above" >&2
fi
exit "$rc"
