#!/usr/bin/python3 -I
"""Reviewed, non-secret keys the root capability keeps in the staging env files.

This file is part of the root-installed capability bundle. Changing a value
here therefore takes effect only after a reviewed capability reinstallation
(ca-mail-staging-ops.yml, install-product-admin-staging-capability), never
from an ordinary staging push.

Only the keys named below are ever touched. Every other line of an operator
env file is preserved byte for byte. No secret, URL, path or credential may be
managed here: names and values are checked against a strict pattern.

Usage (root, from pa-staging-ops.sh auto-deploy):
  pa-staging-managed-env.py stage <config-root> <out-dir>
    Writes a reconciled copy of each managed env file into <out-dir> and
    prints one line per file: "<file> unchanged" or "<file> changed <names>".
"""
import os
import re
import sys

# file -> (keys to set, keys to remove)
MANAGED = {
    "product-integration-core.env": (
        # Karryam commands need the HQ sections claim (and an HQ approval for R3/R4).
        {"PIC_HQ_GOVERNED_PRODUCTS": "karryam"},
        (),
    ),
    "karryam-admin.env": (
        # Every pinned source command is available; HQ sections and approvals govern use.
        {"KARRYAM_ADMIN_ENABLED_COMMANDS": "*"},
        # Retired: permissions come from HQ sections on each delegation.
        ("KARRYAM_ADMIN_ROLE_MAP",),
    ),
}

MARKER = "# Managed by the reviewed staging capability (pa-staging-managed-env.py)."
NAME = re.compile(r"[A-Z][A-Z0-9_]{1,63}")
VALUE = re.compile(r"[A-Za-z0-9*,._-]{1,256}")
SECRETISH = re.compile(r"(PASSWORD|SECRET|TOKEN|KEY|URL|FILE|CERT|DSN|ORIGIN|ADDRESS)")


def check_policy():
    for file, (sets, removes) in MANAGED.items():
        if not re.fullmatch(r"[a-z-]+\.env", file):
            raise ValueError("invalid managed file name")
        for name in (*sets, *removes):
            if not NAME.fullmatch(name):
                raise ValueError("invalid managed key name")
        for name, value in sets.items():
            if SECRETISH.search(name) or not VALUE.fullmatch(value):
                raise ValueError("managed keys must be non-secret plain values")
        if set(sets) & set(removes):
            raise ValueError("a key cannot be both set and removed")


def reconcile(text, sets, removes):
    """Return (new_text, changed_names). Preserves every unmanaged line."""
    managed = set(sets) | set(removes)
    current = {}
    kept = []
    for line in text.splitlines(keepends=True):
        match = re.match(r"([A-Za-z_][A-Za-z0-9_]*)=", line)
        if match and match.group(1) in managed:
            current.setdefault(match.group(1), []).append(line.rstrip("\r\n")[len(match.group(1)) + 1:])
            continue
        kept.append(line)
    changed = []
    for name, value in sets.items():
        if current.get(name) != [value]:
            changed.append(name)
    for name in removes:
        if name in current:
            changed.append(name)
    if not changed:
        return text, []
    out = "".join(kept)
    if out and not out.endswith("\n"):
        out += "\n"
    if sets:
        if MARKER not in out:
            out += MARKER + "\n"
        out +="".join(name + "=" + value + "\n" for name, value in sets.items())
    return out, sorted(changed)


def stage(config_root, out_dir):
    check_policy()
    for file, (sets, removes) in MANAGED.items():
        source = os.path.join(config_root, file)
        with open(source, "r", encoding="utf-8", newline="") as handle:
            text = handle.read()
        new_text, changed = reconcile(text, sets, removes)
        target = os.path.join(out_dir, file)
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(new_text)
        print(file + (" changed " + ",".join(changed) if changed else " unchanged"))


def main():
    if len(sys.argv) != 4 or sys.argv[1] != "stage":
        print("usage: pa-staging-managed-env.py stage <config-root> <out-dir>", file=sys.stderr)
        sys.exit(2)
    try:
        stage(sys.argv[2], sys.argv[3])
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        print("managed env reconciliation failed: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
