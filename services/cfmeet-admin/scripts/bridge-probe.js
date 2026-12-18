"use strict";

// Bridge credential verification probe, run inside the cfmeet-admin
// container by the HQ credential rotation agent
// (infrastructure/product-admin/staging/bridge-credentials/) after it swaps
// Bridge material and recreates the service:
//
//   docker exec cf-product-admin-staging-cfmeet-admin-1 node scripts/bridge-probe.js
//
// Loads the normal service configuration (the same env and secret files the
// service loaded at startup) and performs signed reads through the configured
// transport (pinned address, TLS 1.3 mTLS, server pins, HMAC v2, Ed25519
// assertion). Prints one JSON line of outcome codes only and exits 0 (every
// check SUCCESS) or 1. Never prints a key, certificate, header, body or any
// Bridge payload.
//
//   health, capabilities  bridge.health.read (purpose ops-incident) and
//       bridge.capabilities.read as a STAFF probe identity: the subject
//       "hq-cfmeet-bridge-credentials-probe" with the first role of
//       CFMEET_ADMIN_ROLE_MAP that the Bridge ceiling lets read health
//       (cfmeet.viewer, cfmeet.platform_ops, cfmeet.release_manager,
//       cfmeet.security_admin). The feed role cfmeet.source_sync can never
//       read either (its purposes are event-sync and metrics-read only), so it
//       is never used here.
//   feed  only while the Stage A feed is enabled: one read-only page of
//       hq.events.feed as the feed principal (CFMEET_BRIDGE_FEED_SUBJECT /
//       _ROLE / _ACR, purpose event-sync). Nothing is acknowledged.
//
// CFMEET_BRIDGE_PROBE_SUBJECT and CFMEET_BRIDGE_PROBE_ROLE override the staff
// identity. The access policy must grant that role both reads for the
// enrolled scope (and, with the feed on, hq.events.read to the feed role).

const { randomUUID } = require("node:crypto");

const CODE = /^[A-Z0-9_]{1,96}$/;
const PROBE_SUBJECT = "hq-cfmeet-bridge-credentials-probe";
const OPAQUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

function outcomeOf(err) {
  const c = err && (err.category || err.reason || err.code);
  return typeof c === "string" && CODE.test(c) ? c : "ERROR";
}

// Bridge roles the ceiling lets read bridge.health.read, in preference order.
const HEALTH_ROLES = Object.freeze(["cfmeet.viewer", "cfmeet.platform_ops", "cfmeet.release_manager", "cfmeet.security_admin"]);

function probeStaff(config, env = process.env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const bridge = config.bridge;
  const zone = (bridge.zones || [])[0];
  const tenant = (bridge.tenants || [])[0];
  if (!zone || !tenant) return null;
  const mapped = Object.values(bridge.roleMap || {});
  const role = env.CFMEET_BRIDGE_PROBE_ROLE || HEALTH_ROLES.find((r) => mapped.includes(r));
  const sub = env.CFMEET_BRIDGE_PROBE_SUBJECT || PROBE_SUBJECT;
  if (!OPAQUE.test(String(role || "")) || !OPAQUE.test(String(sub || ""))) return null;
  return {
    sub, role, sessionId: "probe-" + randomUUID(), authTime: nowSeconds, acr: bridge.acr,
    market: bridge.market, organization: bridge.organization, zone, tenant,
  };
}

// The feed principal for the one read-only feed page, or null while the feed is off.
function probeFeed(config, nowSeconds = Math.floor(Date.now() / 1000)) {
  const feed = config.feed && config.feed.enabled ? config.feed : null;
  const scope = feed && (feed.scopes || [])[0];
  if (!scope) return null;
  return {
    staff: { sub: feed.subject, role: feed.role, acr: feed.acr, sessionId: "probe-feed-" + randomUUID(), authTime: nowSeconds,
      market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant },
    purpose: feed.purpose || "event-sync",
  };
}

/**
 * config: loaded configuration; createClient(bridge) -> bridge client.
 * Resolves { result: "PASS"|"FAIL", health, capabilities, feed } (codes only;
 * feed is "NOT_ENABLED" while the feed is off).
 */
async function runProbe({ config, createClient, env = process.env, now = () => Math.floor(Date.now() / 1000), nowMs = () => Date.now() }) {
  const all = (code) => ({ result: "FAIL", health: code, capabilities: code, feed: code });
  if (!config || !config.enabled) return all("SERVICE_DISABLED");
  if (!config.bridge || !config.bridge.enabled) return all("BRIDGE_DISABLED");
  const staff = probeStaff(config, env, now());
  if (!staff) return all("PROBE_IDENTITY_UNAVAILABLE");
  let client;
  try { client = createClient(config.bridge); } catch (err) { return all(outcomeOf(err)); }
  const q = { market: staff.market, organization: staff.organization, zone: staff.zone, tenant: staff.tenant };
  let health = "SUCCESS";
  let capabilities = "SUCCESS";
  let feed = "NOT_ENABLED";
  try { await client.call("bridge.health.read", { staff, query: { ...q, purpose: "ops-incident" } }); } catch (err) { health = outcomeOf(err); }
  try { await client.capabilities(staff); } catch (err) { capabilities = outcomeOf(err); }
  const f = probeFeed(config, now());
  if (f) {
    const end = nowMs();
    const query = { market: f.staff.market, organization: f.staff.organization, zone: f.staff.zone, tenant: f.staff.tenant,
      purpose: f.purpose, limit: 1, start: new Date(end - 24 * 3600 * 1000).toISOString(), end: new Date(end).toISOString() };
    try { await client.call("hq.events.feed", { staff: f.staff, query }); feed = "SUCCESS"; } catch (err) { feed = outcomeOf(err); }
  }
  const ok = health === "SUCCESS" && capabilities === "SUCCESS" && (feed === "SUCCESS" || feed === "NOT_ENABLED");
  return { result: ok ? "PASS" : "FAIL", health, capabilities, feed };
}

async function main() {
  let out;
  try {
    const { loadConfig } = require("../src/config");
    const { createBridgeClient } = require("../src/bridge/client");
    let config;
    try { config = loadConfig(process.env); } catch (err) {
      out = { result: "FAIL", health: "CONFIG_" + outcomeOf(err), capabilities: "NOT_RUN", feed: "NOT_RUN" };
    }
    if (!out) out = await runProbe({ config, createClient: (bridge) => createBridgeClient(bridge, { metrics: {} }) });
  } catch (err) {
    out = { result: "FAIL", health: outcomeOf(err), capabilities: "NOT_RUN", feed: "NOT_RUN" };
  }
  out.health = String(out.health).slice(0, 100);
  out.capabilities = String(out.capabilities).slice(0, 100);
  out.feed = String(out.feed || "NOT_RUN").slice(0, 100);
  process.stdout.write(JSON.stringify({ probe: "cfmeet-bridge", ...out }) + "\n");
  return out.result === "PASS" ? 0 : 1;
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = { runProbe, probeStaff, probeFeed, outcomeOf, main, HEALTH_ROLES };
