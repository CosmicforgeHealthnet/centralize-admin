"use strict";

// Bridge credential renewal status (rotation protocol v1 status/hq.json and
// status/cfmeet.json, mounted read-only): sanitization, bands, staleness, the
// connector_health credential_renewal section, /health/ready summary and the
// expiry gauges. No Bridge, no database.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const F = require("./helpers/fixtures");
const { createCredentialRenewal, bandOf } = require("../src/observability/credential-renewal");
const { createCfmeetMetrics } = require("../src/observability/metrics");

const NOW = Date.parse("2026-12-06T12:00:00Z");
const day = 86400000;
const iso = (ms) => new Date(ms).toISOString();

function statusDir(t, docs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cfmeet-renewal-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [side, doc] of Object.entries(docs)) fs.writeFileSync(path.join(dir, side + ".json"), typeof doc === "string" ? doc : JSON.stringify(doc));
  return dir;
}

const hqDoc = (overrides = {}) => ({
  v: 1, side: "hq", checked_at: iso(NOW - 3600000),
  credentials: [
    { name: "client-cert", key_id: "ab".repeat(32), not_after: iso(NOW + 200 * day), days_left: 200, next_rotation_due: iso(NOW + 110 * day), state: "OK", last_rotation: { at: iso(NOW - 10 * day), result: "COMMITTED", key_id: "x" } },
    { name: "hmac", key_id: "hq-cfmeet-hmac-20261201", not_after: iso(NOW + 85 * day), days_left: 85, next_rotation_due: iso(NOW - 5 * day), state: "ROTATING" },
    { name: "staff-key", key_id: "hq-cfmeet-staff-2026-11", not_after: iso(NOW + 6 * day), state: "FAILED", last_rotation: { at: iso(NOW), result: "ABORTED" } },
  ],
  alerts: [{ code: "CFMEET_BRIDGE_CREDENTIAL_EXPIRING", band: 7 }],
  ...overrides,
});
const cfDoc = () => ({ v: 1, side: "cfmeet", checked_at: iso(NOW - 7200000), credentials: [{ name: "server-cert", key_id: "cd".repeat(32), not_after: iso(NOW + 59 * day), state: "DUE" }, { name: "intermediate-ca", key_id: "ef".repeat(32), not_after: iso(NOW + 900 * day), state: "OK" }] });

test("alert bands are 90/60/30/7 days", () => {
  assert.deepEqual([95, 91, 90, 61, 60, 31, 30, 8, 7, 0, -3].map(bandOf), [null, null, 90, 90, 60, 60, 30, 30, 7, 7, 7]);
  assert.equal(bandOf(null), null);
});

test("both sides are read, re-validated and reduced to enumerated fields; worst state wins", (t) => {
  const dir = statusDir(t, { hq: hqDoc(), cfmeet: cfDoc() });
  const r = createCredentialRenewal({ dir, now: () => NOW }).read();
  assert.equal(r.configured, true);
  assert.equal(r.state, "FAILED");
  assert.equal(r.min_days_left, 6);
  assert.deepEqual(r.sides.map((s) => [s.side, s.status]), [["hq", "OK"], ["cfmeet", "OK"]]);
  assert.deepEqual(r.sides[0].alerts, ["CFMEET_BRIDGE_CREDENTIAL_EXPIRING"]);
  const by = Object.fromEntries(r.credentials.map((c) => [c.side + "/" + c.name, c]));
  assert.deepEqual(Object.keys(by).sort(), ["cfmeet/intermediate-ca", "cfmeet/server-cert", "hq/client-cert", "hq/hmac", "hq/staff-key"]);
  assert.deepEqual(by["hq/client-cert"], { side: "hq", name: "client-cert", key_id: "ab".repeat(32), not_after: iso(NOW + 200 * day), days_left: 200, band: null, next_rotation_due: iso(NOW + 110 * day), state: "OK", last_rotation: { at: iso(NOW - 10 * day), result: "COMMITTED" } });
  assert.equal(by["hq/hmac"].band, 90);
  assert.equal(by["hq/staff-key"].band, 7);
  assert.equal(by["cfmeet/server-cert"].days_left, 59);
  assert.equal(by["cfmeet/server-cert"].band, 60);
});

test("hostile or broken status files never leak through", (t) => {
  const evil = hqDoc({
    credentials: [
      { name: "client-cert", key_id: "<script>", not_after: "not a date", days_left: 3, state: "PWNED", last_rotation: { at: "x", result: "drop table" } },
      { name: "password", key_id: "hunter2", not_after: iso(NOW) },
      { name: "hmac", key_id: "k".repeat(200), secret: "s3cr3t-value", not_after: iso(NOW + 100 * day), state: "OK" },
    ],
    alerts: [{ code: "lowercase-bad" }, { code: "OK_CODE" }, "x"],
  });
  const dir = statusDir(t, { hq: evil, cfmeet: "{not json" });
  const r = createCredentialRenewal({ dir, now: () => NOW }).read();
  const text = JSON.stringify(r);
  for (const leaked of ["<script>", "hunter2", "s3cr3t-value", "PWNED", "drop table", "kkkkkkkk"]) assert.equal(text.includes(leaked), false, leaked);
  assert.deepEqual(r.credentials.map((c) => c.name), ["client-cert", "hmac"]);
  assert.equal(r.credentials[0].state, "UNKNOWN");
  assert.equal(r.credentials[0].days_left, 3);
  assert.equal(r.credentials[0].not_after, null);
  assert.equal(r.sides[1].status, "INVALID");
  assert.deepEqual(r.sides[0].alerts, ["OK_CODE"]);
  assert.equal(r.state, "UNKNOWN");
});

test("missing, wrong-side and stale files are reported honestly", (t) => {
  const stale = hqDoc({ checked_at: iso(NOW - 4 * day) });
  const dir = statusDir(t, { hq: stale, cfmeet: { ...cfDoc(), side: "hq" } });
  const r = createCredentialRenewal({ dir, now: () => NOW }).read();
  assert.deepEqual(r.sides.map((s) => s.status), ["STALE", "INVALID"]);
  const empty = statusDir(t, {});
  const e = createCredentialRenewal({ dir: empty, now: () => NOW }).read();
  assert.deepEqual(e.sides.map((s) => s.status), ["MISSING", "MISSING"]);
  assert.equal(e.state, "UNKNOWN");
  assert.deepEqual(createCredentialRenewal({ dir: null }).read(), { configured: false, state: "NOT_CONFIGURED", sides: [], credentials: [] });
  const big = statusDir(t, { hq: JSON.stringify({ ...hqDoc(), pad: "x".repeat(70000) }) });
  assert.equal(createCredentialRenewal({ dir: big, now: () => NOW }).read().sides[0].status, "INVALID");
});

test("configuration accepts only an absolute status directory", (t) => {
  const m = F.material();
  t.after(() => m.cleanup());
  assert.equal(F.loadConfig(F.enabledEnv(m)).renewalStatusDir, null);
  assert.equal(F.loadConfig(F.enabledEnv(m, { CFMEET_BRIDGE_RENEWAL_STATUS_DIR: "/run/cfmeet-bridge-rotation/status" })).renewalStatusDir, "/run/cfmeet-bridge-rotation/status");
  for (const bad of ["relative/status", "/run/../etc", "/a\0b"]) {
    assert.throws(() => F.loadConfig(F.enabledEnv(m, { CFMEET_BRIDGE_RENEWAL_STATUS_DIR: bad })), /CFMEET_BRIDGE_RENEWAL_STATUS_DIR_INVALID/);
  }
});

test("expiry gauges for every credential kind are exported at scrape time", async (t) => {
  const dir = statusDir(t, { hq: hqDoc(), cfmeet: cfDoc() });
  const renewal = createCredentialRenewal({ dir, now: () => NOW });
  const obs = createCfmeetMetrics({ config: { enabled: false }, credentialRenewal: renewal });
  const text = await obs.render();
  const line = (prefix) => text.split("\n").filter((l) => l.startsWith(prefix));
  const expiry = line("cfmeet_admin_bridge_credential_expiry_timestamp_seconds{");
  assert.equal(expiry.length, 5);
  assert.ok(expiry.some((l) => l.includes('side="hq"') && l.includes('credential="client-cert"') && l.endsWith(" " + String(Math.floor((NOW + 200 * day) / 1000)))));
  assert.ok(line("cfmeet_admin_bridge_credential_days_left{").some((l) => l.includes('credential="staff-key"') && l.endsWith(" 6")));
  assert.ok(line("cfmeet_admin_bridge_credential_state{").some((l) => l.includes('credential="staff-key"') && l.includes('state="FAILED"') && l.endsWith(" 1")));
  assert.ok(line("cfmeet_admin_bridge_credential_status_readable{").some((l) => l.includes('side="cfmeet"') && l.endsWith(" 1")));
  assert.ok(line("cfmeet_admin_bridge_credential_status_age_seconds{").some((l) => l.includes('side="hq"') && l.endsWith(" 3600")));
  const names = obs.names();
  for (const n of ["bridge_credential_expiry_timestamp_seconds", "bridge_credential_days_left", "bridge_credential_state", "bridge_credential_status_age_seconds", "bridge_credential_status_readable"]) assert.ok(names.some((x) => x.endsWith(n)), n);
});

function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p }, (res) => { let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => resolve({ status: res.statusCode, text: d })); }).on("error", reject);
  });
}

test("connector_health carries the credential_renewal section; /health/ready a summary that never affects readiness", async (t) => {
  const m = F.material();
  const dir = statusDir(t, { hq: hqDoc(), cfmeet: cfDoc() });
  const config = F.loadConfig(F.enabledEnv(m));
  const app = await F.startApp(config, { credentialRenewal: createCredentialRenewal({ dir, now: () => NOW }) });
  t.after(async () => { await app.close(); m.cleanup(); });

  const ready = await F.rawRequest(app.port, { path: "/health/ready" });
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.json.credential_renewal, { state: "FAILED", min_days_left: 6 });

  const BASE = F.contracts.BASE_PATH;
  const query = { market: "NG-LAGOS", organization: "cfmeet-ng", purpose: "ops-incident" };
  const p = BASE + "/reports/cfmeet.report.connector_health";
  const uri = p + "?" + new URLSearchParams(query).toString();
  const res = await F.clients.createServiceClient({ target: app.target, auth: { serviceId: F.SERVICE_ID, keyId: "pic-k1", key: m.hqKey } })
    .request({ method: "GET", path: p, query, delegation: F.delegation(m, { uri, action: "report.read" }) });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const section = res.json.result.rows[0].credential_renewal;
  assert.equal(section.state, "FAILED");
  assert.equal(section.credentials.length, 5);
  const hmac = section.credentials.find((c) => c.side === "hq" && c.name === "hmac");
  assert.deepEqual(Object.keys(hmac).sort(), ["band", "days_left", "key_id", "last_rotation", "name", "next_rotation_due", "not_after", "side", "state"]);
  assert.equal(hmac.key_id, "hq-cfmeet-hmac-20261201");
  assert.equal(hmac.state, "ROTATING");

  const metrics = await get(app.port, "/metrics");
  assert.ok(metrics.text.includes("cfmeet_admin_bridge_credential_days_left{"));
});
