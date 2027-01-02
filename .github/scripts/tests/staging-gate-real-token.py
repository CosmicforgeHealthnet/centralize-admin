"""The gate's identity rules against a token GitHub really issued to this job.

Signature, GitHub's published keys, issuer, repository, owner and the subject
are the real ones. Only what names another job (workflow, branch, environment)
is replaced by what this job must say. Nothing here can request a release: the
audience names an image that does not exist. The token itself is never printed.
"""
import importlib.util
import json
import os
import urllib.request

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("gate", os.path.join(here, "..", "ca-staging-release-gate.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

digest = "0" * 64
request = urllib.request.Request(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=ca-staging-release:" + digest, headers={"Authorization": "bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
with urllib.request.urlopen(request, timeout=30) as response:
    token = json.loads(response.read())["value"]
claims = json.loads(gate.b64(token.split(".")[1]))
shown = ("iss", "sub", "repository", "repository_id", "repository_owner_id", "ref", "ref_type", "environment", "runner_environment", "workflow_ref", "event_name")
print(json.dumps({k: claims.get(k) for k in shown}, indent=1))

ref = os.environ["GITHUB_REF"]
del gate.CLAIMS["environment"]
gate.CLAIMS.update(ref=ref, workflow_ref=os.environ["GITHUB_WORKFLOW_REF"])
gate.SUBJECTS = tuple(s.replace(":environment:staging", ":ref:" + ref) for s in gate.SUBJECTS)
who = gate.identity(token, digest)
if who["sha"] != os.environ["GITHUB_SHA"]:
    raise SystemExit("the token names another commit")
print("the gate's rules match a real GitHub token")
