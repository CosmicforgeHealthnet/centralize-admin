"use strict";

// scripts/bridge-probe.js: the HQ credential rotation agent's verification
// probe (signed bridge.health.read + bridge.capabilities.read as a staff probe
// identity, plus one read-only hq.events.feed page as the feed principal while
// the feed is on, through the configured transport). Against a disposable secure fake Bridge (real TLS 1.3
// mTLS, HMAC v2, Ed25519); outcome codes only, never secrets.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
const { startFakeBridge, bridgeConfigFor } = require("./helpers/fake-bridge");
const { opensslAvailable } = require("./helpers/bridge-harness");
const { generatePki } = require("../../../packages/service-clients/tests/helpers/pki");
const { createBridgeClient } = require("../src/bridge/client");
const { runProbe, probeStaff, probeFeed, HEALTH_ROLES } = require("../scripts/bridge-probe");

const skip = opensslAvailable() ? false : "openssl CLI not available";

async function setup(t, bridgeOptions = {}) {
  const pki = generatePki({ serverName: "bridge.cfmeet.internal" });
  const staff = generateKeyPairSync("ed25519");
  const hmacSecret = randomBytes(32);
  const fake = await startFakeBridge({ pki, workloadUri: "cf://test/hq/product-integration-core", staffPublicKey: staff.publicKey, hmacKeys: { "svc-1": { secret: hmacSecret, expires: Date.now() + 3600000 } }, roles: ["cfmeet.viewer", "cfmeet.source_sync"], ...bridgeOptions });
  t.after(async () => { await fake.close(); pki.cleanup(); });
  // The real role map shape: HQ product role -> Bridge role (bootstrap maps each to itself).
  const bridge = { ...bridgeConfigFor(pki, fake.port, { staffPrivateKey: staff.privateKey, hmacSecret }), roleMap: { "cfmeet.support": "cfmeet.support", "cfmeet.viewer": "cfmeet.viewer" } };
  return { pki, fake, bridge, hmacSecret, staff };
}

const client = (bridge) => createBridgeClient(bridge, { metrics: {} });

test("probe passes with the configured, enrolled credentials and sends both signed reads", { skip }, async (t) => {
  const { fake, bridge } = await setup(t);
  const out = await runProbe({ config: { enabled: true, bridge, feed: { enabled: false } }, createClient: client, env: {} });
  assert.deepEqual(out, { result: "PASS", health: "SUCCESS", capabilities: "SUCCESS", feed: "NOT_ENABLED" });
  assert.deepEqual(fake.state.denials, []);
  assert.equal(fake.state.requests.length >= 2, true);
  // Staff reads go out as a health-capable staff role, never the feed role.
  for (const r of fake.state.requests) assert.deepEqual(r.claims.roles, ["cfmeet.viewer"]);
});

test("with the feed on, the probe also reads one feed page as the feed principal and never acknowledges", { skip }, async (t) => {
  const { fake, bridge } = await setup(t);
  const feed = { enabled: true, subject: "hq-cfmeet-worker", role: "cfmeet.source_sync", acr: "urn:cosmicforge:acr:workload", purpose: "event-sync",
    scopes: [{ market: bridge.market, organization: bridge.organization, zone: bridge.zones[0], tenant: bridge.tenants[0] }] };
  const out = await runProbe({ config: { enabled: true, bridge, feed }, createClient: client, env: {} });
  assert.deepEqual(out, { result: "PASS", health: "SUCCESS", capabilities: "SUCCESS", feed: "SUCCESS" });
  const feedReads = fake.state.requests.filter((r) => r.capability === "hq.events.feed");
  assert.equal(feedReads.length, 1);
  assert.deepEqual(feedReads[0].claims.roles, ["cfmeet.source_sync"]);
  assert.match(feedReads[0].url, /purpose=event-sync/);
  assert.equal(fake.state.requests.filter((r) => r.capability === "hq.events.ack").length, 0, "nothing is acknowledged");
  assert.equal(fake.state.requests.filter((r) => r.capability !== "hq.events.feed").every((r) => r.claims.roles[0] === "cfmeet.viewer"), true);
});

test("a feed the policy does not grant fails the probe with its own code", { skip }, async (t) => {
  const { bridge } = await setup(t, { roles: ["cfmeet.viewer"] });
  const feed = { enabled: true, subject: "hq-cfmeet-worker", role: "cfmeet.source_sync", acr: "urn:w", purpose: "event-sync",
    scopes: [{ market: bridge.market, organization: bridge.organization, zone: bridge.zones[0], tenant: bridge.tenants[0] }] };
  const out = await runProbe({ config: { enabled: true, bridge, feed }, createClient: client, env: {} });
  assert.equal(out.result, "FAIL");
  assert.deepEqual([out.health, out.capabilities], ["SUCCESS", "SUCCESS"]);
  assert.notEqual(out.feed, "SUCCESS");
});

test("probe fails closed on a rotated-away HMAC key, staff key, client certificate or server pin", { skip }, async (t) => {
  const { pki, bridge } = await setup(t);
  const cfg = (b) => ({ enabled: true, bridge: Object.freeze({ ...bridge, ...b }), feed: { enabled: false } });
  const wrongHmac = await runProbe({ config: cfg({ serviceKey: randomBytes(32) }), createClient: client, env: {} });
  assert.equal(wrongHmac.result, "FAIL");
  assert.notEqual(wrongHmac.health, "SUCCESS");
  const wrongKid = await runProbe({ config: cfg({ serviceKid: "hq-cfmeet-hmac-20270101" }), createClient: client, env: {} });
  assert.equal(wrongKid.result, "FAIL");
  const wrongStaff = await runProbe({ config: cfg({ staffPrivateKey: generateKeyPairSync("ed25519").privateKey }), createClient: client, env: {} });
  assert.equal(wrongStaff.result, "FAIL");
  const wrongPin = await runProbe({ config: cfg({ serverFingerprints: ["0".repeat(64)] }), createClient: client, env: {} });
  assert.deepEqual(wrongPin, { result: "FAIL", health: "TRANSPORT_SECURITY", capabilities: "BRIDGE_UNAVAILABLE", feed: "NOT_ENABLED" });
  const other = generatePki({ serverName: "bridge.cfmeet.internal" });
  t.after(() => other.cleanup());
  const wrongClient = await runProbe({ config: cfg({ clientCert: other.clientCert, clientKey: other.clientKey }), createClient: client, env: {} });
  assert.equal(wrongClient.result, "FAIL");
  assert.ok(pki.ca);
});

test("probe identity: a staff role the ceiling lets read health, never the feed role; overrides honoured", () => {
  const bridge = { enabled: true, market: "M", organization: "O", acr: "mfa", zones: ["z1"], tenants: ["t1"],
    roleMap: { "cfmeet.support": "cfmeet.support", "cfmeet.platform_ops": "cfmeet.platform_ops", "cfmeet.viewer": "cfmeet.viewer" } };
  const feedOn = { enabled: true, subject: "svc-feed", role: "cfmeet.source_sync", acr: "urn:w", scopes: [{ market: "M", organization: "O", zone: "z1", tenant: "t1" }] };
  const plain = probeStaff({ bridge, feed: { enabled: false } }, {}, 100);
  assert.equal(plain.sub, "hq-cfmeet-bridge-credentials-probe");
  assert.equal(plain.role, "cfmeet.viewer", "preference order, not map order");
  assert.deepEqual([plain.zone, plain.tenant, plain.acr, plain.authTime], ["z1", "t1", "mfa", 100]);
  const withFeed = probeStaff({ bridge, feed: feedOn }, {}, 100);
  assert.deepEqual([withFeed.sub, withFeed.role, withFeed.acr], ["hq-cfmeet-bridge-credentials-probe", "cfmeet.viewer", "mfa"], "feed on does not change the staff identity");
  const f = probeFeed({ bridge, feed: feedOn }, 100);
  assert.deepEqual([f.staff.sub, f.staff.role, f.staff.acr, f.purpose], ["svc-feed", "cfmeet.source_sync", "urn:w", "event-sync"]);
  assert.equal(probeFeed({ bridge, feed: { enabled: false } }, 100), null);
  const over = probeStaff({ bridge, feed: { enabled: false } }, { CFMEET_BRIDGE_PROBE_SUBJECT: "probe-2", CFMEET_BRIDGE_PROBE_ROLE: "cfmeet.security_admin" }, 100);
  assert.deepEqual([over.sub, over.role], ["probe-2", "cfmeet.security_admin"]);
  assert.equal(probeStaff({ bridge: { ...bridge, roleMap: { "cfmeet.support": "cfmeet.support" } }, feed: { enabled: false } }, {}, 100), null, "no health-capable role mapped");
  assert.equal(probeStaff({ bridge: { ...bridge, zones: [] }, feed: { enabled: false } }, {}, 100), null);
  assert.ok(!HEALTH_ROLES.includes("cfmeet.source_sync"));
});

test("probe refuses a disabled service or Bridge without calling anything", async () => {
  const never = () => { throw new Error("must not be called"); };
  assert.deepEqual(await runProbe({ config: { enabled: false }, createClient: never }), { result: "FAIL", health: "SERVICE_DISABLED", capabilities: "SERVICE_DISABLED", feed: "SERVICE_DISABLED" });
  assert.deepEqual(await runProbe({ config: { enabled: true, bridge: { enabled: false } }, createClient: never }), { result: "FAIL", health: "BRIDGE_DISABLED", capabilities: "BRIDGE_DISABLED", feed: "BRIDGE_DISABLED" });
});

test("the CLI prints one JSON line of outcome codes and exits 1 when the configuration does not load", () => {
  let stdout = "";
  let status = 0;
  try {
    execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "bridge-probe.js")], { env: { PATH: process.env.PATH, CFMEET_ADMIN_ENABLED: "true", CFMEET_ADMIN_ENVIRONMENT: "test" }, stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    status = err.status;
    stdout = String(err.stdout);
  }
  assert.equal(status, 1);
  const lines = stdout.trim().split("\n");
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(out).sort(), ["capabilities", "feed", "health", "probe", "result"]);
  assert.equal(out.result, "FAIL");
  assert.match(out.health, /^CONFIG_[A-Z0-9_]+$/);
});
