#!/usr/bin/env bash
# The deployment user may supply bytes, never root commands or filenames.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
releases=/opt/karrygo/releases
lib=/usr/local/lib/karryam-admin-lifecycle
units=/etc/systemd/system
config=/etc/karryam-admin-lifecycle
pins() {
  cat <<'PINS'
efede9af61a5263a280427ae03d792297a6857556c34e2ca3dcc4472e428afe7  hq-staging-policy
e5f1156d94ab43b1371349c7d1b8aee2b8995830b1288fba599dbd74ca51d6fa  promote-karryam-read-policy.py
8f23f5a47640cc149fb011eec1dc739a3b20bf0ddb513175d61404e40d9c9ee5  recover-karryam-read-pilot.py
eea7a4cd57efe31a542d36f50368a49753ea5a5da6d0d81c43df481c59fc58a2  karryam-admin-lifecycle-alert.service
32d1e4a839edf7d81a2512bee7b9ff5080f27347337a3c5931d14439178a4b12  karryam-admin-lifecycle.service
485b85cc3cf4ddc56ba9346aac66879d886189b4cc8ae47ccca720a92c4b17dc  karryam-admin-lifecycle.timer
PINS
}
if [[ ${1:-} == --verify-package && $# == 2 ]]; then
  cd "$2"
  pins | sha256sum --strict -c -
  exit
fi
[[ $# == 1 && $1 == staging && $EUID == 0 && $(hostname -s) == vmi3171522 ]]
docker inspect -f '{{.State.Running}}' karrygo-admin-backoffice-service | grep -qx true
exec 8>/run/lock/karryam-staging-install.lock
flock -w 30 8
tmp=$(mktemp -d /run/karryam-staging.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
# Read as the unprivileged publisher. Limit each copy before checking the
# protected copy against independent pins. Never extract publisher archives.
# Other products may advance staging while CI runs. Accept any published
# staging package with exactly the independently approved checksums.
source_dir=
expected=$(pins | sha256sum | cut -d' ' -f1)
for candidate in "$releases"/*/lifecycle; do
  [[ $candidate =~ ^/opt/karrygo/releases/[a-f0-9]{40}/lifecycle$ ]] || continue
  stamp=$(timeout 3 runuser -u deploy -- head -c 2048 "$candidate/lifecycle.sha256" 2>/dev/null | sha256sum | cut -d' ' -f1) || continue
  [[ $stamp == "$expected" ]] || continue
  source_dir=$candidate
  break
done
[[ -n $source_dir ]] || { echo 'No published staging package matches the approved checksums.'; exit 1; }
while read -r hash file; do
  timeout 30 runuser -u deploy -- head -c 40000000 -- "$source_dir/$file" > "$tmp/$file"
done < <(pins)
(cd "$tmp"; pins | sha256sum --strict -c -)
for d in "$lib" "$config" "$units"; do
  [[ ! -L "$d" ]]
  if [[ -d "$d" ]]; then
    [[ $(stat -c %u "$d") == 0 && -z $(find "$d" -maxdepth 0 -perm /022 -print) ]]
  fi
done
[[ -d $lib ]] || install -d -m 0755 "$lib"
[[ -d $config ]] || install -d -m 0700 "$config"
# Fail closed on unmanaged replacements, including running older packages.
for phase in check install; do
  while read -r hash file; do
    case "$file" in
      *.service|*.timer) target=$units/$file; mode=0644 ;;
      *) target=$lib/$file; mode=0755 ;;
    esac
    [[ ! -L "$target" ]]
    if [[ -e "$target" ]]; then
      [[ -f "$target" && $(stat -c %u "$target") == 0 && -z $(find "$target" -maxdepth 0 -perm /022 -print) ]]
      cmp -s "$tmp/$file" "$target" || { echo "Unmanaged version of $file. Installation held."; exit 1; }
    elif [[ $phase == install ]]; then
      install -m "$mode" "$tmp/$file" "$target"
    fi
  done < <(pins)
done
# The protected files can arrive after the package (for example via a
# secret manager). Retry commissioning until verified once. Never override
# manual suspension of a commissioned timer.
cat >"$tmp/commission" <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail
umask 077
config=/etc/karryam-admin-lifecycle
units=/etc/systemd/system
lib=/usr/local/lib/karryam-admin-lifecycle
marker=/var/lib/karryam-admin-lifecycle/commissioned
[[ ! -e $marker ]] || exit 0
[[ $(hostname -s) == vmi3171522 ]]
for file in "$config/renewal.json" "$config/promotion.json" "$units/karryam-admin-lifecycle.service.d/mounts.conf"; do
  [[ -f "$file" && ! -L "$file" && $(stat -c %u "$file") == 0 && -z $(find "$file" -maxdepth 0 -perm /022 -print) ]] ||
    { echo "Missing or unsafe protected $file"; exit 1; }
done
KARRYGO_DEPLOY_ENVIRONMENT=staging "$lib/hq-staging-policy" lifecycle -check-only -config "$config/renewal.json"
systemctl daemon-reload
systemctl enable --now karryam-admin-lifecycle.timer
systemctl is-active --quiet karryam-admin-lifecycle.timer
touch "$marker"
SCRIPT
cat >"$tmp/karryam-admin-commission.service" <<'UNIT'
[Unit]
Description=Commission authorized staging renewal
After=docker.service network-online.target
OnFailure=karryam-admin-lifecycle-alert.service
ConditionPathExists=!/var/lib/karryam-admin-lifecycle/commissioned
[Service]
Type=oneshot
ExecStart=/usr/local/lib/karryam-admin-lifecycle/commission
StateDirectory=karryam-admin-lifecycle
StateDirectoryMode=0700
TimeoutStartSec=14min
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
UNIT
cat >"$tmp/karryam-admin-commission.timer" <<'UNIT'
[Unit]
Description=Retry Karryam staging renewal commissioning
[Timer]
OnCalendar=hourly
Persistent=true
RandomizedDelaySec=1min
[Install]
WantedBy=timers.target
UNIT
install -m 0755 "$tmp/commission" "$lib/"
install -m 0644 "$tmp"/karryam-admin-commission.* "$units/"
systemd-analyze verify "$units"/karryam-admin-lifecycle{,-alert}.service "$units"/karryam-admin-lifecycle.timer "$units"/karryam-admin-commission.{service,timer}
systemctl daemon-reload
echo KARRYAM_LIFECYCLE_PACKAGE_VERIFIED
systemctl enable --now karryam-admin-commission.timer
missing=0
for file in "$config/renewal.json" "$config/promotion.json" "$units/karryam-admin-lifecycle.service.d/mounts.conf"; do
  if [[ ! -f $file ]]; then
    echo "::warning::Commissioning held. Missing protected $file"
    missing=1
  fi
done
if (( missing )); then
  systemctl start karryam-admin-lifecycle-alert.service
  exit 0
fi
systemctl start karryam-admin-commission.service
systemctl is-active --quiet karryam-admin-lifecycle.timer
echo KARRYAM_LIFECYCLE_TIMER_ACTIVE
