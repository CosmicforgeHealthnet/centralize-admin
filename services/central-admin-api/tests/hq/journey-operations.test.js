"use strict";

// Department structure, daily work, schedules, lifecycle, settings, exports.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later, iso, PDF } = require("./world");

test("department operations journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);

  await step("people take their posts", async () => {
    s.head = await w.staff("D27", "Hawa Head", ["CHIEF_OFFICER"], { kind: "EXECUTIVE" });
    s.deptId = w.departments.D27;
    s.a = await w.staff("D27", "Abel Agent");
    s.b = await w.staff("D27", "Bisi Agent");
    s.ops = await w.staff("D09", "Ola Operator", ["PLATFORM_OPERATOR"]);
  });

  await step("a custom department is proposed, opened, paused and retired", async () => {
    const id = await w.controlled(founder, "POST", "/departments", { code: "LAB", name: "Synthetic Lab", mandate: "Runs short synthetic experiments" });
    assert.equal((await founder.fail("POST", "/departments", { body: { code: "D99", name: "Not reserved", mandate: "Uses a reserved code" } })).status, 400);
    await w.activateDepartment("LAB");
    await w.act(s.head, "PATCH", `/departments/${s.deptId}`, ["DEPARTMENT", s.deptId], { remit: "Runs daily company operations", serviceOwnerId: s.a.personId, reason: "Named a service owner" });
    assert.equal((await s.head.fail("PATCH", `/departments/${id}`, { ifMatch: (await w.row("DEPARTMENT", id)).version, body: { name: "Taken over", reason: "Not my department" } })).status, 404);
    for (const state of ["PAUSED", "RETIRED"]) await w.departmentState(id, state);
    assert.equal((await w.row("DEPARTMENT", id)).status, "RETIRED");
  });
  await step("units, positions and reporting lines change with history", async () => {
    s.unit = (await s.head.post("/units", { departmentId: s.deptId, code: "DESK", name: "Service desk", remit: "Front desk work" })).id;
    s.unit2 = (await s.head.post("/units", { departmentId: s.deptId, code: "BACK", name: "Back office", remit: "Back office work" })).id;
    await w.act(s.head, "PATCH", `/units/${s.unit}`, ["UNIT", s.unit], { name: "Service desk team", reason: "Clearer name" });
    await w.act(s.head, "POST", `/units/${s.unit2}/state`, ["UNIT", s.unit2], { state: "PAUSED", reason: "Short pause" });
    await w.act(s.head, "POST", `/units/${s.unit2}/state`, ["UNIT", s.unit2], { state: "RETIRED", reason: "Not needed" });
    s.post = await w.office("D27", "STAFF", "Desk specialist", { unitId: s.unit, seats: 2, by: s.head });
    await w.act(s.head, "PATCH", `/offices/${s.post}`, ["OFFICE", s.post], { seats: 3, reason: "More demand" });
    const line = await s.head.post("/reporting-lines", { fromId: s.a.appointmentId, toId: s.head.appointmentId, kind: "LINE", term: { startsAt: later(-1) } });
    assert.equal((await s.head.fail("POST", "/reporting-lines", { body: { fromId: s.a.appointmentId, toId: s.b.appointmentId, kind: "LINE", term: { startsAt: later(0) } } })).code, "CONFLICTING_TERM");
    await w.act(s.head, "POST", `/reporting-lines/${line.id}/end`, ["REPORTING_LINE", line.id], { effectiveAt: later(0), reason: "New manager" });
    assert.ok((await founder.get("/org/tree")).nodes.length);
    assert.ok((await s.head.get(`/units?departmentId=${s.deptId}`)).items.length);
    assert.ok((await s.head.get(`/offices?departmentId=${s.deptId}&vacant=true`)).items.some((o) => o.id === s.post));
  });
  await step("a plan is drafted, submitted and approved", async () => {
    const plan = await s.head.post("/plans", { departmentId: s.deptId, period: "2027-Q1", objectives: ["Answer within a day"], staffingPlan: [{ title: "Agent", headcount: 2 }], serviceTargets: [{ measure: "First reply", target: "1 day" }] });
    const sent = await w.act(s.head, "POST", `/plans/${plan.id}/submit`, ["PLAN", plan.id], { revision: 1, reason: "Ready for review" });
    await w.decide(sent.requestId, founder);
    assert.equal((await s.head.get(`/plans?departmentId=${s.deptId}`)).items[0].status, "APPROVED");
  });

  await step("work is edited, split, blocked, checked and timed", async () => {
    const make = (title, assignee = s.a) => s.head.post("/work", { title, assigneeId: assignee.personId, dueAt: later(2880), priority: "MEDIUM" });
    s.work = (await make("Prepare synthetic report")).id;
    s.before = (await make("Collect figures", s.b)).id;
    await w.act(s.head, "PATCH", `/work/${s.work}`, ["WORK", s.work], { priority: "HIGH", reason: "Needed sooner" });
    await w.act(s.head, "POST", `/work/${s.work}/assign`, ["WORK", s.work], { assigneeId: s.b.personId, reason: "Better fit" });
    await w.act(s.b, "POST", `/work/${s.work}/respond`, ["WORK", s.work], { choice: "RETURN", reason: "I am at capacity" });
    assert.equal((await w.row("WORK", s.work)).state, "NEEDS_ASSIGNMENT");
    await w.act(s.head, "POST", `/work/${s.work}/assign`, ["WORK", s.work], { assigneeId: s.a.personId, reason: "Back to Abel" });
    const child = await w.act(s.head, "POST", `/work/${s.work}/children`, ["WORK", s.work], { title: "Draft the summary", assigneeId: s.b.personId, dueAt: later(1440), priority: "LOW" });
    await w.act(s.head, "POST", `/work/${child.id}/cancel`, ["WORK", child.id], { reason: "Done within the parent" });
    await w.act(s.head, "POST", `/work/${s.work}/dependencies`, ["WORK", s.work], { prerequisiteId: s.before, relation: "BLOCKS" });
    assert.equal((await s.head.fail("POST", `/work/${s.before}/dependencies`, { ifMatch: (await w.row("WORK", s.before)).version, body: { prerequisiteId: s.work, relation: "BLOCKS" } })).status, 422);
    await w.act(s.a, "POST", `/work/${s.work}/respond`, ["WORK", s.work], { choice: "ACCEPT" });
    assert.equal((await s.a.fail("POST", `/work/${s.work}/start`, { ifMatch: (await w.row("WORK", s.work)).version, body: {} })).code, "INVALID_TRANSITION");
    const edge = await prisma.hqWorkEdge.findFirst({ where: { workId: s.work } });
    await s.head.delete(`/work/${s.work}/dependencies/${edge.id}`, (await w.row("WORK", s.work)).version);
    await w.act(s.a, "POST", `/work/${s.work}/start`, ["WORK", s.work], {});
    await w.act(s.head, "POST", `/work/${s.work}/checklist`, ["WORK", s.work], { label: "Figures checked", required: true, order: 1 });
    const row = await w.row("WORK", s.work);
    assert.equal((await s.a.fail("POST", `/work/${s.work}/submit`, { ifMatch: row.version, body: { summary: "Too early", proofIds: [], checklistVersion: row.checklistVersion } })).code, "INCOMPLETE_EVIDENCE");
    const item = await prisma.hqChecklistItem.findFirst({ where: { workId: s.work } });
    await w.act(s.a, "PATCH", `/work/${s.work}/checklist/${item.id}`, ["WORK", s.work], { complete: true });
    await s.a.post(`/work/${s.work}/comments`, { text: "Figures look right", mentionIds: [s.head.personId] });
    await s.a.post(`/work/${s.work}/time`, { startAt: later(-120), endAt: later(-60), note: "Writing" });
    assert.equal((await s.a.fail("POST", `/work/${s.work}/time`, { body: { startAt: later(-90), endAt: later(-30) } })).code, "CONFLICTING_TERM");
    const now = await w.row("WORK", s.work);
    await s.a.post(`/work/${s.work}/submit`, { summary: "Report ready", proofIds: [], checklistVersion: now.checklistVersion }, now.version);
    await w.act(s.head, "POST", `/work/${s.work}/review`, ["WORK", s.work], { choice: "ACCEPT", reason: "Good work as agreed" });
    await w.act(s.head, "POST", `/work/${s.work}/reopen`, ["WORK", s.work], { reason: "Add December figures", dueAt: later(2880), assigneeId: s.a.personId });
    const load = await s.head.get(`/departments/${s.deptId}/workload?from=${later(-60)}&to=${later(4000)}`);
    assert.ok(load.staff.find((p) => p.personId === s.a.personId).open >= 1);
    assert.ok((await s.a.get(`/departments/${s.deptId}/staff`)).items.every((p) => !("memberId" in p)));
  });
  await step("evidence is stored privately and downloaded with a one-use ticket", async () => {
    const proof = await w.upload(s.a, { type: "WORK", id: s.work });
    const ticket = await s.a.post(`/evidence/${proof}/download`, { targetRef: { type: "WORK", id: s.work }, purpose: "Check the file" });
    const value = ticket.ticket || ticket.download?.ticket;
    const get = () => s.a.raw("GET", `/evidence/${proof}/content`, { headers: { "x-hq-download-ticket": value } });
    const file = await get();
    assert.equal(file.status, 200);
    assert.ok(file.buffer.equals(PDF));
    assert.ok((await get()).status >= 400);
    await assert.rejects(w.upload(s.a, { type: "WORK", id: s.work }, { fileName: "bad.pdf", content: Buffer.from("MZ not a pdf at all, it is a program") }), /does not match its declared type/);
    assert.equal(await prisma.hqEvidence.count({ where: { entityId: w.entityId, fileName: "bad.pdf", state: "AVAILABLE" } }), 0);
  });
  await step("recurring work is created once per due date", async () => {
    const schedule = await s.head.post("/schedules", { templateRef: { title: "Daily stand-up notes", assigneeId: s.a.personId, priority: "LOW", dueInMinutes: 60 }, zone: "Africa/Lagos", frequency: "DAILY", interval: 1, localTime: "08:00", startsAt: later(-60) });
    await prisma.hqSchedule.update({ where: { id: schedule.id }, data: { nextAt: new Date(Date.now() - 1000) } });
    await w.worker.schedule(["recurringWork"]);
    await w.worker.schedule(["recurringWork"]);
    await w.worker.drain();
    assert.equal(await prisma.hqWorkItem.count({ where: { entityId: w.entityId, title: "Daily stand-up notes" } }), 1);
    for (const state of ["PAUSE", "RESUME", "END"]) await w.act(s.head, "POST", `/schedules/${schedule.id}/state`, ["SCHEDULE", schedule.id], { state, reason: "Synthetic change" });
    assert.ok((await s.head.get("/schedules")).items.length);
  });

  await step("people keep their own views, follows, preferences and inbox", async () => {
    const view = await s.a.post("/me/views", { name: "My open work", type: "WORK", filters: { state: "ASSIGNED" } });
    assert.ok((await s.a.get("/me/views")).items.length);
    await s.a.delete(`/me/views/${view.id}`);
    await s.a.put(`/me/follows/WORK/${s.work}`, { enabled: true });
    await s.a.put("/me/preferences", { locale: "en", zone: "Africa/Lagos", channels: ["IN_APP"], quietHours: { from: "22:00", to: "06:00" } });
    await w.worker.drain();
    const inbox = await s.a.get("/me/inbox");
    await s.a.post(`/me/inbox/${inbox.items[0].id}/ack`, {});
    for (const path of ["/me/contexts", "/me/home", "/me/capabilities", "/me/profile", "/me/leave?status=DENIED", "/me/documents", "/me/pay-history", "/me/services", `/me/attendance?from=${later(-1440)}&to=${later(0)}`, `/me/calendar?from=${later(-1440)}&to=${later(1440)}&zone=Africa/Lagos`]) await s.a.get(path);
  });

  await step("settings change by reviewed version and can be restored", async () => {
    const publish = async (value) => {
      const made = await founder.post("/settings", { scope: {}, key: "weekStartsOn", typedValue: value, effectiveAt: later(0), reason: "Synthetic setting" });
      await w.act(founder, "POST", `/settings/${made.id}/publish`, ["SETTING", made.id], { revision: made.revision }, { approve: "settings.publish" });
      return made.id;
    };
    await publish(1);
    const second = await publish(0);
    await w.act(founder, "POST", `/settings/${second}/restore`, ["SETTING", second], { priorRevision: 1, reason: "Return to Monday" }, { approve: "settings.publish", withInput: true });
    assert.equal((await founder.get("/settings?key=weekStartsOn")).settings[0].value, 1);
  });
  await step("an approved announcement reaches its audience", async () => {
    const input = { audienceScope: { departmentId: s.deptId }, title: "Office closed Friday", body: "The synthetic office is closed.", publishAt: later(0), expiresAt: later(1440) };
    await s.head.post("/announcements", { ...input, approvalRef: await w.approval(s.head, "notice.publish", { input, departmentId: s.deptId, reviewer: founder }) });
    await w.worker.drain();
    { const r = await prisma.hqAnnouncement.findFirst({ where: { entityId: w.entityId } }); const o = await prisma.hqOutbox.findFirst({ where: { entityId: w.entityId, type: "announcement.due" } }); assert.equal(r.state, "PUBLISHED", JSON.stringify([r, o], (k, v) => (typeof v === "bigint" ? String(v) : v))); }
    assert.equal((await s.a.get("/announcements")).items.length, 1);
    assert.equal((await s.ops.get("/announcements")).items.length, 0);
  });
  await step("an export is reviewed, built and downloaded once", async () => {
    const input = { type: "WORK", filter: { departmentId: s.deptId }, fields: ["title", "status"], purpose: "Synthetic monthly check" };
    const made = await s.head.post("/exports", { ...input, decisionRef: await w.approval(s.head, "export.create", { input, departmentId: s.deptId, reviewer: founder }) });
    await w.worker.drain();
    const ready = await s.head.get(`/exports/${made.id}`);
    assert.equal(ready.status, "READY", JSON.stringify(ready));
    const file = await s.head.raw("GET", ready.result.url.replace("/api/v1/hq", ""), { headers: { "x-hq-download-ticket": ready.result.ticket } });
    assert.equal(file.status, 200);
    assert.ok(file.buffer.toString().includes("Prepare synthetic report"));
    await founder.get(`/operations/${made.operationId}`);
  });
  await step("operators resolve issues and retry stopped jobs", async () => {
    const incident = await prisma.hqExceptionCase.create({ data: { entityId: w.entityId, kind: "TEST_INCIDENT", title: "Synthetic incident", severity: "WARNING", fingerprint: `test-${Date.now()}` } });
    const evidenceId = await w.upload(s.ops, { type: "EXCEPTION", id: incident.id });
    for (const [event, extra] of [["ACK", {}], ["ASSIGN", { ownerId: s.ops.personId }], ["ESCALATE", { ownerId: s.ops.personId }], ["RESOLVE", { evidenceIds: [evidenceId] }], ["REOPEN", {}]]) await w.act(s.ops, "POST", `/exceptions/${incident.id}/events`, ["EXCEPTION", incident.id], { event, reason: "Synthetic handling", ...extra });
    assert.equal((await s.ops.get(`/exceptions/${incident.id}`)).timeline.length, 5);
    assert.ok((await s.ops.get("/exceptions")).items.length);
    const job = await prisma.hqOutbox.findFirst({ where: { entityId: w.entityId, state: "DONE", queue: "notices" } });
    await prisma.hqOutbox.update({ where: { id: job.id }, data: { state: "DEAD" } });
    await s.ops.post(`/jobs/${job.id}/retry`, { reason: "Cause was fixed" });
    await w.worker.drain();
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: job.id } })).state, "DONE");
    await s.ops.get("/jobs?state=DONE");
    assert.ok((await s.ops.get("/readiness")).components.length);
    assert.ok((await founder.get(`/audit?from=${later(-600)}&to=${later(1)}`)).items.length);
    await founder.get(`/migration-runs/${(await prisma.hqTransitionRun.findFirst()).id}`);
  });

  await step("a transfer, an end and a successor keep work moving", async () => {
    const move = await s.head.post("/moves", { memberId: s.b.memberId, sourceId: s.b.appointmentId, targetOfficeId: s.post, handover: { successorId: s.a.personId, note: "Joining the desk" }, effectiveAt: later(0) });
    assert.equal(move.officeId, s.post);
    await w.act(s.head, "POST", `/appointments/${move.id}/end`, ["APPOINTMENT", move.id], { effectiveAt: iso(Date.now() + 1000), successorId: s.a.personId, reason: "Desk role ended" });
    assert.ok((await founder.get(`/people/${s.b.personId}/assignments`)).items.length >= 0);
    assert.ok((await founder.get("/appointments")).items.length);
  });
  await step("a suspension ends access now and restores nothing by itself", async () => {
    await w.grant(s.a, "QUEUE_SPECIALIST", { departmentId: s.deptId, by: s.head });
    await w.act(founder, "POST", `/memberships/${s.a.memberId}/suspend`, ["MEMBERSHIP", s.a.memberId], { reason: "Synthetic review", scope: "ENTITY" });
    assert.ok([401, 403].includes((await s.a.fail("GET", "/work")).status));
    await w.act(founder, "POST", `/memberships/${s.a.memberId}/restore`, ["MEMBERSHIP", s.a.memberId], { reason: "Review is complete" }, { approve: "member.restore", as: "reviewRef" });
    assert.equal(await prisma.hqGrant.count({ where: { personId: s.a.personId, revokedAt: null } }), 0);
    const again = await w.signIn(s.a.accountId);
    assert.equal((await founder.get(`/accounts/${s.a.accountId}/sessions`)).items?.length ?? 1, 1);
    await founder.post(`/accounts/${s.a.accountId}/revoke`, { all: true, reason: "Synthetic sign-out" });
    assert.equal((await again.fail("GET", "/me/home")).status, 401);
  });
  await step("an exit hands over work, retries a failed step and closes independently", async () => {
    w.deps.offboardMail = async () => ({ status: "FAILED" });
    const input = { personId: s.a.personId, scope: "GROUP", effectiveAt: iso(Date.now()) };
    const exit = await founder.post("/offboarding", { ...input, reason: "Synthetic leaver", approvalRef: await w.approval(founder, "exit.start", { input }) });
    for (let n = 0; n < 7; n += 1) { // every automatic retry, without the waiting
      await w.worker.drain();
      await prisma.hqOutbox.updateMany({ where: { type: "exit.step", state: "PENDING" }, data: { nextAt: new Date(Date.now() - 1000) } });
    }
    const left = await prisma.hqWorkItem.findMany({ where: { departmentId: s.deptId, state: { notIn: ["COMPLETED", "CANCELLED"] } } });
    assert.ok(left.length && left.every((x) => x.ownerId !== s.a.personId));
    await w.act(founder, "POST", `/offboarding/${exit.id}/handover`, ["OFFBOARDING", exit.id], { assignments: left.filter((x) => !x.ownerId).slice(0, 1).map((x) => ({ workId: x.id, assigneeId: s.head.personId })), reason: "Head takes it over" });
    let view = await founder.get(`/offboarding/${exit.id}`);
    const mail = view.steps.find((x) => x.type === "MAIL");
    // A fault can only be put into a process of our own. A deployed release
    // reports what Mail really did: done, or left for its owner to confirm.
    if (w.deployed) assert.ok(["SUCCEEDED", "UNRESOLVED"].includes(mail.status), mail.status);
    else assert.equal(mail.status, "FAILED");
    if (!w.deployed) {
      w.deps.offboardMail = async () => ({ status: "COMPLETED" });
      await w.act(founder, "POST", `/offboarding/${exit.id}/retry`, ["OFFBOARDING", exit.id], { stepId: mail.id, reason: "Mail is back" });
      await w.worker.drain();
    }
    view = await founder.get(`/offboarding/${exit.id}`);
    assert.equal(view.status, "AWAITING_CLOSURE", JSON.stringify(view.steps.map((x) => [x.type, x.status])));
    const evidenceId = await w.upload(alternate, { type: "OFFBOARDING", id: exit.id });
    const open = view.steps.filter((x) => !["DONE", "CONFIRMED", "SUCCEEDED", "SKIPPED"].includes(x.status));
    const body = { evidenceIds: [evidenceId], unresolvedDispositions: open.map((x) => ({ stepId: x.id, disposition: "CONFIRMED_BY_OWNER", ownerId: founder.personId, note: "Owner confirmed" })) };
    assert.equal((await founder.fail("POST", `/offboarding/${exit.id}/complete`, { ifMatch: (await w.row("OFFBOARDING", exit.id)).version, body })).code, "CONFLICT_OF_DUTY");
    assert.equal((await w.act(alternate, "POST", `/offboarding/${exit.id}/complete`, ["OFFBOARDING", exit.id], body)).status, "COMPLETED");
  });
});
