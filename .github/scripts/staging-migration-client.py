"""Ask the root-owned staging gate to check one release, before it is started.

Reads {"image": "...@sha256:...", "token": "<GitHub identity token>"} from
stdin. Exits 0 only on a receipt for exactly this commit and image.
"""
import json
import re
import socket
import sys

SOCKET = "/run/ca-staging-release-gate.sock"
request = json.loads(sys.stdin.buffer.read(20_000))
digest = request["image"].rsplit("@sha256:", 1)[1]
with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(1700)
    try:
        client.connect(SOCKET)
    except OSError as error:
        raise SystemExit("The staging release gate is not installed on the host yet (docs/hq/deployment-runbook.md). Nothing was changed.") from error
    client.sendall(json.dumps({"image": request["image"], "token": request["token"]}).encode() + b"\n")
    with client.makefile("rb") as stream:
        answer = stream.readline(600).decode("ascii", "replace").strip()
receipt = re.fullmatch(r"VERIFIED ([0-9a-f]{40}) ([0-9a-f]{64}) ([0-9a-f]{64})", answer)
if not receipt or receipt.group(1) != request["commit"] or receipt.group(2) != digest:
    raise SystemExit("No verified staging migration receipt for this release: " + (answer[:400] or "no answer"))
print("Staging database verified for commit", receipt.group(1), "image", digest, "manifest", receipt.group(3))
