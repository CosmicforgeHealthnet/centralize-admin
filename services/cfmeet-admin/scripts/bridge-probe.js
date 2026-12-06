"use strict";

// Bridge credential verification probe, run inside the cfmeet-admin
// container by the HQ credential rotation agent
// (infrastructure/product-admin/staging/bridge-credentials/) after it swaps
// Bridge material and recreates the service:
//
//   docker exec cf-product-admin-staging-cfmeet-admin-1 node scripts/bridge-probe.js
//
// Loads the normal service configuration (the same env and secret files the
// service loaded at startup) and performs two signed reads through the
// configured transport (pinned address, TLS 1.3 mTLS, server pins, HMAC v2,
// Ed25519 staff assertion): bridge.health.read and bridge.capabilities.read.
// Prints one JSON line of outcome codes only and exits 0 (both SUCCESS) or 1.
// Never prints a key, certificate, header, body or any Bridge payload.
//
// Probe identity: the Stage A feed principal when the feed is configured
// (CFMEET_BRIDGE_FEED_SUBJECT / _ROLE / _ACR), otherwise the subject
// "hq-cfmeet-bridge-credentials-probe" with the first CFMEET_ADMIN_ROLE_MAP
// Bridge role. CFMEET_BRIDGE_PROBE_SUBJECT and CFMEET_BRIDGE_PROBE_ROLE
// override them. The Bridge must grant that role bridge.health.read and
// bridge.capabilities.read for the enrolled scope.

const { randomUUID } = require("node:crypto");

const CODE = /^[A-Z0-9_]{1,96}$/;
const PROBE_SUBJECT = "hq-cfmeet-bridge-credentials-probe";
const OPAQUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

function outcomeOf(err) {
  const c = err && (err.category || err.reason || err.code);
  return typeof c === "string" && CODE.test(c) ? c : "ERROR";
}

function probeStaff(config, env = process.env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const bridge = config.bridge;
  const feed = config.feed && config.feed.enabled ? config.feed : null;
  const zone = (bridge.zones || [])[0];
  const tenant = (bridge.tenants || [])[0];
  if (!zone || !tenant) return null;
  const role = env.CFMEET_BRIDGE_PROBE_ROLE || (feed ? feed.role : Object.values(bridge.roleMap || {})[0]);
  const sub = env.CFMEET_BRIDGE_PROBE_SUBJECT || (feed ? feed.subject : PROBE_SUBJECT);
  if (!OPAQUE.test(String(role || "")) || !OPAQUE.test(String(sub || ""))) return null;
  return {
    sub, role, sessionId: "probe-" + randomUUID(), authTime: nowSeconds, acr: feed ? feed.acr : bridge.acr,
    market: bridge.market, organization: bridge.organization, zone, tenant,
  };
}

/**
 * config: loaded configuration; createClient(bridge) -> bridge client.
 * Resolves { result: "PASS"|"FAIL", health, capabilities } (codes only).
 */
async function runProbe({ config, createClient, env = process.env, now = () => Math.floor(Date.now() / 1000) }) {
  if (!config || !config.enabled) return { result: "FAIL", health: "SERVICE_DISABLED", capabilities: "SERVICE_DISABLED" };
  if (!config.bridge || !config.bridge.enabled) return { result: "FAIL", health: "BRIDGE_DISABLED", capabilities: "BRIDGE_DISABLED" };
  const staff = probeStaff(config, env, now());
  if (!staff) return { result: "FAIL", health: "PROBE_IDENTITY_UNAVAILABLE", capabilities: "PROBE_IDENTITY_UNAVAILABLE" };
  let client;
  try { client = createClient(config.bridge); } catch (err) { return { result: "FAIL", health: outcomeOf(err), capabilities: outcomeOf(err) }; }
  const q = { market: staff.market, organization: staff.organization, zone: staff.zone, tenant: staff.tenant };
  let health = "SUCCESS";
  let capabilities = "SUCCESS";
  try { await client.call("bridge.health.read", { staff, query: { ...q, purpose: "ops-incident" } }); } catch (err) { health = outcomeOf(err); }
  try { await client.capabilities(staff); } catch (err) { capabilities = outcomeOf(err); }
  return { result: health === "SUCCESS" && capabilities === "SUCCESS" ? "PASS" : "FAIL", health, capabilities };
}

async function main() {
  let out;
  try {
    const { loadConfig } = require("../src/config");
    const { createBridgeClient } = require("../src/bridge/client");
    let config;
    try { config = loadConfig(process.env); } catch (err) {
      out = { result: "FAIL", health: "CONFIG_" + outcomeOf(err), capabilities: "NOT_RUN" };
    }
    if (!out) out = await runProbe({ config, createClient: (bridge) => createBridgeClient(bridge, { metrics: {} }) });
  } catch (err) {
    out = { result: "FAIL", health: outcomeOf(err), capabilities: "NOT_RUN" };
  }
  out.health = String(out.health).slice(0, 100);
  out.capabilities = String(out.capabilities).slice(0, 100);
  process.stdout.write(JSON.stringify({ probe: "cfmeet-bridge", ...out }) + "\n");
  return out.result === "PASS" ? 0 : 1;
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = { runProbe, probeStaff, outcomeOf, main };
