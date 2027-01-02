// infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh in a disposable
// root (BOOTSTRAP_ROOT): creates only what is missing with the modes the
// staging capability requires, keeps everything on a re-run, never prints a
// secret, and refuses inconsistent states without writing anything.
// Docker and prepare-host are stubs; the Node checks run the real
// cfmeet-admin config loader and bridge-enrollment.js from this checkout.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const script = fileURLToPath(new URL("../../product-admin/staging/bootstrap-cfmeet-admin.sh", import.meta.url));
const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;
const skip = process.platform !== "linux" ? "needs Linux file modes" : !hasOpenssl ? "needs the openssl CLI" : false;

const b64 = () => crypto.randomBytes(32).toString("base64url");
const CFG = "etc/cosmicforge/staging";

function put(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  fs.chmodSync(file, mode);
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cfmeet-bootstrap-"));
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "cfmeet-bootstrap-state-"));
  const cfg = path.join(root, CFG);
  const pic = path.join(cfg, "secrets/product-integration-core");
  const cm = path.join(cfg, "secrets/cfmeet-admin");
  // Existing PIC + Karryam setup.
  put(path.join(cfg, "product-integration-core.env"), [
    "PIC_ENABLED=true",
    "PIC_ENDPOINTS_FILE=/run/secrets/product-integration-core/endpoints.json",
    "PIC_TRUSTED_SIGNERS_FILE=/run/secrets/product-integration-core/trusted-signers.json",
    "PIC_HQ_DELEGATION_KEYS_FILE=/run/secrets/product-integration-core/hq-delegation-keys.json", ""].join("\n"), 0o600);
  const karryam = { product_id: "karryam", environment: "staging", transport: "unix", socket_path: "/run/cosmicforge/karryam/karryam-admin.sock",
    service_auth: { key_id: "pic-karryam-staging-k1", key_b64url: b64() }, delegation: { kid: "pic-karryam-staging-d1", key_b64url: b64() } };
  put(path.join(pic, "endpoints.json"), JSON.stringify({ endpoints: { "karryam-staging": karryam } }), 0o440);
  const kaSigner = crypto.generateKeyPairSync("ed25519");
  put(path.join(pic, "karryam-signer.pem"), kaSigner.publicKey.export({ type: "spki", format: "pem" }), 0o440);
  const karryamSigner = { product_id: "karryam", environment: "staging", public_key_file: "/run/secrets/product-integration-core/karryam-signer.pem", not_after: "2027-12-01T00:00:00Z", revoked: false };
  put(path.join(pic, "trusted-signers.json"), JSON.stringify({ signers: { "karryam-staging-manifest-2026-11": karryamSigner } }), 0o440);
  put(path.join(pic, "hq-delegation-keys.json"), JSON.stringify({ keys: { "hq-pic-2026-11": { key_b64url: b64(), not_after: "2027-12-01T00:00:00Z" } } }), 0o440);
  fs.chmodSync(pic, 0o750);
  // Bridge enrolment already done (HQ keys + CF Meet's returned files), CF Meet's leaf.
  const w = fs.mkdtempSync(path.join(os.tmpdir(), "cfmeet-bootstrap-pki-"));
  const ossl = (...a) => execFileSync("openssl", a, { cwd: w, stdio: ["ignore", "pipe", "pipe"] });
  ossl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "ca.key", "-out", "ca.pem",
    "-subj", "/CN=test-cfmeet-admin-bridge-ca", "-days", "30", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
  for (const [name, cn, ext] of [
    ["client", "cosmicforge-hq-cfmeet-admin", "subjectAltName=URI:cf://staging/product-admin/cfmeet\nextendedKeyUsage=clientAuth\nbasicConstraints=CA:FALSE\n"],
    ["server", "admin-bridge.cfmeet.internal", "subjectAltName=DNS:admin-bridge.cfmeet.internal\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n"]]) {
    ossl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out", `${name}.key`);
    ossl("req", "-new", "-sha256", "-key", `${name}.key`, "-subj", `/CN=${cn}`, "-out", `${name}.csr`);
    fs.writeFileSync(path.join(w, `${name}.ext`), ext);
    ossl("x509", "-req", "-sha256", "-in", `${name}.csr`, "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "30", "-extfile", `${name}.ext`, "-out", `${name}.pem`);
  }
  const rd = (f) => fs.readFileSync(path.join(w, f));
  put(path.join(cm, "bridge-client.key"), rd("client.key"), 0o440);
  put(path.join(cm, "bridge-client.csr"), rd("client.csr"), 0o444); // as bridge-enrollment.js prepare leaves it
  put(path.join(cm, "bridge-client.pem"), rd("client.pem"), 0o440);
  put(path.join(cm, "bridge-ca.pem"), rd("ca.pem"), 0o440);
  put(path.join(cm, "bridge-hmac-key"), b64(), 0o440);
  put(path.join(cm, "bridge-staff-ed25519.pem"), crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), 0o440);
  fs.chmodSync(cm, 0o750);
  put(path.join(root, "opt/cfmeet-core/admin-bridge/tls/server.crt"), rd("server.pem"), 0o644);
  const fingerprint = new crypto.X509Certificate(rd("server.pem")).fingerprint256.replace(/:/g, "").toLowerCase();
  fs.rmSync(w, { recursive: true, force: true });
  // Stubs: docker (state files) and the installed prepare-host.
  const bin = path.join(state, "bin");
  put(path.join(bin, "docker"), `#!/usr/bin/env bash
case "$1 $2" in
  "volume inspect") [[ -e "$STUB_STATE/volume" ]]; exit ;;
  "network inspect") n="\${!#}"; [[ -f "$STUB_STATE/net-$n" ]] || exit 1; cat "$STUB_STATE/net-$n"; exit 0 ;;
esac
exit 1
`, 0o755);
  put(path.join(root, "opt/cosmicforge/product-admin-staging/bundle/infrastructure/product-admin/release/pa-staging-ops.sh"), `#!/usr/bin/env bash
# test stub of prepare-host (creates cf-staging-cfmeet-bridge and cf-staging-cfmeet-admin-db)
echo "$1 mode=$PA_CM_BRIDGE_MODE address=$PA_CM_BRIDGE_ADDRESS port=$PA_CM_BRIDGE_PORT host=$PA_HOST_ROOT config=$PA_CONFIG_ROOT ka_bridge=$PA_BRIDGE_CONTAINER@$PA_BRIDGE_ADDRESS" >> "$STUB_STATE/prepare-host.log"
printf 'true|10.231.14.0/28|10.231.14.1' > "$STUB_STATE/net-cf-staging-cfmeet-bridge"
printf 'true|10.231.15.0/28|10.231.15.1' > "$STUB_STATE/net-cf-staging-cfmeet-admin-db"
install -d -m 0750 "$PA_HOST_ROOT/run/cfmeet-admin"
echo 'PA_CHECK {"id":"stub_prepare_host","status":"PASS","detail":""}'
`, 0o755);
  return { root, state, cfg, pic, cm, fingerprint, karryam, karryamSigner, cleanup: () => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(state, { recursive: true, force: true }); } };
}

function bootstrap(t, args = [], { withRoot = true } = {}) {
  const env = { ...process.env, STUB_STATE: t.state, PATH: path.join(t.state, "bin") + ":" + process.env.PATH };
  if (withRoot) env.BOOTSTRAP_ROOT = t.root; else delete env.BOOTSTRAP_ROOT;
  const r = spawnSync("bash", [script, ...args], { env, encoding: "utf8", timeout: 120000 });
  return { status: r.status, out: r.stdout + r.stderr };
}

function snapshot(root) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(root, p);
      if (rel === "run" || rel.startsWith("run" + path.sep)) continue; // the lock file
      const st = fs.lstatSync(p);
      if (e.isDirectory()) { out[rel + "/"] = (st.mode & 0o7777).toString(8); walk(p); }
      else out[rel] = (st.mode & 0o7777).toString(8) + " " + crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
    }
  };
  walk(root);
  return out;
}

const mode = (f) => (fs.statSync(f).mode & 0o7777).toString(8).padStart(4, "0");
const envOf = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

// Every secret value now on disk; none may appear in the output.
function secretsOf(t) {
  const list = [];
  const env = envOf(path.join(t.cfg, "cfmeet-admin.env"));
  const mig = envOf(path.join(t.cfg, "cfmeet-admin.migrate.env"));
  list.push(decodeURIComponent(new URL(env.CFMEET_ADMIN_DATABASE_URL).password), decodeURIComponent(new URL(mig.CFMEET_ADMIN_MIGRATION_DATABASE_URL).password));
  list.push(env.CFMEET_ADMIN_DATABASE_URL, mig.CFMEET_ADMIN_MIGRATION_DATABASE_URL);
  for (const f of ["hq-service-keys.json", "delegation-keys.json"]) for (const e of Object.values(JSON.parse(fs.readFileSync(path.join(t.cm, f), "utf8")))) list.push(e.key_b64url);
  for (const f of ["cursor-key", "bridge-hmac-key"]) list.push(fs.readFileSync(path.join(t.cm, f), "utf8").trim());
  list.push(fs.readFileSync(path.join(t.cfg, "secrets/cfmeet-admin-db/postgres-password"), "utf8").trim());
  for (const f of ["manifest-signer.pem", "bridge-client.key", "bridge-staff-ed25519.pem"]) {
    for (const line of fs.readFileSync(path.join(t.cm, f), "utf8").split("\n")) if (/^[A-Za-z0-9+/=]{40,}$/.test(line)) list.push(line);
  }
  list.push(t.karryam.service_auth.key_b64url, t.karryam.delegation.key_b64url);
  return list.filter(Boolean);
}

test("bootstrap creates every missing file with the required modes, then keeps everything on a re-run", { skip }, () => {
  const t = makeRoot();
  try {
    const r1 = bootstrap(t);
    assert.equal(r1.status, 0, r1.out);
    for (const f of ["cfmeet-admin.env", "cfmeet-admin.migrate.env", "secrets/cfmeet-admin/hq-service-keys.json", "secrets/cfmeet-admin/delegation-keys.json",
      "secrets/cfmeet-admin/manifest-signer.pem", "secrets/cfmeet-admin/cursor-key", "secrets/cfmeet-admin-db/postgres-password",
      "secrets/product-integration-core/cfmeet-staging-manifest-signer.pub.pem"]) {
      assert.match(r1.out, new RegExp("CREATED +" + path.join(t.cfg, f).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), f);
    }
    assert.match(r1.out, /MODE-FIXED +\S+bridge-client\.csr +\(0444/);
    assert.match(r1.out, /RESULT: PASS/);
    // Modes the capability checks.
    assert.equal(mode(path.join(t.cfg, "cfmeet-admin.env")), "0600");
    assert.equal(mode(path.join(t.cfg, "cfmeet-admin.migrate.env")), "0600");
    assert.equal(mode(t.cm), "0750");
    for (const f of fs.readdirSync(t.cm)) assert.equal(mode(path.join(t.cm, f)), "0440", f);
    assert.equal(mode(path.join(t.cfg, "secrets/cfmeet-admin-db")), "0750");
    assert.equal(mode(path.join(t.cfg, "secrets/cfmeet-admin-db/postgres-password")), "0440");
    for (const f of fs.readdirSync(t.pic)) assert.equal(mode(path.join(t.pic, f)), "0440", f);
    // Env: agreed values, everything off, pinned leaf, credentials the DB bootstrap accepts.
    const env = envOf(path.join(t.cfg, "cfmeet-admin.env"));
    assert.equal(env.CFMEET_ADMIN_ENABLED, "false");
    assert.equal(env.CFMEET_BRIDGE_ENABLED, "false");
    assert.equal(env.CFMEET_BRIDGE_FEED_ENABLED, "false");
    assert.equal(env.CFMEET_ADMIN_ENABLED_COMMANDS, "");
    assert.equal(env.CFMEET_BRIDGE_SERVER_FINGERPRINTS, t.fingerprint);
    assert.equal(env.CFMEET_BRIDGE_ORIGIN, "https://admin-bridge.cfmeet.internal:8460");
    assert.equal(env.CFMEET_BRIDGE_ADDRESS, "10.231.14.2");
    assert.equal(env.CFMEET_ADMIN_TENANTS, "d92576b3-b0cb-4f53-921b-9cebc10b63c9");
    assert.equal(env.CFMEET_ADMIN_ZONES, "production");
    assert.equal(env.CFMEET_ADMIN_MANIFEST_SIGNING_KID, "cfmeet-staging-manifest-2026-11");
    assert.deepEqual(JSON.parse(env.CFMEET_BRIDGE_FEED_SCOPES), [{ market: "GLOBAL", organization: "cfmeet", zone: "production", tenant: "d92576b3-b0cb-4f53-921b-9cebc10b63c9" }]);
    assert.equal(Object.keys(JSON.parse(env.CFMEET_ADMIN_ROLE_MAP)).length, 11);
    assert.ok(Object.entries(JSON.parse(env.CFMEET_ADMIN_ROLE_MAP)).every(([k, v]) => k === v && k.startsWith("cfmeet.")));
    assert.ok(!Object.entries(env).some(([k, v]) => v.includes("<") || k.startsWith("KARRYAM_")));
    const mig = envOf(path.join(t.cfg, "cfmeet-admin.migrate.env"));
    const rp = new URL(env.CFMEET_ADMIN_DATABASE_URL), mp = new URL(mig.CFMEET_ADMIN_MIGRATION_DATABASE_URL);
    assert.equal(rp.username, "cfmeet_admin_runtime"); assert.equal(mp.username, "cfmeet_admin_migrator");
    assert.equal(rp.host, "cfmeet-admin-db:5432"); assert.equal(rp.pathname, "/cfmeet_admin");
    assert.match(rp.password, /^[A-Za-z0-9_-]{16,256}$/); assert.notEqual(rp.password, mp.password);
    assert.equal(mig.CFMEET_ADMIN_RUNTIME_ROLE, "cfmeet_admin_runtime");
    // PIC registration: Karryam entries untouched, CF Meet entries bound to the same key bytes.
    const ep = JSON.parse(fs.readFileSync(path.join(t.pic, "endpoints.json"), "utf8")).endpoints;
    assert.deepEqual(ep["karryam-staging"], t.karryam);
    const cmEp = ep["cfmeet-staging"];
    assert.deepEqual([cmEp.product_id, cmEp.environment, cmEp.transport, cmEp.socket_path], ["cfmeet", "staging", "unix", "/run/cosmicforge/cfmeet/cfmeet-admin.sock"]);
    const hk = JSON.parse(fs.readFileSync(path.join(t.cm, "hq-service-keys.json"), "utf8"));
    const dk = JSON.parse(fs.readFileSync(path.join(t.cm, "delegation-keys.json"), "utf8"));
    assert.equal(hk[cmEp.service_auth.key_id].key_b64url, cmEp.service_auth.key_b64url);
    assert.equal(hk[cmEp.service_auth.key_id].service_id, "hq-product-integration-core");
    assert.equal(dk[cmEp.delegation.kid].key_b64url, cmEp.delegation.key_b64url);
    const signers = JSON.parse(fs.readFileSync(path.join(t.pic, "trusted-signers.json"), "utf8")).signers;
    assert.deepEqual(signers["karryam-staging-manifest-2026-11"], t.karryamSigner);
    const s = signers["cfmeet-staging-manifest-2026-11"];
    assert.equal(s.public_key_file, "/run/secrets/product-integration-core/cfmeet-staging-manifest-signer.pub.pem");
    const pub = crypto.createPublicKey(fs.readFileSync(path.join(t.pic, "cfmeet-staging-manifest-signer.pub.pem")));
    const priv = crypto.createPrivateKey(fs.readFileSync(path.join(t.cm, "manifest-signer.pem")));
    assert.equal(priv.asymmetricKeyType, "ed25519");
    assert.ok(crypto.createPublicKey(priv).export({ type: "spki", format: "der" }).equals(pub.export({ type: "spki", format: "der" })));
    // Root-only backups of the two edited PIC files.
    const backups = path.join(t.cfg, "bootstrap-backups");
    const [run] = fs.readdirSync(backups);
    assert.deepEqual(fs.readdirSync(path.join(backups, run)).map((f) => f.replace(/\.bak-.*/, "")).sort(), ["endpoints.json", "trusted-signers.json"]);
    for (const f of fs.readdirSync(path.join(backups, run))) assert.equal(mode(path.join(backups, run, f)), "0440");
    // prepare-host ran in same-host mode against the same roots.
    assert.match(fs.readFileSync(path.join(t.state, "prepare-host.log"), "utf8"), /^prepare-host mode=same-host address=10\.231\.14\.2 port=8460 /);
    // ...with the existing Karryam Backoffice Bridge identity, so its network audit recognises it.
    assert.match(fs.readFileSync(path.join(t.state, "prepare-host.log"), "utf8"), / ka_bridge=karrygo-admin-backoffice-service@10\.231\.12\.10$/m);
    // No secret value in the output.
    for (const secret of secretsOf(t)) assert.ok(!r1.out.includes(secret), "a secret value was printed");

    // Second run: everything KEPT, byte-identical, no new backup.
    const before = snapshot(t.root);
    const r2 = bootstrap(t);
    assert.equal(r2.status, 0, r2.out);
    assert.doesNotMatch(r2.out, /^(CREATED|UPDATED|MODE-FIXED) /m);
    assert.match(r2.out, /KEPT +\S+cfmeet-admin\.env/);
    assert.match(r2.out, /KEPT +\S+endpoints\.json \[cfmeet-staging\]/);
    assert.deepEqual(snapshot(t.root), before);
    for (const secret of secretsOf(t)) assert.ok(!r2.out.includes(secret), "a secret value was printed on the re-run");

    // An existing env whose pinned leaf is stale is refused; nothing changes.
    const envFile = path.join(t.cfg, "cfmeet-admin.env");
    fs.chmodSync(envFile, 0o600);
    fs.writeFileSync(envFile, fs.readFileSync(envFile, "utf8").replace(t.fingerprint, "0".repeat(64)));
    const stale = snapshot(t.root);
    const r3 = bootstrap(t);
    assert.equal(r3.status, 1, r3.out);
    assert.match(r3.out, /REFUSED: .*CFMEET_BRIDGE_SERVER_FINGERPRINTS_DO_NOT_PIN_THE_CURRENT_LEAF/);
    assert.deepEqual(snapshot(t.root), stale);
  } finally { t.cleanup(); }
});

test("--dry-run validates and writes nothing", { skip }, () => {
  const t = makeRoot();
  try {
    const before = snapshot(t.root);
    const r = bootstrap(t, ["--dry-run"]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /DRY RUN: nothing was written/);
    assert.deepEqual(snapshot(t.root), before);
    assert.ok(!fs.existsSync(path.join(t.state, "prepare-host.log")));
  } finally { t.cleanup(); }
});

test("inconsistent existing state is refused without writing anything", { skip }, () => {
  const cases = [
    ["a partial key group", (t) => put(path.join(t.cm, "hq-service-keys.json"), "{}", 0o440), /partial HQ<->CF Meet Admin key setup/],
    ["a partial signer group", (t) => put(path.join(t.pic, "cfmeet-staging-manifest-signer.pub.pem"), "x", 0o440), /partial manifest signer setup/],
    ["one env file without the other", (t) => put(path.join(t.cfg, "cfmeet-admin.migrate.env"), "X=1\n", 0o600), /must both exist or both be absent/],
    ["an existing database without env files", (t) => fs.writeFileSync(path.join(t.state, "volume"), ""), /database .* already exists/],
    ["a missing Bridge enrolment file", (t) => fs.rmSync(path.join(t.cm, "bridge-hmac-key")), /bridge-hmac-key is missing/],
    ["a Bridge leaf from another CA", (t) => {
      const w = fs.mkdtempSync(path.join(os.tmpdir(), "cfmeet-bootstrap-other-"));
      execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "k", "-out", "c", "-subj", "/CN=admin-bridge.cfmeet.internal",
        "-days", "5", "-addext", "subjectAltName=DNS:admin-bridge.cfmeet.internal"], { cwd: w, stdio: "ignore" });
      fs.copyFileSync(path.join(w, "c"), path.join(t.root, "opt/cfmeet-core/admin-bridge/tls/server.crt"));
      fs.rmSync(w, { recursive: true, force: true });
    }, /SERVER_CERT_NOT_ISSUED_BY_BRIDGE_CA/],
    ["a cfmeet endpoint under another name", (t) => {
      const f = path.join(t.pic, "endpoints.json");
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      j.endpoints["cfmeet-old"] = { product_id: "cfmeet", environment: "staging", transport: "unix", socket_path: "/x" };
      fs.chmodSync(f, 0o640); fs.writeFileSync(f, JSON.stringify(j)); fs.chmodSync(f, 0o440);
    }, /cfmeet staging endpoint under another name/],
  ];
  for (const [name, mutate, reason] of cases) {
    const t = makeRoot();
    try {
      mutate(t);
      const before = snapshot(t.root);
      const r = bootstrap(t);
      assert.equal(r.status, 1, name + ": " + r.out);
      assert.match(r.out, reason, name);
      assert.match(r.out, /nothing was changed/, name);
      assert.deepEqual(snapshot(t.root), before, name);
      assert.ok(!fs.existsSync(path.join(t.state, "prepare-host.log")), name);
    } finally { t.cleanup(); }
  }
});

test("without BOOTSTRAP_ROOT a non-root run is refused before touching anything", { skip: skip || (process.getuid && process.getuid() === 0 ? "running as root" : false) }, () => {
  const t = makeRoot();
  try {
    const r = bootstrap(t, [], { withRoot: false });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /REFUSED: run as root/);
  } finally { t.cleanup(); }
});
