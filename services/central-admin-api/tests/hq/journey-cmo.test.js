"use strict";

// The mandated 24-step journey, through the real API, worker and database.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later, iso } = require("./world");

test("CMO to offboarding business journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, prisma } = w;
  const s = {};
  const step = steps(t);

  await step("01 the corporate entity exists and is active", async () => {
    const entity = await founder.get(`/entities/${w.entityId}`);
    assert.equal(entity.status, "ACTIVE");
    assert.equal(entity.parentId, null);
  });
  await step("02 its organizational structure is registered", async () => {
    const site = await founder.post("/sites", { kind: "OFFICE", code: `LAG${w.tag}`, name: "Lagos office", geography: "NG-LA", zone: "Africa/Lagos", ownerId: founder.personId });
    s.siteId = site.id;
    const org = await founder.get("/departments?limit=100");
    assert.equal(org.items.length, 40);
  });
  await step("03 all 40 department templates are loaded", async () => {
    const templates = await founder.get("/department-templates?limit=100");
    assert.equal(templates.items.length, 40);
    assert.equal(new Set(templates.items.map((d) => d.code)).size, 40);
  });
  await step("04 the Founder assignment is explicit and verified", async () => {
    const appointment = await prisma.hqAppointment.findUnique({ where: { id: w.boot.founder.appointmentId }, include: { officeRef: true } });
    assert.equal(appointment.officeRef.founder, true);
    const grant = await prisma.hqGrant.findUnique({ where: { id: w.boot.founder.grantId } });
    assert.equal(grant.sourceKind, "BOOTSTRAP");
  });
  await step("06 the Marketing and Finance departments open after review", async () => {
    await w.activateDepartment("D23");
    await w.activateDepartment("D15");
    assert.equal((await founder.get(`/departments/${w.departments.D23}`)).status, "ACTIVE");
  });
  await step("05 a CMO is appointed through independent review", async () => {
    await w.office("D23", "EXECUTIVE", "Chief Marketing Officer");
    s.cmo = await w.onboard("Chidi Cmo", w.offices["Chief Marketing Officer"]);
    await w.grant(s.cmo, "CHIEF_OFFICER", { departmentId: w.departments.D23 });
    assert.equal((await s.cmo.get(`/departments/${w.departments.D23}`)).id, w.departments.D23);
  });
  await step("07 the CMO creates an Email Marketing unit", async () => {
    const unit = await s.cmo.post("/units", { departmentId: w.departments.D23, code: `EMAIL${w.tag}`, name: `Email Marketing${w.tag && ` ${w.tag}`}`, remit: "Plans and prepares email campaigns" });
    s.unitId = unit.id;
    assert.equal(unit.status, "ACTIVE");
  });
  await step("08 an eligible unit leader is assigned", async () => {
    const office = await w.office("D23", "LEAD", "Email Marketing Lead", { unitId: s.unitId, by: s.cmo });
    s.lead = await w.onboard("Lola Lead", office, { by: s.cmo });
    await w.grant(s.lead, "UNIT_LEAD", { departmentId: w.departments.D23, unitId: s.unitId, by: s.cmo });
  });
  await step("09 a Marketing employee is onboarded", async () => {
    const office = await w.office("D23", "STAFF", "Email Marketing Specialist", { unitId: s.unitId, seats: 5, by: s.cmo });
    s.emma = await w.onboard("Emma Employee", office, { by: s.cmo });
    s.remi = await w.onboard("Remi Replacement", office, { by: s.cmo });
    const fin = await w.office("D15", "STAFF", "Finance Analyst", { seats: 5 });
    s.finn = await w.onboard("Finn Finance", fin);
  });
  await step("10 the employee is assigned a Karryam marketing brief", async () => {
    const work = await s.lead.post("/work", { title: "Karryam launch email brief", description: "Draft the Karryam launch brief. Nothing is sent.", assigneeId: s.emma.personId, reviewerId: s.lead.personId, dueAt: later(3 * 24 * 60), priority: "HIGH", unitId: s.unitId });
    s.workId = work.id;
    assert.equal(work.status, "ASSIGNED");
    const task = await prisma.task.findUnique({ where: { id: work.taskId } });
    assert.equal(task.assigneeId, s.emma.accountId);
  });
  await step("11 the employee receives the assignment", async () => {
    await w.worker.drain();
    const inbox = await s.emma.get("/me/inbox?unread=true");
    assert.ok(inbox.items.some((n) => n.resourceId === s.workId && n.category === "WORK"));
    assert.ok((await s.emma.get("/work?limit=50")).items.some((x) => x.id === s.workId));
  });
  const version = async (who = s.emma) => (await who.get(`/work/${s.workId}`)).version;
  await step("12 the employee accepts and starts", async () => {
    await s.emma.post(`/work/${s.workId}/respond`, { choice: "ACCEPT" }, await version());
    const started = await s.emma.post(`/work/${s.workId}/start`, {}, await version());
    assert.equal(started.status, "IN_PROGRESS");
  });
  await step("13 evidence is uploaded, scanned and submitted", async () => {
    s.proofId = await w.upload(s.emma, { type: "WORK", id: s.workId }, { fileName: "karryam-brief.pdf" });
    assert.equal((await s.emma.get(`/evidence/${s.proofId}`)).status, "AVAILABLE");
    const work = await s.emma.get(`/work/${s.workId}`);
    const sent = await s.emma.post(`/work/${s.workId}/submit`, { summary: "First draft of the brief", proofIds: [s.proofId], checklistVersion: work.checklistVersion }, work.version);
    assert.equal(sent.status, "IN_REVIEW");
  });
  await step("14 the lead returns it for correction", async () => {
    const back = await s.lead.post(`/work/${s.workId}/review`, { choice: "RETURN", reason: "Add the audience section" }, await version(s.lead));
    assert.equal(back.status, "IN_PROGRESS");
  });
  await step("15 it is resubmitted and approved", async () => {
    const proof = await w.upload(s.emma, { type: "WORK", id: s.workId }, { fileName: "karryam-brief-v2.pdf" });
    const work = await s.emma.get(`/work/${s.workId}`);
    await s.emma.post(`/work/${s.workId}/submit`, { summary: "Audience section added", proofIds: [proof], checklistVersion: work.checklistVersion }, work.version);
    const done = await s.lead.post(`/work/${s.workId}/review`, { choice: "ACCEPT", reason: "Complete and correct" }, await version(s.lead));
    assert.equal(done.status, "COMPLETED");
    assert.equal((await prisma.task.findUnique({ where: { id: done.taskId } })).status, "COMPLETED");
  });
  await step("16 the Founder can inspect the complete history", async () => {
    const timeline = await founder.get(`/work/${s.workId}/history?limit=100`);
    const kinds = timeline.items.map((x) => x.kind || x.event);
    for (const kind of ["CREATE", "ACCEPT", "START", "SUBMIT", "REVIEW_RETURN", "REVIEW_ACCEPT"]) assert.ok(kinds.includes(kind), `${kind} missing from ${kinds}`);
    assert.equal(kinds.filter((k) => k === "SUBMIT").length, 2);
  });
  await step("17 Finance cannot reach the work anywhere", async () => {
    assert.equal((await s.finn.fail("GET", `/work/${s.workId}`)).status, 404);
    assert.equal((await s.finn.fail("GET", `/work/${s.workId}/history`)).status, 404);
    assert.ok(!(await s.finn.get("/work?limit=100")).items.length);
    assert.ok(!JSON.stringify(await s.finn.get("/search?q=Karryam")).includes(s.workId));
    assert.equal((await s.finn.fail("GET", `/evidence/${s.proofId}`)).status, 404);
  });
  await step("18 temporary Finance review access is requested", async () => {
    s.endsAt = iso(Date.now() + (w.deployed ? 45_000 : 20 * 60_000));
    const draft = await s.finn.post("/requests", { typeVersionId: w.type("ACCESS"), targetScope: w.scope({ departmentId: w.departments.D23, purpose: "Budget check", resourceRef: { type: "WORK", id: s.workId } }), purpose: "Check the brief against the approved budget line", fields: { actions: ["work.read"], fields: ["title", "dueAt", "priority"], startsAt: iso(Date.now()), endsAt: s.endsAt } });
    await s.finn.post(`/requests/${draft.id}/submit`, { draftVersion: draft.draft?.revision ?? 1 }, draft.version);
    s.accessRequest = draft.id;
    assert.equal((await s.finn.fail("GET", `/work/${s.workId}`)).status, 404);
  });
  await step("19 the Marketing owner approves the limited access", async () => {
    await w.decide(s.accessRequest, s.cmo);
    const done = await w.execute(s.finn, s.accessRequest, "HQ_ACCESS");
    assert.equal(done.executions[0].state, "SUCCEEDED");
    s.shareId = done.executions[0].resultId;
  });
  await step("20 the reviewer sees only the approved fields", async () => {
    const seen = await s.finn.get(`/work/${s.workId}`);
    assert.equal(seen.title, "Karryam launch email brief");
    for (const hidden of ["description", "ownerId", "submittedSummary", "assignerId"]) assert.ok(!(hidden in seen), `${hidden} leaked`);
    assert.equal((await s.finn.fail("PATCH", `/work/${s.workId}`, { body: { title: "Changed", reason: "Not allowed" }, ifMatch: seen.version })).status, 403);
    assert.equal((await s.finn.fail("GET", `/evidence/${s.proofId}`)).status, 404);
  });
  await step("21 the access ends by itself at its end time", async () => {
    const real = w.deps.now;
    const at = async (ms, run) => { w.deps.now = async () => new Date(ms); try { return await run(); } finally { w.deps.now = real; } };
    const end = Date.parse(s.endsAt);
    if (w.deployed) { // the running API has only real time
      await new Promise((resolve) => { setTimeout(resolve, Math.max(0, end + 50 - Date.now())); });
      assert.equal((await s.finn.fail("GET", `/work/${s.workId}`)).status, 404);
      return;
    }
    await at(end - 1, () => s.finn.get(`/work/${s.workId}`));
    assert.equal((await at(end, () => s.finn.fail("GET", `/work/${s.workId}`))).status, 404);
  });
  await step("22 the employee is offboarded with a successor", async () => {
    const open = await s.lead.post("/work", { title: "Karryam follow-up brief", assigneeId: s.emma.personId, reviewerId: s.lead.personId, dueAt: later(5 * 24 * 60), priority: "MEDIUM", unitId: s.unitId });
    s.openWork = open.id;
    const input = { personId: s.emma.personId, scope: "ENTITY", effectiveAt: iso(Date.now()), successorId: s.remi.personId };
    const approvalRef = await w.approval(founder, "exit.start", { input });
    const exit = await founder.post("/offboarding", { ...input, reason: "Synthetic leaver", approvalRef });
    s.exitId = exit.id;
    await w.worker.drain();
    const after = await founder.get(`/offboarding/${exit.id}`);
    assert.ok(["ACTIVE", "AWAITING_CLOSURE"].includes(after.status), after.status);
  });
  await step("23 every form of access is gone", async () => {
    assert.equal((await s.emma.fail("GET", "/me/home")).status, 401);
    assert.equal((await prisma.adminUser.findUnique({ where: { id: s.emma.accountId } })).status, "INACTIVE");
    assert.equal(await prisma.adminSession.count({ where: { adminUserId: s.emma.accountId, revokedAt: null } }), 0);
    assert.equal(await prisma.hqGrant.count({ where: { personId: s.emma.personId, revokedAt: null } }), 0);
    assert.equal(await prisma.hqAppointment.count({ where: { personId: s.emma.personId, state: { in: ["ACTIVE", "SCHEDULED"] } } }), 0);
    assert.equal((await s.remi.get(`/work/${s.openWork}`)).ownerId, s.remi.personId);
  });
  await step("24 all history, approvals and audit evidence remain", async () => {
    const work = await founder.get(`/work/${s.workId}`);
    assert.equal(work.ownerId, s.emma.personId);
    assert.equal(work.status, "COMPLETED");
    assert.equal((await founder.get(`/evidence/${s.proofId}`)).status, "AVAILABLE");
    assert.ok((await founder.get(`/requests/${s.accessRequest}`)).id);
    assert.ok(await prisma.hqAuditEntry.count({ where: { actorId: s.emma.personId } }) >= 6);
    assert.ok(await prisma.adminUser.findUnique({ where: { id: s.emma.accountId } }));
    await assert.rejects(prisma.hqAuditEntry.deleteMany({ where: { actorId: s.emma.personId } }));
    await assert.rejects(prisma.adminUser.delete({ where: { id: s.emma.accountId } }));
  });
});
