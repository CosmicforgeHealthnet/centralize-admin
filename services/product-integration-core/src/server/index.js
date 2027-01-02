"use strict";

// Product Integration Core process: private listener, internal API, optional
// scheduled synchronization and health/drift checks, graceful shutdown.

const fs = require("node:fs");
const http = require("node:http");
const { Pool } = require("pg");
const { loadConfig } = require("../config");
const { createApp } = require("../api/app");
const { createNonceStore } = require("../db");
const { createSyncEngine } = require("../sync/engine");
const { createHealthChecker } = require("../registry/health");
const { createRetention } = require("../retention");

const { createLogger } = require("../logger");
const { createPicMetrics } = require("../observability/metrics");

const log = createLogger();

function start(env = process.env) {
  const config = loadConfig(env);
  let pool = null;
  let syncEngine = null;
  let timer = null;
  let running = false;
  let handler;
  let observability = null;

  if (config.enabled) {
    pool = new Pool({ connectionString: config.databaseUrl, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, application_name: "product-integration-core" });
    pool.on("error", () => log({ event: "database_pool_error" }));
    syncEngine = createSyncEngine({ pool, endpoints: config.endpoints, environment: config.environment, trustStore: config.trustStore, workerId: config.sync.workerId || undefined, leaseSeconds: config.sync.leaseSeconds, logger: log });
    observability = createPicMetrics({ pool, enabled: true, syncEnabled: config.sync.enabled, environment: config.environment, trustStore: config.trustStore, hqDelegationKeys: config.hqDelegationKeys, buildSha: env.PIC_BUILD_SHA });
    handler = createApp({ pool, endpoints: config.endpoints, trustStore: config.trustStore, hqDelegationKeys: config.hqDelegationKeys, environment: config.environment, nonceStore: createNonceStore(pool), logger: log, syncEngine, observability, syncEnabled: config.sync.enabled, hqGovernedProducts: config.hqGovernedProducts });
    if (config.sync.enabled) {
      const health = createHealthChecker({ pool, endpoints: config.endpoints, trustStore: config.trustStore });
      const maintain = require("../onboarding/service").createMaintenance({ pool, endpoints: config.endpoints, trustStore: config.trustStore, environment: config.environment });
      const retention = createRetention(pool);
      let lastRetention = 0;
      timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
          const checks = await health.checkAll();
          for (const check of checks) {
            if (check.stale || check.health_status !== "REACHABLE" || check.drift_status !== "ADDITIVE_PENDING_REVIEW") continue;
            try {
              if (await maintain(check.product_id)) {
                log({ event: "contract_reconciled", product_id: check.product_id });
                await health.checkAll();
              }
            } catch (err) {
              log({ event: "contract_recovery_failed", product_id: check.product_id, error: err.name });
            }
          }
          observability.observeSync(await syncEngine.tick({ scheduled: true }));
          // Daily per-dataset payload retention; legal holds are respected.
          if (Date.now() - lastRetention >= 86400000) {
            const r = await retention.clearExpiredInboxPayloads();
            lastRetention = Date.now();
            if (r.cleared || r.retainedUnderHold) log({ event: "inbox_retention", cleared: r.cleared, retained_under_hold: r.retainedUnderHold });
          }
        } catch (err) { log({ event: "sync_tick_failed", error: err && err.name }); } finally { running = false; }
      }, config.sync.intervalSeconds * 1000);
    }
  } else {
    handler = createApp({ enabled: false, pool: null, endpoints: new Map(), trustStore: {}, hqDelegationKeys: {}, environment: "disabled", nonceStore: null, logger: log });
  }

  const server = http.createServer(handler);
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 64;
  if (config.listen.kind === "unix") {
    try { fs.unlinkSync(config.listen.path); } catch {}
    server.listen(config.listen.path, () => {
      fs.chmodSync(config.listen.path, 0o660);
      log({ event: "listening", transport: "unix", enabled: config.enabled, sync: Boolean(config.sync && config.sync.enabled) });
    });
  } else {
    server.listen(config.listen.port, config.listen.host, () => log({ event: "listening", transport: "tcp-loopback", enabled: config.enabled }));
  }

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    if (timer) clearInterval(timer);
    server.close(async () => {
      if (pool) await pool.end().catch(() => {});
      if (config.listen.kind === "unix") { try { fs.unlinkSync(config.listen.path); } catch {} }
      log({ event: "stopped" });
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return server;
}

if (require.main === module) {
  try { start(); } catch (err) {
    log({ event: "startup_refused", reason: err.reason || "CONFIGURATION_INVALID" });
    process.exit(1);
  }
}

module.exports = { start };
