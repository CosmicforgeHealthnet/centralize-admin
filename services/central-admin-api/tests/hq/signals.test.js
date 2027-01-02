"use strict";

// What reaches people beyond the in-app inbox: optional e-mail and quiet
// hours, late service responses, and a worker that is gone.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later } = require("./world");
const { isQuiet } = require("../../src/modules/hq/calendar");
const { createWorkerWatch } = require("../../src/modules/hq/platform/watch");
const { createNoticeMailer } = require("../../src/hq-worker");

test("quiet hours follow the person's own clock and may cross midnight", () => {
  const at = (iso) => new Date(iso);
  const night = { from: "22:00", to: "06:00" };
  assert.deepEqual(["2026-05-01T20:59:00Z", "2026-05-01T21:00:00Z", "2026-05-02T04:59:00Z", "2026-05-02T05:00:00Z"].map((i) => isQuiet(night, at(i), "Africa/Lagos")), [false, true, true, false]);
  assert.deepEqual(["11:59", "12:00", "13:59", "14:00"].map((h) => isQuiet({ from: "12:00", to: "14:00" }, at(`2026-05-01T${h}:00Z`), "UTC")), [false, true, true, false]);
  assert.equal(isQuiet(null, at("2026-05-01T00:00:00Z"), "UTC"), false);
  // The same wall-clock hour after the clocks change.
  assert.deepEqual(["2026-03-28T22:00:00Z", "2026-03-29T21:00:00Z"].map((i) => isQuiet(night, at(i), "Europe/London")), [true, true]);
});

test("an e-mail notice says only that something is waiting", async () => {
  const sent = [];
  await createNoticeMailer(async (mail) => sent.push(mail))({ to: "a@example.invalid", messageId: "m1" });
  assert.equal(sent[0].subject, "You have a new update in CosmicForge HQ");
  assert.match(sent[0].messageId, /m1/); // a repeated delivery is recognisable
});

test("signals reach the right people", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma, deps, founder } = w;
  const step = steps(t);
  const s = {};
  const mail = [];
  let outage = false;
  deps.sendNoticeEmail = async (m) => { if (outage) throw new Error("smtp down"); mail.push(m); };
  const usual = deps.config;
  const clock = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString().slice(11, 16);
  const prefer = (who, channels, quietHours) => who.put("/me/preferences", { locale: "en", zone: "UTC", channels, ...(quietHours ? { quietHours } : {}) });
  const assign = (title) => s.head.post("/work", { title, assigneeId: s.ada.personId, dueAt: later(600), priority: "LOW" });
  const records = () => prisma.hqNotice.findMany({ where: { personId: s.ada.personId, channel: "EMAIL" }, orderBy: { createdAt: "asc" } });

  await step("people take their posts", async () => {
    s.head = await w.staff("D27", "Hani Head", ["CHIEF_OFFICER"], { kind: "HOD" });
    s.ada = await w.staff("D27", "Ada Staff");
    await w.worker.drain();
  });
  await step("without the switch nobody is e-mailed, and the preference says so", async () => {
    const saved = await prefer(s.ada, ["IN_APP", "EMAIL"]);
    assert.equal(saved.emailAvailable, false);
    await assign("No mail yet"); await w.worker.drain();
    assert.equal(mail.length, 0);
  });
  await step("a person who chose e-mail gets one, without what it is about", async () => {
    deps.config = { ...usual, noticeEmail: true };
    assert.equal((await prefer(s.ada, ["IN_APP", "EMAIL"])).emailAvailable, true);
    await assign("Secret acquisition of Acme"); await w.worker.drain();
    const account = await prisma.adminUser.findUnique({ where: { id: s.ada.accountId } });
    assert.deepEqual(mail.map((m) => m.to), [account.email]);
    assert.ok(!JSON.stringify(mail).includes("Acme"));
    assert.deepEqual((await records()).map((r) => r.state), ["DELIVERED"]);
    assert.ok(!(await s.ada.get("/me/inbox")).items.some((n) => n.channel === "EMAIL"), "the inbox shows each notice once");
  });
  await step("quiet hours hold the optional e-mail but not the in-app notice", async () => {
    await prefer(s.ada, ["IN_APP", "EMAIL"], { from: clock(-60), to: clock(60) });
    const before = await prisma.hqNotice.count({ where: { personId: s.ada.personId, channel: "IN_APP" } });
    await assign("Late evening work"); await w.worker.drain();
    assert.equal(mail.length, 1);
    assert.deepEqual((await records()).map((r) => r.state), ["DELIVERED", "SUPPRESSED"]);
    assert.ok(await prisma.hqNotice.count({ where: { personId: s.ada.personId, channel: "IN_APP" } }) > before);
  });
  await step("a mail outage is retried without repeating the notice, and a read notice needs no e-mail", async () => {
    await prefer(s.ada, ["IN_APP", "EMAIL"]);
    outage = true;
    await assign("During an outage"); await w.worker.drain();
    const waiting = await prisma.hqOutbox.findFirst({ where: { type: "notice.email", state: "PENDING" } });
    assert.equal(waiting.lastErrorCode, "NOTICE_EMAIL_FAILED");
    outage = false;
    const inApp = await prisma.hqNotice.count({ where: { personId: s.ada.personId, channel: "IN_APP" } });
    await prisma.hqOutbox.update({ where: { id: waiting.id }, data: { nextAt: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.equal(mail.length, 2);
    assert.equal(await prisma.hqNotice.count({ where: { personId: s.ada.personId, channel: "IN_APP" } }), inApp);
    outage = true;
    await assign("Read before the retry"); await w.worker.drain();
    outage = false;
    await prisma.hqNotice.updateMany({ where: { personId: s.ada.personId, channel: "IN_APP" }, data: { readAt: new Date() } });
    await prisma.hqOutbox.updateMany({ where: { type: "notice.email", state: "PENDING" }, data: { nextAt: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.equal(mail.length, 2);
    deps.config = usual;
  });
  await step("a service nobody picks up in time goes to its escalation office, once", async () => {
    const mina = await w.staff("D27", "Mina Manager", ["CHIEF_OFFICER"], { kind: "MANAGER" });
    await w.worker.drain();
    const type = await prisma.hqRequestType.findFirst({ where: { entityId: w.entityId, status: "PUBLISHED", family: { not: "CONTROLLED_CHANGE" } } });
    const offer = await prisma.hqServiceOffer.create({ data: { entityId: w.entityId, departmentId: w.departments.D27, code: "LATE", publicTitle: "Late", intakeType: "LATE", queueOfficeId: w.offices["Hani Head post"], escalationId: w.offices["Mina Manager post"], firstResponseMins: 30, status: "PUBLISHED" } });
    await prisma.hqRequestType.update({ where: { id: type.id }, data: { serviceOfferId: offer.id } });
    const ask = (over) => prisma.hqRequest.create({ data: { entityId: w.entityId, typeVersionId: type.id, family: type.family, requesterId: s.ada.personId, destinationDepartmentId: w.departments.D27, destinationScope: {}, purpose: "Help", status: "IN_REVIEW", respondBy: new Date(Date.now() - 60_000), ...over } });
    const late = await ask({});
    await ask({ assignedToId: s.head.personId });
    await ask({ respondBy: new Date(Date.now() + 3_600_000) });
    await w.worker.schedule(["responses"]); await w.worker.schedule(["responses"]); await w.worker.drain();
    const told = await prisma.hqNotice.findMany({ where: { resourceType: "SERVICE_REQUEST" } });
    assert.deepEqual(told.map((n) => [n.personId, n.resourceId]), [[mina.personId, late.id]]);
    assert.deepEqual((await prisma.hqExceptionCase.findMany({ where: { kind: "SERVICE_RESPONSE_LATE" } })).map((c) => [c.resourceId, c.ownerId, c.occurrences]), [[late.id, mina.personId, 1]]);
  });
  await step("an approved exception stops counting at its end, and a renewal in review changes nothing", async () => {
    const type = await prisma.hqRequestType.findFirst({ where: { entityId: w.entityId, key: "POLICY_EXCEPTION" } });
    const ask = async (status, from, to) => {
      const row = await prisma.hqRequest.create({ data: { entityId: w.entityId, typeVersionId: type.id, family: "POLICY_EXCEPTION", requesterId: s.ada.personId, destinationDepartmentId: w.departments.D27, destinationScope: {}, purpose: "Exception", status: "DRAFT" } });
      const version = await prisma.hqRequestVersion.create({ data: { entityId: w.entityId, requestId: row.id, number: 1, normalizedPayload: { fields: { startsAt: new Date(Date.now() + from).toISOString(), endsAt: new Date(Date.now() + to).toISOString() } }, digest: "0".repeat(64), policyId: type.policyId, policyVersion: 1, entityEpoch: 1n } });
      await prisma.hqRequest.update({ where: { id: row.id }, data: { status, currentVersionId: version.id, currentRevision: 1 } });
      return row.id;
    };
    const ended = await ask("APPROVED", -7_200_000, -60_000);
    const live = await ask("APPROVED", -60_000, 3_600_000);
    const renewal = await ask("IN_REVIEW", -60_000, 7_200_000);
    for (const [id, expected] of [[ended, false], [live, true], [renewal, false]]) assert.equal((await s.ada.get(`/requests/${id}`)).exceptionInForce, expected);
    await w.worker.schedule(["exceptionsEnded"]); await w.worker.schedule(["exceptionsEnded"]); await w.worker.drain();
    assert.deepEqual((await prisma.hqNotice.findMany({ where: { title: "An approved exception has ended", channel: "IN_APP" } })).map((n) => [n.personId, n.resourceId]), [[s.ada.personId, ended]]);
  });
  await step("the API reports a worker that is gone, once, and again after a recovery", async () => {
    const log = [];
    const watch = createWorkerWatch({ deps: { ...deps, config: { ...usual, worker: true } }, logger: { error: (m) => log.push(m) }, startedAt: Date.now() - 600_000 });
    const beat = (ago, state = "RUNNING") => { const beatAt = new Date(Date.now() - ago); return prisma.hqWorkerHeartbeat.upsert({ where: { workerId: "watched" }, create: { workerId: "watched", component: "HQ_WORKER", environment: deps.environment, startedAt: beatAt, beatAt, state }, update: { beatAt, state } }); };
    await prisma.hqWorkerHeartbeat.deleteMany({});
    await beat(1_000); assert.equal(await watch.check(), "ALIVE");
    await beat(360_000); assert.equal(await watch.check(), "RAISED"); assert.equal(await watch.check(), "REPORTED");
    await beat(1_000); assert.equal(await watch.check(), "ALIVE");
    await beat(1_000, "STOPPED"); assert.equal(await watch.check(), "RAISED");
    const cases = await prisma.hqExceptionCase.findMany({ where: { resourceType: "COMPONENT", resourceId: "WORKER" } });
    assert.deepEqual(cases.map((c) => [c.severity, c.occurrences]), [["CRITICAL", 2]]);
    assert.equal(log.length, 2);
    await w.worker.drain();
    assert.ok((await founder.get("/exceptions")).items.some((c) => c.id === cases[0].id), "an operator can see it");
    assert.ok(cases[0].ownerId, "and one of them owns it");
    assert.equal(await prisma.hqNotice.count({ where: { resourceType: "EXCEPTION", resourceId: cases[0].id, personId: cases[0].ownerId } }), 1, "a repeat of an open issue only counts up");
    assert.equal(await createWorkerWatch({ deps, logger: null }).check(), "SKIPPED"); // a fresh start gets its five minutes
  });
});
