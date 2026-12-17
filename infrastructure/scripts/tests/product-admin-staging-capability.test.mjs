// Regression coverage for the root capability's request and image-evidence contract.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
             dict(req, token="ghs_test", op="deploy-karryam"),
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
assert m.validate(dict(req, token="ghs_test", op="deploy-karryam", cfmeet=""))["PA_CM_IMAGE"] == ""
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
try:
    m.artifact_digests(buf.getvalue(),req["sha"],"karryam")
except ValueError:
    pass
else:
    raise AssertionError("shared evidence accepted for scoped release")
print("PASS: credential, request and image evidence validation")
`;
  assert.match(execFileSync("python3", ["-I", "-B", "-c", script, helper], { encoding: "utf8" }), /PASS: credential/);
});

test("scoped Karryam deployment applies and rolls back only its app services", () => {
  const ops=fs.readFileSync(fileURLToPath(new URL("../../product-admin/release/pa-staging-ops.sh", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const body=ops.slice(ops.indexOf("recover_karryam() {"),ops.indexOf("\nstatus() {"));
  assert.match(body,/local app=\(karryam-admin\)/);
  assert.match(body,/app\+=\(karryam-admin-worker\)/);
  const changes=body.split("\n").filter((line)=>line.includes(" up -d "));
  assert.equal(changes.length,2);
  for(const line of changes) assert.match(line,/--no-deps --no-build --pull never "\$\{app\[@\]\}"/);
  assert.doesNotMatch(body,/--remove-orphans|stop_cfmeet|restore_previous|verified_backup|verify_deploy|cm_bridge_env/);
  assert.match(body,/migrate_service compatible karryam/);
  for (const operation of ["prepare_host","deploy","auto_deploy","migrate_apply","rollback","disable"]) {
    assert.match(ops, new RegExp("^"+operation+'\\(\\) \\{\\n  require_root\\n  \\[\\[ ! -e "\\$RELEASE_DIR/karryam-pending"', "m"));
  }
});

test("the scoped verifier accepts the app and worker Compose networks separately", () => {
  const read = (file) => fs.readFileSync(fileURLToPath(new URL("../../product-admin/" + file, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const ops = read("release/pa-staging-ops.sh");
  const compose = read("staging/docker-compose.yml");
  const policy = JSON.parse(read("staging/network-policy.json"));
  const configuredNetworks = (service) => {
    const body = compose.split("  " + service + ":\n")[1];
    return [...body.split("    networks:\n")[1].split("\n    depends_on:")[0].matchAll(/^      ([a-z-]+):/gm)]
      .map(([, name]) => policy.networks[name].name);
  };
  const start = ops.indexOf("verify_karryam() {");
  const end = ops.indexOf('  enabled_in "$PA_CONFIG_ROOT/karryam-admin.env" KARRYAM_ADMIN_ENABLED', start);
  assert.ok(start >= 0 && end > start);
  const verify = ops.slice(start, end) + "\n}";
  const fixture = String.raw`
set -euo pipefail
CTR_KA=karryam
CTR_KW=worker
docker() {
  case "$1 $2" in
    'image inspect') echo 'sha256:example' ;;
    'exec karryam'|'exec worker') echo 10001 ;;
    'inspect -f') case "$3" in
      *NetworkSettings*)
        # Inspect appends a line ending after the newlines in the template.
        if [[ "$4" == karryam ]]; then printf '%s\n\n' "$APP_NETWORKS"; else printf '%s\n\n' "$WORKER_NETWORKS"; fi ;;
      *) echo 'sha256:example true false null' ;;
    esac ;;
    'network inspect') if [[ "$4" == '{{.Internal}}' ]]; then echo true; fi ;;
    *) return 1 ;;
  esac
}
verify_karryam target 1
`;
  const app = configuredNetworks("karryam-admin");
  const worker = configuredNetworks("karryam-admin-worker");
  assert.equal(app.length, 3);
  assert.equal(worker.length, 2);
  const run = (appNetworks, workerNetworks) => spawnSync("bash", ["-s"], {
    input: verify + "\n" + fixture, encoding: "utf8",
    env: { ...process.env, APP_NETWORKS: appNetworks.join("\n"), WORKER_NETWORKS: workerNetworks.join("\n") },
  });
  assert.equal(run(app, worker).status, 0);
  assert.equal(run(worker, worker).status, 1, "the app needs its private Admin network");
  assert.equal(run(app, app).status, 1, "the worker must not join the private Admin network");
});

test("scoped Karryam deployment records good releases and rolls back only Karryam", () => {
  const ops=fs.readFileSync(fileURLToPath(new URL("../../product-admin/release/pa-staging-ops.sh", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const operation=ops.slice(ops.indexOf("recover_karryam() {"),ops.indexOf("\nstatus() {"));
  const fixture=String.raw`
set -euo pipefail
tmp=$(mktemp -d)
cleanup() {
  for j in "$tmp/run/karryam-committed" "$tmp/run/karryam-rolled-back" "$tmp/karryam-pending"; do
    if [[ -d "$j" ]]; then rm -f -- "$j/previous.env" "$j/candidate.env" "$j/worker" "$j/app"; rmdir "$j"; fi
  done
  rm -f -- "$tmp/images.env" "$tmp/images.env.new" "$tmp/apply" "$tmp/run/karryam-images.env" "$tmp/run/resolved.json"
  rmdir "$tmp/run" "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/run"
printf 'PIC_IMAGE=pic\nKARRYAM_ADMIN_IMAGE=old\nCFMEET_ADMIN_IMAGE=cf\n' > "$tmp/images.env"
touch "$tmp/apply"
require_root() { :; }
die() { printf '%s\n' "$*"; exit 1; }
valid_ref() { return 0; }

running() { [[ "$1" != "worker" ]]; }
enabled_in() { return 1; }
verify_karryam() { [[ "$1" != "$PA_KA_IMAGE" || "$MODE" != rollback ]]; }
config_check() { printf '{"event":"config_valid"}\n'; }
migrate_service() { :; }
bash() { return 0; }
install() {
  if [[ "$1" == -d ]]; then mkdir -p "$4"; else cp "$3" "$4"; fi
}
docker() {
  case "$1 $2" in
    'image inspect') printf '%s\n' "$PA_RELEASE_SHA" ;;
    'inspect -f') printf 'stable-deps\n' ;;
    'run --rm') : ;;
    *) return 1 ;;
  esac
}
compose_karryam_with() {
  if [[ "$2" == rm ]]; then
    [[ "$*" != *"cfmeet-admin"* ]]
  elif [[ "$2" == up ]]; then
    [[ "$*" == *"karryam-admin" && "$*" != *"cfmeet-admin"* ]] || exit 9
    printf '%s\n' "$1" >> "$tmp/apply"
    if [[ "$MODE" == interrupt && "$1" == "$tmp/run/karryam-images.env" ]]; then exit 23; fi
  else
    [[ "$2" == config ]] || exit 9
    printf '{}\n'
  fi
}
REGISTRY_PREFIX=""; PA_REHEARSAL=0
RELEASE_DIR="$tmp"; RUN_DIR="$tmp/run"; PA_CONFIG_ROOT="$tmp"; BUNDLE="$tmp"; INFRA_CHECK=check
PA_RELEASE_SHA=$(printf '%040d' 1)
PA_KA_IMAGE="karryam-admin@sha256:$(printf '%064d' 1)"
# A real release uses immutable image references; these fixture paths only
# satisfy the operation's product-prefix checks.
sed -i 's/^PIC_IMAGE=pic/PIC_IMAGE=product-integration-core@old/;s/^KARRYAM_ADMIN_IMAGE=old/KARRYAM_ADMIN_IMAGE=karryam-admin@old/' "$tmp/images.env"
PA_API_CONTAINER=api; PA_HQ_DB_CONTAINER=hqdb; PA_BRIDGE_CONTAINER=bridge; PA_BRIDGE_ADDRESS=10.231.12.10
CTR_CM=meet; CTR_CW=meetworker; CTR_CDB=meetdb; PA_CM_RELAY_CONTAINER=relay; CTR_PIC=pic; CTR_KDB=kdb; CTR_KW=worker; CTR_KA=karryam
GHCR_TOKEN=fixture; GHCR_USER=fixture; FAILED=0
set +e
( set -e; auto_deploy_karryam )
first=$?
set -e
if [[ "$first" == 0 ]]; then
  [[ "$MODE" == success && $(wc -l < "$tmp/apply") -eq 1 ]]
  grep -Fxq "KARRYAM_ADMIN_IMAGE=$PA_KA_IMAGE" "$tmp/images.env"
  grep -Fxq 'CFMEET_ADMIN_IMAGE=cf' "$tmp/images.env"
  auto_deploy_karryam
  [[ $(wc -l < "$tmp/apply") -eq 1 ]]
elif [[ "$MODE" == interrupt ]]; then
  [[ "$first" == 23 ]]
  [[ -f "$tmp/karryam-pending/previous.env" && $(wc -l < "$tmp/apply") -eq 1 ]]
  MODE=success auto_deploy_karryam
  [[ ! -e "$tmp/karryam-pending" && $(wc -l < "$tmp/apply") -eq 3 ]]
  grep -Fxq 'KARRYAM_ADMIN_IMAGE=karryam-admin@old' "$tmp/run/karryam-rolled-back/previous.env"
  grep -Fxq "KARRYAM_ADMIN_IMAGE=$PA_KA_IMAGE" "$tmp/images.env"
else
  [[ "$MODE" == rollback && $(wc -l < "$tmp/apply") -eq 2 ]]
  grep -Fxq 'KARRYAM_ADMIN_IMAGE=karryam-admin@old' "$tmp/images.env"
fi
`;
  for(const mode of ["success","rollback","interrupt"]) {
    const result=execFileSync("bash",["-s"],{input:operation+"\n"+fixture,encoding:"utf8",env:{...process.env,MODE:mode}});
    assert.match(result,mode==="success"?/"already_applied":true/:mode==="rollback"?/prior image was restored/:/PA_KARRYAM_ROLLED_BACK .*\nPA_KARRYAM_DEPLOYMENT /);
  }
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
  assert.ok(auto.indexOf("reconcile_managed_env") < auto.indexOf("migrate_service compatible pic"), "managed keys settle before migrations");
});

test("env files: quoted values are normalised to what Compose reads, ambiguous ones refused by name, never by value", () => {
  const script = String.raw`
import importlib.util, os, sys, tempfile, subprocess
spec = importlib.util.spec_from_file_location("managed", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
# The VPS failure: PIC_SYNC_INTERVAL_SECONDS="15" is 15 for Compose but "\"15\"" for docker run --env-file.
text = 'PIC_ENABLED=true\nPIC_SYNC_ENABLED="true"\r\nPIC_SYNC_INTERVAL_SECONDS="15"\nPIC_WORKER_ID=\'pic-1\'\nOTHER=x y\n# c="d"\n'
out, names = m.normalise_quotes(text)
assert names == ["PIC_SYNC_ENABLED", "PIC_SYNC_INTERVAL_SECONDS", "PIC_WORKER_ID"], names
assert out == 'PIC_ENABLED=true\nPIC_SYNC_ENABLED=true\r\nPIC_SYNC_INTERVAL_SECONDS=15\nPIC_WORKER_ID=pic-1\nOTHER=x y\n# c="d"\n', repr(out)
assert m.normalise_quotes(out) == (out, [])
# Ambiguous: meaning differs between Compose and docker run, so the operator decides. Names only.
for value in ('"a\\"b"', '"a\\nb"', '"$HOME"', '"a #b"', '" padded"', '"unterminated', "'mixed\"", '"a\'"x"'):
    try:
        m.normalise_quotes("SECRET_DB_URL=" + value + "\n")
    except m.QuotedValueError as e:
        assert "SECRET_DB_URL" in str(e) and value not in str(e), str(e)
    else:
        raise AssertionError("ambiguous quoted value accepted: " + value)
# stage(): the staged managed file is unquoted and the change is reported; sources untouched.
root = tempfile.mkdtemp(); out_dir = tempfile.mkdtemp()
open(os.path.join(root, "product-integration-core.env"), "w", newline="").write('PIC_ENABLED=true\nPIC_SYNC_INTERVAL_SECONDS="15"\nPIC_HQ_GOVERNED_PRODUCTS=karryam\n')
open(os.path.join(root, "karryam-admin.env"), "w", newline="").write("KARRYAM_ADMIN_ENABLED_COMMANDS=*\n")
m.stage(root, out_dir)
staged = open(os.path.join(out_dir, "product-integration-core.env")).read()
assert "PIC_SYNC_INTERVAL_SECONDS=15\n" in staged and '"' not in staged, staged
assert '"15"' in open(os.path.join(root, "product-integration-core.env")).read()
# lint: names quoted values (file + name), exit 1; clean file exit 0. Never prints a value.
bad = os.path.join(root, "cfmeet-admin.env"); open(bad, "w").write('CFMEET_ADMIN_ENABLED="true"\nCFMEET_BRIDGE_HMAC_KEY_FILE=/x\n')
r = subprocess.run([sys.executable, "-I", sys.argv[1], "lint", bad], capture_output=True, text=True)
assert r.returncode == 1 and r.stdout == "cfmeet-admin.env CFMEET_ADMIN_ENABLED\n", (r.returncode, r.stdout)
open(bad, "w").write("CFMEET_ADMIN_ENABLED=true\n")
r = subprocess.run([sys.executable, "-I", sys.argv[1], "lint", bad], capture_output=True, text=True)
assert r.returncode == 0 and r.stdout == "", (r.returncode, r.stdout)
# A refused stage names the key on stderr, not the value.
open(os.path.join(root, "karryam-admin.env"), "w").write('KARRYAM_ADMIN_DATABASE_URL="postgres://u:p@h/$db"\n')
r = subprocess.run([sys.executable, "-I", sys.argv[1], "stage", root, tempfile.mkdtemp()], capture_output=True, text=True)
assert r.returncode == 1 and "KARRYAM_ADMIN_DATABASE_URL" in r.stderr and "postgres://" not in r.stderr + r.stdout, r.stderr
print("PASS: env quotes")
`;
  const out = execFileSync("python3", ["-I", "-c", script, managedEnv], { encoding: "utf8" });
  assert.match(out, /PASS: env quotes/);
});

test("every release configuration refusal carries the service's sanitized reason code", () => {
  const ops = fs.readFileSync(fileURLToPath(new URL("../../product-admin/release/pa-staging-ops.sh", import.meta.url)), "utf8");
  const refusals = ops.split("\n").filter((l) => /die "[^"]*(configuration is invalid|rejects the managed env keys|candidate configuration invalid)/.test(l));
  assert.equal(refusals.length, 8, refusals.join("\n"));
  for (const line of refusals) assert.match(line, /\$\(reason_of "\$(c1|c2|c3|cfg)"\)/, line);
  assert.equal((ops.match(/env_quotes_refused "\$PA_CONFIG_ROOT\/cfmeet-admin\.env"/g) || []).length, 2, "cfmeet-admin.env is linted before both CF Meet checks");
  assert.match(ops, /reason_of\(\) \{ .*\[A-Z\]\[A-Z0-9_\]\{2,63\}/, "only an uppercase code is ever echoed");
});


test("staging deployment and migrations run independently of backup and restore", () => {
  const ops = fs.readFileSync(new URL("../../product-admin/release/pa-staging-ops.sh", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const [before, after] of [
    ["auto_deploy_karryam() {", "status() {"],
    ["auto_deploy() {", "if ! why="],
    ["migrate_apply() {", "disable() {"],
  ]) {
    const operation = ops.slice(ops.indexOf(before), ops.indexOf(after, ops.indexOf(before)));
    assert.doesNotMatch(operation, /latest_backup|verified_backup|^\s*backup\b|pg_restore/m);
  }
  assert.match(ops, /^backup\(\) \{/m);
});
