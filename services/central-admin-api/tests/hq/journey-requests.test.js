"use strict";

// Request families, routing, limits, owner read-back, catalogue and inbox.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, later } = require("./world");

test("request management journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);
  const draft = (who, key, fields, extra = {}) => who.post("/requests", { typeVersionId: w.type(key), targetScope: w.scope(extra.departmentId ? { departmentId: extra.departmentId } : {}), purpose: `Synthetic ${key.toLowerCase()} request`, fields, ...(extra.evidenceIds ? { evidenceIds: extra.evidenceIds } : {}) });
  const submit = async (who, id) => w.act(who, "POST", `/requests/${id}/submit`, ["REQUEST", id], { draftVersion: (await prisma.hqRequestDraft.findFirst({ where: { requestId: id } })).revision });
  const send = async (who, key, fields, extra) => { const made = await draft(who, key, fields, extra); await submit(who, made.id); return made.id; };
  const pending = async (who, requestId) => (await who.get("/decisions/pending?limit=100")).items.find((x) => x.requestId === requestId);

  await step("people take their posts", async () => {
    s.head = await w.staff("D07", "Mina Manager", ["CHIEF_OFFICER"], { kind: "HOD" });
    s.deputy = await w.staff("D07", "Dele Deputy", ["CHIEF_OFFICER"], { kind: "DEPUTY" });
    s.eze = await w.staff("D07", "Eze Engineer");
    s.faye = await w.staff("D15", "Faye Finance", ["FINANCE_REVIEWER"]);
  });

  await step("leave stays in HR and HQ reads the outcome back", async () => {
    const leave = await prisma.leaveRequest.create({ data: { adminUserId: s.eze.accountId, leaveType: "ANNUAL", startDate: new Date(later(10 * 1440)), resumptionDate: new Date(later(15 * 1440)), reason: "Synthetic leave", status: "PENDING" } });
    s.leave = await send(s.eze, "LEAVE", { leaveType: "ANNUAL", startsAt: later(10 * 1440), endsAt: later(15 * 1440), coverage: "Dele covers", personalReason: "Private family matter", leaveRequestId: leave.id });
    await w.decide(s.leave, s.head);
    const run = await w.execute(s.eze, s.leave, "HR_LEAVE");
    assert.equal(run.executions[0].state, "DISPATCHED");
    s.leaveExecution = run.executions[0].id;
    assert.equal((await prisma.leaveRequest.findUnique({ where: { id: leave.id } })).status, "PENDING");
    await prisma.leaveRequest.update({ where: { id: leave.id }, data: { status: "APPROVED" } });
    const back = await w.act(s.eze, "POST", `/executions/${s.leaveExecution}/readback`, ["EXECUTION", s.leaveExecution], { reason: "HR has decided" });
    assert.equal(back.status, "SUCCEEDED");
    for (const who of [founder, s.head]) assert.ok(!JSON.stringify(await who.get(`/requests/${s.leave}`)).includes("Private family matter"));
    assert.ok(JSON.stringify(await s.eze.get(`/requests/${s.leave}`)).includes("Private family matter"));
  });
  await step("a request closes once proven and reopens as a linked case", async () => {
    await w.act(s.eze, "POST", `/requests/${s.leave}/close`, ["REQUEST", s.leave], { evidenceIds: [], acceptanceNote: "Leave is recorded" });
    const again = await w.act(s.eze, "POST", `/requests/${s.leave}/reopen`, ["REQUEST", s.leave], { reason: "Dates changed", evidenceIds: [] });
    assert.notEqual(again.id, s.leave);
    assert.equal((await w.row("REQUEST", s.leave)).status, "CLOSED");
    const fix = await w.act(s.head, "POST", `/executions/${s.leaveExecution}/correct`, ["EXECUTION", s.leaveExecution], { reason: "Record the wrong dates", evidenceIds: [] });
    assert.equal(fix.parentRelation, "CORRECTION");
    const events = (await s.eze.get(`/requests/${s.leave}/timeline?limit=100`)).items.map((i) => i.event);
    for (const e of ["CREATED", "SUBMITTED", "DECISION_APPROVE", "EXECUTION_SUCCEEDED"]) assert.ok(events.includes(e), `${e} missing from ${events}`);
  });
  await step("a failed owner outcome can be retried only after proof", async () => {
    const leave = await prisma.leaveRequest.create({ data: { adminUserId: s.eze.accountId, leaveType: "SICK", startDate: new Date(later(20 * 1440)), resumptionDate: new Date(later(21 * 1440)), reason: "Synthetic leave", status: "DENIED" } });
    const id = await send(s.eze, "LEAVE", { leaveType: "SICK", startsAt: later(20 * 1440), endsAt: later(21 * 1440), coverage: "Dele covers", leaveRequestId: leave.id });
    await w.decide(id, s.head);
    const run = await w.execute(s.eze, id, "HR_LEAVE");
    assert.equal(run.executions[0].state, "FAILED");
    await prisma.leaveRequest.update({ where: { id: leave.id }, data: { status: "APPROVED" } });
    const executionId = run.executions[0].id;
    const retried = await w.act(s.deputy, "POST", `/executions/${executionId}/retry`, ["EXECUTION", executionId], { failureRef: "OWNER_DENIED", reason: "HR corrected its decision" });
    assert.equal(retried.status, "SUCCEEDED");
  });

  await step("travel is clarified, revised, escalated and decided", async () => {
    const fields = { travelerId: s.eze.personId, itinerary: "Lagos to Abuja and back", startsAt: later(5 * 1440), endsAt: later(7 * 1440), fundingNote: "Team budget" };
    const made = await draft(s.eze, "TRAVEL", fields);
    await w.act(s.eze, "PATCH", `/requests/${made.id}`, ["REQUEST", made.id], { fields: { ...fields, riskNotes: "Low risk" } });
    await submit(s.eze, made.id);
    await w.decide(made.id, s.head, { choice: "RETURN", reason: "State the funding code" });
    await w.act(s.eze, "PATCH", `/requests/${made.id}`, ["REQUEST", made.id], { fields: { ...fields, fundingNote: "Team budget code 12" } });
    await submit(s.eze, made.id);
    let open = await pending(s.head, made.id) || await pending(s.deputy, made.id);
    const first = open.assigneeId === s.deputy.personId ? s.deputy : s.head;
    await first.post(`/steps/${open.id}/claim`, {}, open.version);
    await w.act(first, "POST", `/steps/${open.id}/escalate`, ["STEP", open.id], { reason: "I am away this week" });
    const second = first === s.head ? s.deputy : s.head;
    await w.act(founder, "POST", `/steps/${open.id}/reassign`, ["STEP", open.id], { alternateId: second.personId, reason: "Named alternate" });
    open = await pending(second, made.id);
    assert.equal(open.eligible, true);
    assert.equal((await w.decide(made.id, [second, s.faye])).status, "APPROVED");
    assert.equal((await s.eze.fail("POST", `/requests/${made.id}/execute`, { ifMatch: (await w.row("REQUEST", made.id)).version, body: { approvedVersionId: (await w.row("REQUEST", made.id)).currentVersionId, destinationKeys: ["HQ_PLANNING"] } })).code, "ROUTE_UNAVAILABLE");
    await w.act(s.eze, "POST", `/requests/${made.id}/close`, ["REQUEST", made.id], { evidenceIds: [], acceptanceNote: "Decision recorded" });
  });
  await step("nobody decides their own request", async () => {
    const id = await send(s.head, "TRAVEL", { travelerId: s.head.personId, itinerary: "Lagos to Kano", startsAt: later(5 * 1440), endsAt: later(7 * 1440), fundingNote: "Team budget" });
    assert.equal(await pending(s.head, id), undefined);
    const open = await prisma.hqRequestStep.findFirst({ where: { requestId: id, state: "READY" } });
    const version = await prisma.hqRequestVersion.findUnique({ where: { id: open.requestVersionId } });
    assert.ok([403, 404].includes((await s.head.fail("POST", `/steps/${open.id}/decide`, { ifMatch: open.version, body: { versionId: version.id, digest: version.digest, choice: "APPROVE", reason: "My own request" } })).status));
    await w.act(s.head, "POST", `/requests/${id}/withdraw`, ["REQUEST", id], { reason: "No longer needed" });
  });
  await step("a rejection can be revised or appealed to someone new", async () => {
    const fields = { item: "Synthetic laptop", quantity: 1, specification: "Standard build", requiredBy: later(30 * 1440).slice(0, 10), conflicts: "None known" };
    const id = await send(s.eze, "PURCHASING", fields);
    await w.decide(id, s.head, { choice: "REJECT", reason: "Use existing stock" });
    const appeal = await w.act(s.eze, "POST", `/requests/${id}/appeal`, ["REQUEST", id], { reason: "No stock is available", evidenceIds: [] });
    assert.equal((await w.decide(appeal.id, alternate)).status, "APPROVED");
    await w.act(s.eze, "POST", `/requests/${id}/revise`, ["REQUEST", id], { reason: "Correct the details", priorRevision: 1 });
    await submit(s.eze, id);
    assert.equal((await w.row("REQUEST", id)).currentRevision, 2);
    await w.decide(id, [s.head, s.faye]);
    await w.act(s.eze, "POST", `/requests/${id}/cancel`, ["REQUEST", id], { reason: "Found another source" });
  });
  await step("spending without a mandate never becomes approved", async () => {
    const made = await draft(s.eze, "SPENDING", { amount: "1000.00", currency: "NGN", costCenter: "ENG", category: "SOFTWARE", justification: "Synthetic licence cost" });
    const evidenceId = await w.upload(s.eze, { type: "REQUEST", id: made.id });
    await w.act(s.eze, "PATCH", `/requests/${made.id}`, ["REQUEST", made.id], { evidenceIds: [evidenceId] });
    await submit(s.eze, made.id);
    const request = await w.decide(made.id, [s.head, s.faye]);
    assert.notEqual(request.status, "APPROVED");
    assert.match(request.blockedReason, /MANDATE/);
    assert.equal(await prisma.hqReservation.count({ where: { entityId: w.entityId } }), 0);
  });

  await step("a policy is drafted, simulated, reviewed, published and retired", async () => {
    const policy = await founder.post("/policies", { key: "SUPPORT_ROUTE", kind: "POLICY_EXCEPTION", conditions: { family: "POLICY_EXCEPTION" }, stages: [{ stage: 1, label: "Owner review", slots: 1, quorum: 1, mandatory: true, requiredAction: "work.assign", dueMinutes: 1440 }], term: { startsAt: later(-1) } });
    const trial = await founder.post(`/policies/${policy.id}/simulate`, { scenario: { requesterId: s.eze.personId }, scope: w.scope({ departmentId: w.departments.D07 }) });
    assert.equal(trial.routable, true);
    assert.equal(trial.liveEffect, false);
    await w.act(founder, "POST", `/policies/${policy.id}/publish`, ["POLICY", policy.id], { revision: 1 }, { approve: "policy.publish" });
    s.policyId = policy.id;
  });
  await step("a department offers a service and handles what arrives", async () => {
    const calendar = { scope: { name: "Engineering hours" }, zone: "Africa/Lagos", weekdayPeriods: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ from: "08:00", to: "17:00" }]])), holidays: [], term: { startsAt: later(-1440) } };
    const made = await founder.post("/calendars", { ...calendar, approvalRef: await w.approval(founder, "calendar.manage", { input: calendar }) });
    assert.ok((await founder.get("/calendars")).items.length);
    const officeId = w.offices["Mina Manager post"];
    const offer = await s.head.post("/services", { departmentId: w.departments.D07, code: "ENG-HELP", intakeType: "ENG_HELP", ownerOfficeId: officeId, calendarId: made.id, responseMins: 480, escalationId: w.offices["Dele Deputy post"], title: "Engineering help", category: "Technology" });
    await w.act(s.head, "POST", `/services/${offer.id}/publish`, ["SERVICE", offer.id], { revision: 1 }, { approve: "offer.publish", as: "decisionRef", reviewer: alternate });
    const type = await founder.post("/request-types", { key: "ENG_HELP", name: "Engineering help", family: "POLICY_EXCEPTION", category: "Technology", form: { fields: { topic: { kind: "label", required: true } } }, ownerOfficeId: officeId, handlerKey: "HQ_PLANNING", policyId: s.policyId, serviceOfferId: offer.id });
    await w.act(founder, "POST", `/request-types/${type.id}/publish`, ["REQUEST_TYPE", type.id], { revision: 1 }, { approve: "type.publish" });
    assert.equal((await s.faye.get(`/request-types/${type.id}`)).submittable, true);
    assert.ok((await s.faye.get("/services")).items.some((i) => i.id === offer.id && !("queueOfficeId" in i)));
    const ask = await s.faye.post("/requests", { typeVersionId: type.id, targetScope: w.scope(), purpose: "Help with a report", fields: { topic: "Report export" } });
    await submit(s.faye, ask.id);
    assert.equal((await s.head.get(`/department-inbox?departmentId=${w.departments.D07}`)).items.length >= 1, true);
    const handled = await w.act(s.head, "POST", `/department-inbox/${ask.id}/assign`, ["SERVICE_REQUEST", ask.id], { staffId: s.eze.personId, dueAt: later(2880), reason: "Right specialist" });
    assert.equal((await s.eze.get(`/work/${handled.workId}`)).ownerId, s.eze.personId);
    assert.ok((await s.head.get("/queues?type=DECISION")).items.length);
    await w.act(founder, "POST", `/policies/${s.policyId}/retire`, ["POLICY", s.policyId], { reason: "Replaced by another route" });
  });
  await step("the same key repeats the result and a changed body conflicts", async () => {
    const key = crypto.randomUUID();
    const body = { typeVersionId: w.type("TRAVEL"), targetScope: w.scope(), purpose: "Repeat safety", fields: {} };
    const a = await s.eze.raw("POST", "/requests", { body, key });
    const b = await s.eze.raw("POST", "/requests", { body, key });
    assert.equal(a.data.id, b.data.id);
    assert.equal((await s.eze.fail("POST", "/requests", { body: { ...body, purpose: "Another purpose" }, key })).code, "DUPLICATE_KEY_BODY");
    assert.equal(await prisma.hqRequest.count({ where: { entityId: w.entityId, purpose: "Repeat safety" } }), 1);
  });

  await step("requests, policies and outcomes can be listed", async () => {
    for (const path of ["/requests", "/policies"]) assert.ok((await founder.get(path)).items.length, path);
    assert.equal((await s.eze.get(`/executions/${s.leaveExecution}`)).id, s.leaveExecution);
    // Eze sees only requests made by, made for or handed to Eze.
    const seen = (await s.eze.get("/requests?limit=100")).items.map((r) => r.id);
    const rows = await prisma.hqRequest.findMany({ where: { id: { in: seen } } });
    assert.ok(rows.length && rows.every((r) => [r.requesterId, r.beneficiaryId, r.assignedToId].includes(s.eze.personId)));
    assert.ok(seen.length < await prisma.hqRequest.count({ where: { entityId: w.entityId } }));
  });
});
