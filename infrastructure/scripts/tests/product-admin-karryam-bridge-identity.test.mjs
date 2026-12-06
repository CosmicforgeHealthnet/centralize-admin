// Regression coverage for the Karryam Backoffice Bridge identity used by the
// network isolation audit (pa-staging-ops.sh role_of / ka_bridge_identity_valid),
// and for the root capability and the bootstrap supplying it.
//
// The existing bridge is karrygo-admin-backoffice-service at 10.231.12.10 on
// cf-staging-karryam-bridge. It is recognised only by that exact name AND that
// exact address; anything else stays an unknown member and fails isolation.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ops = fileURLToPath(new URL("../../product-admin/release/pa-staging-ops.sh", import.meta.url));
const capability = fileURLToPath(new URL("../../product-admin/release/pa-staging-capability.py", import.meta.url));
const bootstrap = fileURLToPath(new URL("../../product-admin/staging/bootstrap-cfmeet-admin.sh", import.meta.url));
const BRIDGE = "karrygo-admin-backoffice-service";
const ADDRESS = "10.231.12.10";
const bashOk = process.platform !== "win32" && spawnSync("bash", ["-c", "command -v python3"]).status === 0;
const skip = bashOk ? false : "needs bash and python3 (Linux CI)";

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "pa-ka-bridge-")); }

// Run the real script with an op it does not know: validation runs before the
// lock and the dispatch, so a refusal is exit 2 with REFUSED and nothing written.
function runOps(env) {
  const root = tmp();
  try {
    const r = spawnSync("bash", [ops, "no-such-op"], {
      env: { PATH: process.env.PATH, PA_REHEARSAL: "1", PA_HOST_ROOT: path.join(root, "host"), PA_CONFIG_ROOT: path.join(root, "cfg"), ...env },
      encoding: "utf8", timeout: 60000,
    });
    return { code: r.status, out: r.stdout + r.stderr, wrote: fs.existsSync(path.join(root, "host.lock")) };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("valid identity (the existing bridge) and the empty pair pass validation", { skip }, () => {
  for (const env of [{ PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: ADDRESS }, {}, { PA_BRIDGE_CONTAINER: "rehearsal-bridge", PA_BRIDGE_ADDRESS: "10.231.12.14" }]) {
    const r = runOps(env);
    assert.doesNotMatch(r.out, /REFUSED/, JSON.stringify(env));
    assert.match(r.out, /usage:/, "reached the dispatch");
  }
});

test("invalid identities are refused before anything runs", { skip }, () => {
  const cases = {
    "container without address": { PA_BRIDGE_CONTAINER: BRIDGE },
    "address without container": { PA_BRIDGE_ADDRESS: ADDRESS },
    "address outside the bridge subnet": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.14.2" },
    "network address": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.12.0" },
    "gateway address": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.12.1" },
    "broadcast address": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.12.15" },
    "not an address": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.12.10; id" },
    "leading-zero address": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "10.231.012.10" },
    "IPv6": { PA_BRIDGE_CONTAINER: BRIDGE, PA_BRIDGE_ADDRESS: "::1" },
    "shell in the name": { PA_BRIDGE_CONTAINER: "x;id", PA_BRIDGE_ADDRESS: ADDRESS },
    "a Product Admin container": { PA_BRIDGE_CONTAINER: "cf-product-admin-staging-karryam-admin-1", PA_BRIDGE_ADDRESS: ADDRESS },
    "the HQ API": { PA_BRIDGE_CONTAINER: "admin-server-staging-app-1", PA_BRIDGE_ADDRESS: ADDRESS },
    "the HQ database": { PA_BRIDGE_CONTAINER: "admin-server-staging-db-1", PA_BRIDGE_ADDRESS: ADDRESS },
    "the CF Meet relay": { PA_BRIDGE_CONTAINER: "cfmeet-admin-bridge-hq-relay", PA_BRIDGE_ADDRESS: ADDRESS },
  };
  for (const [name, env] of Object.entries(cases)) {
    const r = runOps(env);
    assert.equal(r.code, 2, name);
    assert.match(r.out, /REFUSED: .*nothing was changed/, name);
    assert.ok(!r.wrote, `${name}: no lock was taken`);
  }
});

// role_of with a docker stub: the name must hold the pinned address on cf-staging-karryam-bridge.
function roleOf(name, { ip, container = BRIDGE, address = ADDRESS } = {}) {
  const dir = tmp();
  try {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "docker"), `#!/usr/bin/env bash\n[[ "$1" == inspect ]] || exit 1\n[[ "\${@: -1}" == "${BRIDGE}" || "\${@: -1}" == "other" ]] || exit 1\nprintf '%s' "${ip ?? ""}"\n`, { mode: 0o755 });
    const fn = execFileSync("sed", ["-n", "/^role_of() {/,/^}/p", ops], { encoding: "utf8" });
    assert.match(fn, /cf-staging-karryam-bridge/);
    const script = `${fn}\nrole_of "$1"`;
    return execFileSync("bash", ["-c", script, "role", name], {
      env: { PATH: `${bin}:${process.env.PATH}`, PROJECT: "cf-product-admin-staging", PA_HQ_DB_CONTAINER: "admin-server-staging-db-1",
        PA_API_CONTAINER: "admin-server-staging-app-1", PA_CM_RELAY_CONTAINER: "cfmeet-admin-bridge-hq-relay",
        PA_BRIDGE_CONTAINER: container, PA_BRIDGE_ADDRESS: address },
      encoding: "utf8",
    }).trim();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("the bridge is recognised only by its pinned name at its pinned address", { skip }, () => {
  assert.equal(roleOf(BRIDGE, { ip: ADDRESS }), "karryam-backoffice-bridge");
  assert.match(roleOf(BRIDGE, { ip: "10.231.12.11" }), /^unknown:karrygo-admin-backoffice-service\(address 10\.231\.12\.11/);
  assert.match(roleOf(BRIDGE, { ip: "" }), /^unknown:karrygo-admin-backoffice-service\(address none/, "not on the bridge network");
  assert.match(roleOf("other", { ip: ADDRESS }), /^unknown:other$/, "a different container at the bridge address");
  assert.match(roleOf(BRIDGE, { ip: ADDRESS, container: "", address: "" }), /^unknown:/, "no identity configured fails closed");
  // Existing roles are unchanged.
  assert.equal(roleOf("cf-product-admin-staging-karryam-admin-1", { ip: ADDRESS }), "karryam-admin");
  assert.equal(roleOf("cfmeet-admin-bridge-hq-relay", { ip: ADDRESS }), "cfmeet-admin-bridge-hq-relay");
});

test("the network policy permits the bridge role only on cf-staging-karryam-bridge", () => {
  const policy = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../product-admin/staging/network-policy.json", import.meta.url)), "utf8"));
  const holders = Object.values(policy.networks).filter((n) => JSON.stringify(n).includes('"karryam-backoffice-bridge"')).map((n) => n.name);
  assert.deepEqual(holders, ["cf-staging-karryam-bridge"]);
});

test("the root capability and the bootstrap pin the same existing bridge identity", () => {
  const cap = fs.readFileSync(capability, "utf8");
  const boot = fs.readFileSync(bootstrap, "utf8");
  for (const src of [cap, boot]) {
    assert.match(src, new RegExp(`KARRYAM_BRIDGE_CONTAINER = "${BRIDGE}"`));
    assert.match(src, new RegExp(`KARRYAM_BRIDGE_ADDRESS = "${ADDRESS.replaceAll(".", "\\.")}"`));
    assert.match(src, /"PA_BRIDGE_CONTAINER": KARRYAM_BRIDGE_CONTAINER, "PA_BRIDGE_ADDRESS": KARRYAM_BRIDGE_ADDRESS/);
  }
});

test("the capability supplies the identity on every deploy and accepts no caller override", { skip: spawnSync("python3", ["--version"]).status === 0 ? false : "needs python3" }, () => {
  const script = String.raw`
import importlib.util, sys
spec = importlib.util.spec_from_file_location("capability", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
req = dict(op="deploy", sha="a"*40, run="123-1", user="github-actions[bot]",
           pic=m.PREFIX+"product-integration-core@sha256:"+"b"*64,
           karryam=m.PREFIX+"karryam-admin@sha256:"+"c"*64, cfmeet="", token="ghs_"+"x"*36)
env = m.validate(req)
assert env["PA_BRIDGE_CONTAINER"] == "karrygo-admin-backoffice-service", env
assert env["PA_BRIDGE_ADDRESS"] == "10.231.12.10", env
for extra in ({"PA_BRIDGE_CONTAINER": "x"}, {"PA_BRIDGE_ADDRESS": "10.231.12.11"}, {"bridge": "x"}):
    try:
        m.validate(dict(req, **extra))
    except ValueError:
        pass
    else:
        raise AssertionError("caller override accepted")
print("OK")
`;
  assert.equal(execFileSync("python3", ["-c", script, capability], { encoding: "utf8" }).trim(), "OK");
});
