"use strict";

// Worker crashes, lost leases, poison messages, dependency outages (Q19, Q20).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, later } = require("./world");

test("the worker recovers without repeating effects", async (t) => {
  let scan = () => ({ ok: true, verdict: "CLEAN" });
  const { signatureScanner } = require("../../src/modules/mail/scanning/attachment-scanner");
  const real = signatureScanner();
  const scanner = { ...real, scan: async (...args) => { const r = scan(); if (r instanceof Error) throw r; return real.scan(...args); } };
  const w = await createWorld({ scanner });
  t.after(() => w.close());
  const { prisma, deps } = w;
  const { createHqWorker } = require("../../src/modules/hq/worker");
  const queue = require("../../src/modules/hq/worker/queue");
  const { handlers } = require("../../src/modules/hq/worker/handlers");
  const step = steps(t);
  const s = {};
  const other = (id) => createHqWorker({ deps, workerId: id });
  const due = (id) => prisma.hqOutbox.update({ where: { id }, data: { nextAt: new Date(Date.now() - 1000) } });
  const notices = (accountId) => prisma.notification.count({ where: { adminUserId: accountId } });

  await step("people take their posts", async () => {
    s.head = await w.staff("D27", "Hani Head", ["CHIEF_OFFICER"], { kind: "HOD" });
    s.ada = await w.staff("D27", "Ada Staff");
    await w.worker.drain();
  });
  const assign = async (title) => { const x = await s.head.post("/work", { title, assigneeId: s.ada.personId, dueAt: later(600), priority: "LOW" }); return { id: x.id, event: await prisma.hqOutbox.findFirst({ where: { type: "work.assigned", aggregateId: x.id } }) }; };

  await step("a crash after claiming is taken over by another worker, once", async () => {
    const { event } = await assign("Crash after claim");
    const [lost] = await queue.claim(prisma, { workerId: "dead-worker", queues: ["notices"], limit: 10 });
    assert.equal(lost.id, event.id);
    assert.equal(await w.worker.drain(), 0, "a live lease is respected");
    await prisma.hqOutbox.update({ where: { id: event.id }, data: { leaseUntil: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    const row = await prisma.hqOutbox.findUnique({ where: { id: event.id } });
    assert.deepEqual([row.state, row.attempt], ["DONE", 2]);
    s.before = await notices(s.ada.accountId);
    // The first worker wakes up late: its lease is gone and nothing repeats.
    await assert.rejects(handlers.notices(deps, lost), (error) => error.code === "LEASE_LOST");
    assert.equal(await notices(s.ada.accountId), s.before);
  });
  await step("a repeated delivery has no second effect", async () => {
    const { event } = await assign("Delivered twice");
    await w.worker.drain();
    const count = await notices(s.ada.accountId);
    await prisma.hqOutbox.update({ where: { id: event.id }, data: { state: "PENDING", finishedAt: null, workerId: null, nextAt: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.equal(await notices(s.ada.accountId), count);
  });
  await step("many workers share one queue without doing anything twice", async () => {
    const before = await notices(s.ada.accountId);
    for (let i = 0; i < 25; i += 1) await assign(`Shared ${i}`);
    const workers = Array.from({ length: 5 }, (_, i) => other(`parallel-${i}`));
    await Promise.all(workers.map((x) => x.drain()));
    assert.equal(workers.reduce((n, x) => n + x.metrics.done, 0), 25);
    assert.equal(await notices(s.ada.accountId), before + 25);
  });
  await step("an outage is retried with growing delays and then stops visibly", async () => {
    const real_ = handlers.notices;
    handlers.notices = async () => { throw Object.assign(new Error("synthetic"), { code: "SYNTHETIC_OUTAGE", transient: true }); };
    try {
      const { event } = await assign("Outage");
      let last = 0;
      for (let attempt = 1; ; attempt += 1) {
        await w.worker.drain();
        const row = await prisma.hqOutbox.findUnique({ where: { id: event.id } });
        if (row.state === "DEAD") { assert.equal(attempt, row.maxAttempts); break; }
        assert.equal(row.state, "PENDING");
        const delay = row.nextAt - Date.now();
        assert.ok(delay > last * 0.8, `${delay} after ${last}`);
        last = delay;
        await due(event.id);
      }
      const issue = await prisma.hqExceptionCase.findFirst({ where: { kind: "JOB_STOPPED", resourceId: event.id } });
      assert.equal(issue.state, "OPEN");
      s.dead = event.id;
    } finally { handlers.notices = real_; }
  });
  await step("one stopped event does not block the rest", async () => {
    const { event } = await assign("After the outage");
    await w.worker.drain();
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: event.id } })).state, "DONE");
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: s.dead } })).state, "DEAD");
  });
  await step("a file the scanner could not check is never usable", async () => {
    scan = () => Object.assign(new Error("scanner offline"), { code: "SCANNER_DOWN", transient: true });
    const { id } = await assign("Unscanned proof");
    const evidenceId = await w.upload(s.ada, { type: "WORK", id }, { scan: false });
    await w.worker.drain();
    const file = await prisma.hqEvidence.findUnique({ where: { id: evidenceId } });
    assert.notEqual(file.state, "CLEAN");
    assert.ok((await s.ada.raw("POST", `/evidence/${evidenceId}/download`, { body: { purpose: "Trying too early" } })).status >= 400);
    scan = () => ({ ok: true });
    await prisma.hqOutbox.updateMany({ where: { queue: "evidence", state: "PENDING" }, data: { nextAt: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.ok(["CLEAN", "AVAILABLE", "READY"].includes((await prisma.hqEvidence.findUnique({ where: { id: evidenceId } })).state));
  });
  await step("a dropped database connection loses nothing that was accepted", async () => {
    const { event } = await assign("Connection dropped");
    const [claimed] = await queue.claim(prisma, { workerId: "flaky", queues: ["notices"], limit: 10 });
    const before = await notices(s.ada.accountId);
    await assert.rejects(prisma.$transaction(async (tx) => {
      await queue.finish(tx, claimed, new Date());
      await queue.once(tx, { eventId: claimed.eventId, consumer: "notices" });
      await tx.$executeRawUnsafe("SELECT pg_terminate_backend(pg_backend_pid())");
    }));
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: event.id } })).state, "LEASED");
    await prisma.hqOutbox.update({ where: { id: event.id }, data: { leaseUntil: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.equal(await notices(s.ada.accountId), before + 1);
  });
  await step("the heartbeat shows a working, a stale and a stopped worker", async () => {
    const live = other(`beat-${crypto.randomUUID()}`);
    live.start();
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    const beat = () => prisma.hqWorkerHeartbeat.findUnique({ where: { workerId: live.workerId } });
    assert.equal((await beat()).state, "RUNNING");
    const health = require("../../src/modules/hq/platform/health");
    const read = async (at = new Date()) => (await health.current(prisma, { environment: "STAGING", now: at, component: "WORKER" }))[0];
    assert.equal((await read()).state, "READY");
    assert.equal((await read(new Date(Date.now() + 10 * 60_000))).state, "UNKNOWN");
    const result = await live.stop();
    assert.equal(result.unfinished, 0);
    assert.equal((await beat()).state, "STOPPED");
  });
});
