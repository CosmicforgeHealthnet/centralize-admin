"use strict";

// HQ worker runtime: claims queue events, runs time-driven rules, samples
// dependency health and proves it is alive. Runs only in its own process.

const os = require("node:os");
const crypto = require("node:crypto");
const { runSystem } = require("../../../shared/hq/mutation");
const health = require("../platform/health");
const exceptions = require("../platform/exceptions");
const queue = require("./queue");
const { handlers, onDead } = require("./handlers");
const { runDue } = require("./scheduler");

const BEAT_MS = 30_000;
const SCHEDULE_MS = 60_000;
const codeOf = (error) => String(error?.errors?.[0]?.code || error?.code || "ERROR").slice(0, 80);
// Where an unexpected fault came from. The message may quote data, so only the
// error name and our own first stack frame are logged.
const originOf = (error) => (error?.errors ? undefined : { name: error?.name, at: /\/(src\/(?!generated)[^\s:)]+:\d+)/.exec(error?.stack || "")?.[1] });
// A refusal by a rule is final; a database or dependency fault may pass.
const isPermanent = (error) => error?.permanent === true || (!error?.transient && Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 500);

function createHqWorker({ deps, queues = queue.QUEUES, workerId = `${os.hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`, pollMs = 1_000, batch = 10, logger = deps.logger }) {
  const { prisma } = deps;
  const metrics = { done: 0, retried: 0, dead: 0, lost: 0 };
  const active = new Set();
  let running = false;
  let state = "IDLE";
  let timers = [];
  let loop = null;
  const startedAt = new Date();

  async function beat(next = state) {
    state = next;
    const data = { component: "HQ_WORKER", environment: deps.environment, revision: deps.config.revision, beatAt: new Date(), state, detail: { ...metrics, active: active.size, queues } };
    await prisma.hqWorkerHeartbeat.upsert({ where: { workerId }, create: { workerId, startedAt, ...data }, update: data });
  }

  async function process_(event) {
    const renewal = setInterval(() => { queue.renew(prisma, event).catch(() => {}); }, (queue.LEASE_SECONDS * 1000) / 3);
    try {
      await handlers[event.queue](deps, event);
      metrics.done += 1;
      return "DONE";
    } catch (error) {
      const code = codeOf(error);
      if (code === "LEASE_LOST") { metrics.lost += 1; return "LOST"; }
      const last = isPermanent(error) || event.attempt >= event.maxAttempts;
      logger?.[last ? "error" : "warn"]?.("[HQWorker] event not completed", { type: event.type, id: event.id, attempt: event.attempt, code, stopped: last, ...originOf(error) });
      if (!last) {
        await prisma.hqOutbox.updateMany({ where: queue.owned(event), data: { state: "PENDING", leaseUntil: null, workerId: null, lastErrorCode: code, nextAt: new Date(Date.now() + queue.retryDelayMs(event.attempt)) } });
        metrics.retried += 1;
        return "RETRY";
      }
      await runSystem({ prisma, deps, action: "job.stopped", entityId: event.entityId, correlationId: event.correlationId, async work(hq) {
        if (await queue.finish(hq.db, event, hq.now, { state: "DEAD", code })) await onDead(hq, event, code);
      } });
      metrics.dead += 1;
      return "DEAD";
    } finally {
      clearInterval(renewal);
    }
  }

  // Claims and settles everything currently due. Used by the loop and tests.
  async function drain({ max = 1_000 } = {}) {
    let total = 0;
    while (total < max) {
      const events = await queue.claim(prisma, { workerId, queues, limit: batch });
      if (!events.length) break;
      await Promise.all(events.map(async (event) => {
        const job = process_(event);
        active.add(job);
        try { await job; } finally { active.delete(job); }
      }));
      total += events.length;
      if (!running && loop) break;
    }
    return total;
  }

  async function observe() {
    const rows = await health.sample(deps);
    await prisma.hqHealthSample.deleteMany({ where: { observedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
    // A required part down is critical at once; an optional one is a warning
    // only when it has stayed down.
    for (const row of rows.filter((r) => ["UNAVAILABLE", "DEGRADED"].includes(r.state))) {
      const required = health.REQUIRED.has(row.component);
      const recent = required ? [] : await prisma.hqHealthSample.findMany({ where: { component: row.component, environment: deps.environment, observedAt: { gt: new Date(Date.now() - 5 * 60_000) } }, select: { state: true } });
      if (!required && (recent.length < 8 || recent.some((r) => r.state === "READY"))) continue;
      await runSystem({ prisma, deps, action: "health.changed", work: (hq) => exceptions.raise(hq, { kind: "DEPENDENCY", severity: required ? "CRITICAL" : "WARNING", title: `${row.component} is ${row.state.toLowerCase()}`, resourceType: "COMPONENT", resourceId: row.component, reason: row.reasonCode || null, entityId: null, fingerprint: { component: row.component, scope: "GLOBAL", environment: deps.environment, reason: row.reasonCode || null } }).then(() => null) });
    }
    return rows;
  }

  async function housekeeping() {
    const old = new Date(Date.now() - 30 * 86_400_000);
    await prisma.hqReceipt.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await prisma.hqInboxDedup.deleteMany({ where: { processedAt: { lt: old }, consumer: { not: "scheduler" } } });
    await prisma.hqWorkerHeartbeat.deleteMany({ where: { beatAt: { lt: new Date(Date.now() - 86_400_000) } } });
  }

  const guarded = (name, run) => { let busy = false; return async () => { if (busy || !running) return; busy = true; try { await run(); } catch (error) { logger?.error?.(`[HQWorker] ${name} failed`, { code: codeOf(error) }); } finally { busy = false; } }; };

  function start() {
    if (running) return;
    running = true;
    state = "RUNNING";
    const every = (ms, name, run) => { const job = guarded(name, run); job(); const timer = setInterval(job, ms); timers.push(timer); };
    // The first health sample reads the heartbeat, so it follows it.
    every(BEAT_MS, "heartbeat and health", async () => { await beat(); await observe(); });
    every(SCHEDULE_MS, "scheduler", () => runDue({ deps }));
    every(3_600_000, "housekeeping", housekeeping);
    loop = (async () => {
      while (running) {
        const count = await drain().catch((error) => { logger?.error?.("[HQWorker] queue unavailable", { code: codeOf(error) }); return 0; });
        if (!count && running) await new Promise((resolve) => { setTimeout(resolve, pollMs); });
      }
    })();
  }

  async function stop({ timeoutMs = 30_000 } = {}) {
    running = false;
    timers.forEach(clearInterval);
    timers = [];
    await beat("DRAINING").catch(() => {});
    await Promise.race([Promise.allSettled([loop, ...active]), new Promise((resolve) => { setTimeout(resolve, timeoutMs).unref(); })]);
    await beat("STOPPED").catch(() => {});
    return { unfinished: active.size, metrics };
  }

  return { workerId, metrics, start, stop, drain, beat, observe, housekeeping, process: process_, claim: (limit = batch) => queue.claim(prisma, { workerId, queues, limit }), schedule: (rules) => runDue({ deps, rules }) };
}

module.exports = { createHqWorker };
