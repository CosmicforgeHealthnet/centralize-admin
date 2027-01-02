"use strict";

// A worker that died cannot report itself, so the API does: one issue when
// the heartbeat has been missing for five minutes, and a line in the log.

const { runSystem } = require("../../../shared/hq/mutation");
const exceptions = require("./exceptions");

const MISSING_MS = 5 * 60_000;

function createWorkerWatch({ deps, logger = deps.logger, everyMs = 60_000, startedAt = Date.now() }) {
  let reported = false;
  let timer = null;

  async function check(now = Date.now()) {
    if (!deps.config.worker || now - startedAt < MISSING_MS || !(await deps.schema.isReady())) return "SKIPPED";
    const beat = await deps.prisma.hqWorkerHeartbeat.findFirst({ where: { environment: deps.environment, beatAt: { gt: new Date(now - MISSING_MS) }, state: { not: "STOPPED" } }, select: { id: true } });
    if (beat) { reported = false; return "ALIVE"; }
    if (reported) return "REPORTED";
    logger?.error?.("[HQ] no background worker heartbeat for five minutes");
    await runSystem({ prisma: deps.prisma, deps, action: "health.changed", work: (hq) => exceptions.raise(hq, { kind: "DEPENDENCY", severity: "CRITICAL", title: "WORKER has sent no heartbeat", resourceType: "COMPONENT", resourceId: "WORKER", reason: "NO_HEARTBEAT", entityId: null, fingerprint: { component: "WORKER", scope: "GLOBAL", environment: deps.environment, reason: "NO_HEARTBEAT" } }) });
    reported = true;
    return "RAISED";
  }

  return {
    check,
    start() { if (!timer) { timer = setInterval(() => check().catch((error) => logger?.warn?.("[HQ] worker watch failed", { code: error?.code || "ERROR" })), everyMs); timer.unref(); } },
    stop() { clearInterval(timer); timer = null; },
  };
}

module.exports = { createWorkerWatch, MISSING_MS };
