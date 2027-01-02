"use strict";

// Dependency observations. Probes run in the worker on a fixed interval and
// are stored; requests read the stored samples, so one slow dependency can
// never slow HQ down. A missing or old sample reads as UNKNOWN.

const STALE_MS = 90_000;
const COMPONENTS = ["ADMIN_DB", "HQ_SCHEMA", "AUTH_SCHEMA", "WORKER", "QUEUE", "EVIDENCE_STORE", "EVIDENCE_SCANNER", "MAIN_DB", "PRODUCT_GATEWAY", "MAIL"];
const REQUIRED = new Set(["ADMIN_DB", "HQ_SCHEMA", "AUTH_SCHEMA"]);

async function timed(run) {
  const started = performance.now();
  let result;
  try {
    result = await Promise.race([run(), new Promise((_, reject) => { setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), 5_000).unref(); })]);
  } catch (error) {
    result = { state: "UNAVAILABLE", reasonCode: error?.code === "TIMEOUT" ? "TIMEOUT" : "PROBE_FAILED" };
  }
  return { ...result, latencyMs: Math.round(performance.now() - started) };
}
const ok = (value, reasonCode) => (value ? { state: "READY" } : { state: "UNAVAILABLE", reasonCode });

function probes(deps) {
  const { prisma, config } = deps;
  return {
    ADMIN_DB: async () => ok((await prisma.$queryRaw`SELECT 1 AS up`).length === 1, "NO_RESPONSE"),
    HQ_SCHEMA: async () => ok(await deps.schema.isReady(), "MIGRATION_MISSING"),
    AUTH_SCHEMA: async () => ok(deps.authSchema ? await deps.authSchema.isReady() : false, "MIGRATION_MISSING"),
    WORKER: async () => {
      if (!config.worker) return { state: "DISABLED", reasonCode: "SWITCHED_OFF" };
      const beat = await prisma.hqWorkerHeartbeat.findFirst({ where: { environment: deps.environment, state: { not: "STOPPED" } }, orderBy: { beatAt: "desc" } });
      return beat && Date.now() - beat.beatAt.getTime() < STALE_MS ? { state: "READY" } : { state: "UNKNOWN", reasonCode: "NO_HEARTBEAT" };
    },
    QUEUE: async () => {
      const [dead, oldest] = await Promise.all([prisma.hqOutbox.count({ where: { state: "DEAD" } }), prisma.hqOutbox.findFirst({ where: { state: "PENDING", nextAt: { lte: new Date() } }, orderBy: { nextAt: "asc" }, select: { nextAt: true } })]);
      if (oldest && Date.now() - oldest.nextAt.getTime() > 5 * 60_000) return { state: "DEGRADED", reasonCode: "BACKLOG" };
      return dead ? { state: "DEGRADED", reasonCode: "DEAD_LETTERS" } : { state: "READY" };
    },
    EVIDENCE_STORE: async () => (deps.storage?.available ? ok((await deps.storage.health()).ok, "STORE_UNHEALTHY") : { state: "DISABLED", reasonCode: "NOT_CONFIGURED" }),
    EVIDENCE_SCANNER: async () => (deps.scanner?.configured === false || !deps.scanner ? { state: "DISABLED", reasonCode: "NOT_CONFIGURED" } : ok((await deps.scanner.health()).ok, "SCANNER_UNHEALTHY")),
    MAIN_DB: async () => (deps.mainProbe ? ((await deps.mainProbe()) ? { state: "READY" } : { state: "DEGRADED", reasonCode: "OPTIONAL_SOURCE_DOWN" }) : { state: "UNKNOWN", reasonCode: "NOT_OBSERVED" }),
    PRODUCT_GATEWAY: async () => (deps.productGatewayEnabled ? { state: "UNKNOWN", reasonCode: "OBSERVED_BY_GATEWAY" } : { state: "DISABLED", reasonCode: "SWITCHED_OFF" }),
    MAIL: async () => (deps.mailProbe ? ok(await deps.mailProbe(), "MAIL_UNHEALTHY") : { state: "UNKNOWN", reasonCode: "NOT_OBSERVED" }),
  };
}

async function sample(deps) {
  const observedAt = new Date();
  const rows = await Promise.all(Object.entries(probes(deps)).map(async ([component, run]) => ({ component, scope: "GLOBAL", environment: deps.environment, observedAt, sourceRevision: deps.config.revision, ...(await timed(run)) })));
  const last = await deps.prisma.hqHealthSample.findMany({ where: { environment: deps.environment, state: "READY" }, distinct: ["component"], orderBy: [{ component: "asc" }, { observedAt: "desc" }], select: { component: true, observedAt: true } });
  for (const row of rows) row.lastSuccess = row.state === "READY" ? observedAt : last.find((l) => l.component === row.component)?.observedAt || null;
  await deps.prisma.hqHealthSample.createMany({ data: rows });
  return rows;
}

async function current(db, { environment, now, component }) {
  const rows = await db.hqHealthSample.findMany({ where: { environment, ...(component ? { component } : {}) }, distinct: ["component"], orderBy: [{ component: "asc" }, { observedAt: "desc" }] });
  return COMPONENTS.filter((c) => !component || c === component).map((name) => {
    const row = rows.find((r) => r.component === name);
    const stale = !row || now - row.observedAt > STALE_MS;
    return { component: name, required: REQUIRED.has(name), state: stale ? "UNKNOWN" : row.state, reason: stale ? (row ? "STALE" : "NEVER_OBSERVED") : row.reasonCode, observedAt: row?.observedAt.toISOString() || null, lastSuccess: row?.lastSuccess?.toISOString() || null, latencyMs: row?.latencyMs ?? null, source: "hq-worker", revision: row?.sourceRevision || null };
  });
}

module.exports = { probes, sample, current, COMPONENTS, REQUIRED, STALE_MS };
