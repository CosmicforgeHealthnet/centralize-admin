"""Runs the installed gate once for the replica test. Replaces GitHub's key,
the branch head and the registry digest of an image that was built locally."""
import importlib.util
import io
import json
import os
import sys

host, tests, tag, letter = sys.argv[1:]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


unit = load("unit", os.path.join(tests, "staging-release-gate-test.py"))
gate = load("gate", os.path.join(host, "ca-staging-release-gate.py"))
signer = unit.Signer()
image = "ghcr.io/cosmicforgehealthnet/admin-backend@sha256:" + unit.DIGEST
real = gate.docker
gate.docker = lambda *args, **kwargs: real(*(tag if a == image else a for a in args), **kwargs)
gate.signing_keys = lambda: [signer.jwk]
check = gate.check
gate.check = lambda request: check(request, head=lambda: letter * 40)
sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps({"image": image, "token": signer.token(sha=letter * 40, workflow_sha=letter * 40)}).encode() + b"\n"))
gate.serve()
