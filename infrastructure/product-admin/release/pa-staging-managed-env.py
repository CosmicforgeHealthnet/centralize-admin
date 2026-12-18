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
  pa-staging-managed-env.py lint <env-file>...
    Prints "<file> <NAME>" for every quoted value and exits 1 if there is one.

Quoted values. Docker Compose strips surrounding quotes from env_file values,
but `docker run --env-file` (the release config checks) keeps them, so
KEY="15" ran fine yet failed validation as the literal "15" with quotes. The
managed files are therefore normalised to the value Compose already uses:
a value wholly inside one pair of matching quotes, with no character whose
meaning differs between the two readers (that quote, a backslash, $, #,
leading or trailing whitespace), loses its quotes. Anything else quoted is
refused by key name (never the value) so the operator fixes it by hand.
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


LINE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)=(.*)")


class QuotedValueError(ValueError):
    """A quoted value whose meaning differs between Compose and docker run (key name only)."""


def quoted_names(text):
    """Names whose value is quoted (any form); never returns values."""
    names = []
    for line in text.splitlines():
        match = LINE.fullmatch(line.rstrip("\r"))
        if match and match.group(2)[:1] in ("'", '"'):
            names.append(match.group(1))
    return names


def normalise_quotes(text):
    """Return (new_text, names) with unambiguous quoted values unquoted; refuse ambiguous ones."""
    out, names, bad = [], [], []
    for line in text.splitlines(keepends=True):
        body = line.rstrip("\r\n")
        match = LINE.fullmatch(body)
        value = match.group(2) if match else ""
        if not match or value[:1] not in ("'", '"'):
            out.append(line)
            continue
        quote, inner = value[0], value[1:-1]
        if (len(value) < 2 or value[-1] != quote or quote in inner or "\\" in inner or "$" in inner
                or "#" in inner or inner != inner.strip()):
            bad.append(match.group(1))
            out.append(line)
            continue
        out.append(match.group(1) + "=" + inner + line[len(body):])
        names.append(match.group(1))
    if bad:
        raise QuotedValueError("QUOTED_VALUE_NEEDS_OPERATOR " + ",".join(sorted(set(bad))))
    return "".join(out), names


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
        unquoted, normalised = normalise_quotes(text)
        new_text, changed = reconcile(unquoted, sets, removes)
        changed = sorted(set(changed) | set(normalised))
        target = os.path.join(out_dir, file)
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(new_text)
        print(file + (" changed " + ",".join(changed) if changed else " unchanged"))


def lint(paths):
    found = False
    for path in paths:
        with open(path, "r", encoding="utf-8", newline="") as handle:
            for name in quoted_names(handle.read()):
                print(os.path.basename(path) + " " + name)
                found = True
    return 1 if found else 0


def main():
    if len(sys.argv) >= 3 and sys.argv[1] == "lint":
        try:
            sys.exit(lint(sys.argv[2:]))
        except (OSError, UnicodeDecodeError) as exc:
            print("env lint failed: " + type(exc).__name__, file=sys.stderr)
            sys.exit(2)
    if len(sys.argv) != 4 or sys.argv[1] != "stage":
        print("usage: pa-staging-managed-env.py stage <config-root> <out-dir> | lint <env-file>...", file=sys.stderr)
        sys.exit(2)
    try:
        stage(sys.argv[2], sys.argv[3])
    except QuotedValueError as exc:
        # Key names only, never a value.
        print("managed env reconciliation failed: " + str(exc), file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        print("managed env reconciliation failed: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
