#!/usr/bin/env node
"use strict";

// Deployment check, run inside the API container: the HQ worker of this exact
// release is alive, samples its dependencies, and the evidence store works.
//
//   node scripts/hq/verify-runtime.js --revision=SHA [--wait=SECONDS] [--started=TIME]
//
// --started is when the worker container started. A heartbeat left by an earlier
// worker of the same release then does not count.
//
// Prints one line `HQ_RUNTIME <json>`: states and codes only. Exit 0 verified,
// 1 not verified, 2 when the worker is switched off.

const crypto = require("node:crypto");

// Writes, reads and removes one encrypted canary object.
async function storeWorks(storage) {
  if (!storage.available) return "NOT_CONFIGURED";
  const content = crypto.randomBytes(1024);
  try {
    if (!(await storage.health()).ok) return "UNHEALTHY";
    const { key, sha256 } = await storage.put("hq-canary", content, { purpose: "hq-canary" });
    const back = await storage.get(key, { purpose: "hq-canary", sha256 });
    await storage.remove(key);
    return Buffer.compare(back, content) === 0 ? "READY" : "MISMATCH";
  } catch (error) {
    return `FAILED:${error?.code || error?.name}`;
  }
}

async function verify({ prisma, deps, revision, waitMs = 120_000, startedAfter = new Date(0), checkStore = storeWorks }) {
  if (!deps.config.worker) return { ok: false, applicable: false, reason: "HQ_WORKER is off" };
  const since = new Date();
  const until = Date.now() + waitMs;
  const needed = ["ADMIN_DB", "HQ_SCHEMA", "AUTH_SCHEMA", "WORKER", "QUEUE", ...(deps.config.evidence.directory ? ["EVIDENCE_STORE"] : []), ...(deps.config.evidence.clamdHost ? ["EVIDENCE_SCANNER"] : [])];
  const result = { ok: false, applicable: true, revision, store: await checkStore(deps.storage) };
  for (;;) {
    const beat = await prisma.hqWorkerHeartbeat.findFirst({ where: { environment: deps.environment, state: "RUNNING", revision, beatAt: { gte: new Date(since - 90_000) }, startedAt: { gte: startedAfter } }, orderBy: { beatAt: "desc" } });
    // Samples only count when this release took them.
    const samples = beat ? await prisma.hqHealthSample.findMany({ where: { environment: deps.environment, sourceRevision: revision, observedAt: { gte: beat.startedAt } }, distinct: ["component"], orderBy: [{ component: "asc" }, { observedAt: "desc" }] }) : [];
    result.worker = beat ? { state: beat.state, startedAt: beat.startedAt, beatAt: beat.beatAt } : null;
    result.components = Object.fromEntries(samples.map((s) => [s.component, s.reasonCode ? `${s.state}:${s.reasonCode}` : s.state]));
    // Old dead letters or a backlog need attention, but this release did not cause them.
    result.missing = needed.filter((name) => !(result.components[name] === "READY" || (name === "QUEUE" && result.components[name]?.startsWith("DEGRADED"))));
    result.ok = Boolean(beat) && !result.missing.length && ["READY", "NOT_CONFIGURED"].includes(result.store);
    if (result.ok || Date.now() > until) return result;
    await new Promise((resolve) => { setTimeout(resolve, 2_000); });
  }
}

async function main() {
  require("dotenv").config({ quiet: true });
  const { prisma } = require("../../src/shared/config/database");
  const { createHqDeps } = require("../../src/modules/hq");
  const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const started = new Date(option("started") || 0);
  if (Number.isNaN(started.getTime())) throw new Error("--started is not a time");
  try {
    const result = await verify({ prisma, deps: createHqDeps({ prisma }), revision: option("revision"), waitMs: Math.min(Number(option("wait")) || 120, 600) * 1000, startedAfter: started });
    console.log(`HQ_RUNTIME ${JSON.stringify(result)}`);
    return result.applicable === false ? 2 : result.ok ? 0 : 1;
  } finally { await prisma.$disconnect().catch(() => {}); }
}

if (require.main === module) main().then((code) => process.exit(code), (error) => { console.log(`HQ_RUNTIME ${JSON.stringify({ ok: false, error: String(error?.code || error?.name) })}`); process.exit(1); });

module.exports = { verify, storeWorks };
