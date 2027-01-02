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
# Enables the daily timer, the inbox path and the 45-second fallback timer after a dry run.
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
UNIT=hq-cfmeet-bridge-credentials

die() { echo "BLOCKED: $*" >&2; exit 1; }
[[ "$(id -u)" == 0 ]] || die "run as root"
[[ -f "$TOOL_SRC" ]] || die "missing $TOOL_SRC"
command -v python3 >/dev/null || die "python3 is required"
command -v openssl >/dev/null || die "the openssl CLI is required"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' || die "python3 >= 3.8 is required"

echo "== installing the HQ CF Meet Bridge credential agent"
install -d -o root -g root -m 0755 /opt/cosmicforge "$PREFIX"
staged_tool="$(mktemp "$PREFIX/.agent.XXXXXX")"
trap 'rm -f -- "$staged_tool"' EXIT
install -o root -g root -m 0755 "$TOOL_SRC" "$staged_tool"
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

# Keep the deployed agent's trusted configuration when upgrading without overrides.
env_file="$ETC/agent.env"
if [[ ! -e "$env_file" || -n "${ROTATION_ROOT:-}${PA_CONFIG_ROOT:-}${PA_HOST_ROOT:-}${PA_BUNDLE:-}" ]]; then
  : > "$env_file.tmp"
  for v in ROTATION_ROOT PA_CONFIG_ROOT PA_HOST_ROOT PA_BUNDLE; do
    if [[ -n "${!v:-}" ]]; then printf '%s=%s\n' "$v" "${!v}" >> "$env_file.tmp"; fi
  done
  chmod 0600 "$env_file.tmp"; mv -f "$env_file.tmp" "$env_file"
fi
set -a
# shellcheck disable=SC1090
. "$env_file"
set +a
SPOOL="${ROTATION_ROOT:-/var/lib/cfmeet-bridge-rotation}"
[[ "$SPOOL" =~ ^/[a-zA-Z0-9._/-]+$ ]] || die "ROTATION_ROOT must be an absolute systemd-safe path"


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
cat > "/etc/systemd/system/$UNIT.path.tmp" <<EOF
[Unit]
Description=Process inbound CF Meet credential messages

[Path]
PathChanged=$SPOOL/cfmeet-to-hq
Unit=$UNIT.service

[Install]
WantedBy=paths.target
EOF
cat > "/etc/systemd/system/$UNIT-poll.timer.tmp" <<EOF
[Unit]
Description=Reconcile the credential spool if a path wakeup is missed

[Timer]
OnBootSec=45s
OnUnitInactiveSec=45s
AccuracySec=1s
Unit=$UNIT.service

[Install]
WantedBy=timers.target
EOF
for f in "$UNIT.service" "$UNIT.timer" "$UNIT.path" "$UNIT-poll.timer"; do
  chmod 0644 "/etc/systemd/system/$f.tmp"
  mv -f "/etc/systemd/system/$f.tmp" "/etc/systemd/system/$f"
done

echo "== dry run (changes nothing)"
python3 "$staged_tool" run --dry-run || die "agent dry run failed; see the JSON reason above"
mv -f -- "$staged_tool" "$TOOL"

if [[ "${HQ_BCR_SKIP_SYSTEMD:-0}" != 1 ]]; then
  systemctl daemon-reload
  systemctl enable --now "$UNIT.timer" "$UNIT.path" "$UNIT-poll.timer" >/dev/null
  systemctl is-active "$UNIT.timer" "$UNIT.path" "$UNIT-poll.timer"
fi
echo "installed: $TOOL, daily timer, inbox path and fallback timer. Status: python3 $TOOL status"
