// Regression coverage for the root capability's request and image-evidence contract.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../../product-admin/release/pa-staging-capability.py", import.meta.url));

test("root capability accepts legacy and stateless GitHub tokens, rejects unsafe input, and checks image evidence", () => {
  const script = String.raw`
import importlib.util
import io
import json
import sys
import zipfile

spec = importlib.util.spec_from_file_location("capability", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

req = dict(op="deploy", sha="a"*40, run="123-1", user="github-actions[bot]",
           pic=m.PREFIX+"product-integration-core@sha256:"+"b"*64,
           karryam=m.PREFIX+"karryam-admin@sha256:"+"c"*64,
           cfmeet=m.PREFIX+"cfmeet-admin@sha256:"+"d"*64, token="")
for token in ("ghs_"+"x"*36, "ghs_12345_"+"a"*120+"."+"b"*300+"."+"c"*86,
              "opaque_-abc.123~+/="):
    data = dict(req, token=token)
    assert m.validate(data)["GHCR_TOKEN"] == token
for token in ("", "bad token", "a\nInjected: yes", "a\r", "a\x00b", "a'bc", 'a"bc',
              "a;cmd", "$HOME", "a"*4097, "=", "a=b", "a\\b"):
    try:
        m.validate(dict(req, token=token))
    except ValueError:
        pass
    else:
        raise AssertionError("invalid credential accepted")
for data in (dict(req, token="ghs_test", op="shell"),
             dict(req, token="ghs_test", command="id"),
             dict(req, token="ghs_test", sha="main"),
             dict(req, token="ghs_test", pic="other/image:latest")):
    try:
        m.validate(data)
    except ValueError:
        pass
    else:
        raise AssertionError("invalid deployment request accepted")
assert m.validate({"op":"probe"}) == {}
expected = {"product-integration-core":req["pic"],"karryam-admin":req["karryam"],"cfmeet-admin":req["cfmeet"]}
buf = io.BytesIO()
with zipfile.ZipFile(buf,"w") as archive:
    archive.writestr("product-admin-image-digests.json",json.dumps({"environment":"staging","source_sha":req["sha"]}))
    archive.writestr("digests.txt","".join(k+" "+v+"\n" for k,v in expected.items()))
assert m.artifact_digests(buf.getvalue(),req["sha"]) == expected
try:
    m.artifact_digests(buf.getvalue(),"f"*40)
except ValueError:
    pass
else:
    raise AssertionError("wrong revision accepted")
print("PASS: credential, request and image evidence validation")
`;
  assert.match(execFileSync("python3", ["-I", "-B", "-c", script, helper], { encoding: "utf8" }), /PASS: credential/);
});
