"""Invoke the fixed staging migration policy and require the deployed manifest digest."""
import hashlib
import socket
import subprocess

manifest = subprocess.check_output([
    "docker", "exec", "admin-server-staging-app-1", "cat",
    "/app/prisma/manual-migrations/manifest.json",
])
digest = hashlib.sha256(manifest.replace(b"\r", b"")).hexdigest()
with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(1200)
    client.connect("/run/ca-staging-migrations.sock")
    with client.makefile("rb") as stream:
        if stream.readline(128) != f"VERIFIED {digest}\n".encode():
            raise SystemExit("No verified staging migration receipt for this release")
print("Staging database verified against", digest)
