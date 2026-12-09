#!/usr/bin/env python3
"""The manual migrations ca-mail-staging-ops.sh may apply, read from the
manifest of the exact commit the workflow runs (bundled as manifest.json).

  ca-manual-migration-window.py <manifest.json> <staging|production> [through]

Prints one "order file sha256" line per migration, from FIRST_ORDER up to
`through` (default: the last manifest order on staging; 37 on production, so a
production run never picks up a newer migration unless asked for explicitly).

Fails closed when the manifest is malformed, orders are not contiguous, a file
name or checksum is unsafe, `through` is outside the manifest, or an already
reviewed entry (PINNED) was rewritten.
"""
import json
import re
import sys

FIRST_ORDER = 27
PRODUCTION_DEFAULT_THROUGH = 37
# Reviewed entries 27-37: the manifest may grow, never rewrite these.
PINNED = {
    27: ("20261024_add_cosmicforge_mail_m1_m6.sql", "a3b7d61f61fb815affb4f617481d878472d099ed48db43d60f2e52e9022ec9f0"),
    28: ("20261025_add_admin_sessions_mfa.sql", "e8d1b5537677367aed24c2a09191bb95568cde2ad14d6b4d62c6fa083adbf883"),
    29: ("20261026_mail_step_up_session_binding.sql", "5bfc3b52d1eb6d4dd957d139045f1bddecb00f818c2d856997c30be8cdf56fbf"),
    30: ("20261027_mail_m7_broadcasts_automation.sql", "88c17ea2ca3f835f2eeb5ee4213da76a0751ccd373cedc20238f51a36232e65f"),
    31: ("20261028_mail_m8_product_integration.sql", "c526d300c48ed6e406b6cd4ea6532e32f738c81ebdd4fa1da68bcddb11abff94"),
    32: ("20261029_mail_m9_operations.sql", "a3bf88806a0a74bc2d06ddce972fa56f6cf2c0c6580270e9d4bf91c402686447"),
    33: ("20261030_mail_m10_rollout.sql", "1bc07e19b8fe54837c0b2c5ff1199c7dc2841bfa4e5be37fdeb9f305ab7a1753"),
    34: ("20261031_account_setup_tokens.sql", "364fa19c3b9bdd6844dcfe068a4f63e6952d8a6d631b354f0416317b9bf9a613"),
    35: ("20261101_mail_spec_gap_closure.sql", "efc3c863c21ba0413a9d239ea53de50cf2837c3ba456caa622776ed65818f5b4"),
    36: ("20261102_mail_user_preferences.sql", "f99c79176acf7a3f36e154d742ff487943e485413d88472a20731be1848ab3ea"),
    37: ("20261103_mail_final_gap_closure.sql", "70952bf8a685cfe04e230b522fa103f343cdacd36c97c25b1dba5f04f350d8e6"),
}
FILE = re.compile(r"[0-9]{8}_[a-z0-9_]{1,100}\.sql")
SHA = re.compile(r"[0-9a-f]{64}")


def window(manifest, target, through=None):
    if target not in ("staging", "production"):
        raise ValueError("target must be staging or production")
    entries = manifest.get("migrations") if isinstance(manifest, dict) else None
    if not isinstance(entries, list):
        raise ValueError("manifest has no migrations list")
    selected = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("order"), int) or isinstance(entry.get("order"), bool):
            raise ValueError("malformed manifest entry")
        order, file, sha = entry["order"], entry.get("file"), entry.get("sha256")
        if order < FIRST_ORDER:
            continue
        if not isinstance(file, str) or not FILE.fullmatch(file) or not isinstance(sha, str) or not SHA.fullmatch(sha):
            raise ValueError("unsafe file name or checksum at order %d" % order)
        if order in selected:
            raise ValueError("duplicate order %d" % order)
        selected[order] = (file, sha)
    if not selected:
        raise ValueError("no migrations from order %d" % FIRST_ORDER)
    last = max(selected)
    if sorted(selected) != list(range(FIRST_ORDER, last + 1)):
        raise ValueError("manifest orders from %d are not contiguous" % FIRST_ORDER)
    if len({f for f, _ in selected.values()}) != len(selected):
        raise ValueError("duplicate file name")
    for order, pinned in PINNED.items():
        if selected.get(order) != pinned:
            raise ValueError("reviewed entry %d differs from the pinned file/checksum" % order)
    if through is None:
        through = last if target == "staging" else PRODUCTION_DEFAULT_THROUGH
    if not (FIRST_ORDER <= through <= last):
        raise ValueError("through must be between %d and %d" % (FIRST_ORDER, last))
    return [(order, *selected[order]) for order in range(FIRST_ORDER, through + 1)]


def main():
    if len(sys.argv) not in (3, 4):
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        sys.exit(2)
    through = None
    if len(sys.argv) == 4 and sys.argv[3] != "":
        if not re.fullmatch(r"[0-9]{1,4}", sys.argv[3]):
            print("through must be a manifest order", file=sys.stderr)
            sys.exit(2)
        through = int(sys.argv[3])
    try:
        with open(sys.argv[1], encoding="utf-8") as handle:
            rows = window(json.load(handle), sys.argv[2], through)
    except (OSError, ValueError) as exc:
        print("manual migration window refused: %s" % exc, file=sys.stderr)
        sys.exit(1)
    # Plain LF on every platform: the ops script reads these lines with mapfile.
    sys.stdout.buffer.write("".join("%d %s %s\n" % row for row in rows).encode("ascii"))


if __name__ == "__main__":
    main()
