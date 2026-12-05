// Regression coverage for the root capability's request and image-evidence contract.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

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

const managedEnv = fileURLToPath(new URL("../../product-admin/release/pa-staging-managed-env.py", import.meta.url));

test("managed env keys: only reviewed non-secret keys change, every other line is preserved", () => {
  const script = String.raw`
import importlib.util, os, sys, tempfile
spec = importlib.util.spec_from_file_location("managed", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.check_policy()
assert m.MANAGED["product-integration-core.env"][0] == {"PIC_HQ_GOVERNED_PRODUCTS": "karryam"}
assert m.MANAGED["karryam-admin.env"][0] == {"KARRYAM_ADMIN_ENABLED_COMMANDS": "*"}
assert m.MANAGED["karryam-admin.env"][1] == ("KARRYAM_ADMIN_ROLE_MAP",)
ka_sets, ka_removes = m.MANAGED["karryam-admin.env"]
before = "# comment\nKARRYAM_ADMIN_ENABLED=true\nKARRYAM_ADMIN_ROLE_MAP={\"a\":1}\nKARRYAM_ADMIN_ENABLED_COMMANDS=karryam.refunds.v1\nOTHER=x y\n"
after, changed = m.reconcile(before, ka_sets, ka_removes)
assert changed == ["KARRYAM_ADMIN_ENABLED_COMMANDS", "KARRYAM_ADMIN_ROLE_MAP"], changed
assert "KARRYAM_ADMIN_ROLE_MAP" not in after
assert after.startswith("# comment\nKARRYAM_ADMIN_ENABLED=true\n") and "OTHER=x y\n" in after
assert after.count("KARRYAM_ADMIN_ENABLED_COMMANDS=") == 1 and after.endswith("KARRYAM_ADMIN_ENABLED_COMMANDS=*\n")
again, changed = m.reconcile(after, ka_sets, ka_removes)
assert again == after and changed == []
# No trailing newline, duplicate managed lines collapse to one.
after, changed = m.reconcile("A=1\nPIC_HQ_GOVERNED_PRODUCTS=x\nPIC_HQ_GOVERNED_PRODUCTS=karryam", {"PIC_HQ_GOVERNED_PRODUCTS": "karryam"}, ())
assert changed == ["PIC_HQ_GOVERNED_PRODUCTS"] and after.count("PIC_HQ_GOVERNED_PRODUCTS=") == 1 and after.startswith("A=1\n")
# Secret-like names or unsafe values are refused by the policy check.
for bad in ({"PIC_DATABASE_URL": "x"}, {"KARRYAM_BRIDGE_HMAC_KEY_FILE": "/x"}, {"PIC_X": "a b"}, {"PIC_X": "a'b"}):
    saved = dict(m.MANAGED)
    m.MANAGED = {"product-integration-core.env": (bad, ())}
    try:
        m.check_policy()
    except ValueError:
        pass
    else:
        raise AssertionError("unsafe managed key accepted")
    m.MANAGED = saved
# stage(): writes reconciled copies, never touches the sources.
root = tempfile.mkdtemp(); out = tempfile.mkdtemp()
open(os.path.join(root, "product-integration-core.env"), "w").write("PIC_ENABLED=true\nPIC_HQ_GOVERNED_PRODUCTS=karryam\n")
open(os.path.join(root, "karryam-admin.env"), "w").write("KARRYAM_ADMIN_ROLE_MAP=x\n")
m.stage(root, out)
assert open(os.path.join(root, "karryam-admin.env")).read() == "KARRYAM_ADMIN_ROLE_MAP=x\n"
assert open(os.path.join(out, "karryam-admin.env")).read().endswith("KARRYAM_ADMIN_ENABLED_COMMANDS=*\n")
print("PASS: managed env")
`;
  const out = execFileSync("python3", ["-I", "-c", script, managedEnv], { encoding: "utf8" });
  assert.match(out, /PASS: managed env/);
});

test("managed env helper ships in the root bundle and auto-deploy validates before installing", () => {
  const read = (p) => fs.readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
  const capability = read("../../product-admin/release/pa-staging-capability.py");
  const installer = read("../../product-admin/release/install-staging-capability.sh");
  const ops = read("../../product-admin/release/pa-staging-ops.sh");
  assert.match(capability, /"infrastructure\/product-admin\/release\/pa-staging-managed-env\.py"/);
  assert.match(installer, /release\/pa-staging-managed-env\.py \\$/m);
  const fn = ops.slice(ops.indexOf("reconcile_managed_env() {"), ops.indexOf("auto_deploy() {"));
  assert.ok(fn.indexOf("config_check") < fn.indexOf("mv -f"), "candidate is validated before it is installed");
  assert.match(fn, /env-before/);
  const auto = ops.slice(ops.indexOf("auto_deploy() {"));
  assert.ok(auto.indexOf("reconcile_managed_env") < auto.indexOf("migrate_service apply pic"), "managed keys settle before migrations");
});
