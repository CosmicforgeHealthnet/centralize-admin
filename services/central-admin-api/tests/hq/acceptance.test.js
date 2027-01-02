"use strict";

// Acceptance cases the journeys do not reach: lost quorum and recusal,
// mismatched signatures, closure with something still owed, every request
// template, an unrelated company group and an export that loses its basis.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, later, iso } = require("./world");

test("corporate, request and export acceptance cases", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);
  const AREAS = ["PEOPLE", "WORK", "RECORDS", "ACCESS", "FINANCE", "PRODUCTS"].map((area) => ({ area, status: "CLEAR" }));

  await step("people take their posts", async () => {
    s.sec = await w.staff("D35", "Sade Secretary", ["COMPANY_SECRETARY"]);
    s.head = await w.staff("D07", "Hana Head", ["HEAD_OF_DEPARTMENT"], { kind: "HOD" });
    s.chief = await w.staff("D07", "Chidi Chief", ["CHIEF_OFFICER"], { kind: "EXECUTIVE" });
    s.eze = await w.staff("D07", "Eze Engineer");
    s.fin = await w.staff("D15", "Fola Finance", ["FINANCE_REVIEWER"]);
    s.hr = await w.staff("D19", "Ifeoma People", ["PEOPLE_OFFICER"]);
    await w.grant(s.fin, "FINANCE_REVIEWER", { departmentId: w.departments.D07 });
  });

  await step("without a quorum nothing is resolved, and a recusal counts as one", async () => {
    s.body = await w.controlled(s.sec, "POST", "/bodies", { kind: "BOARD", name: "Synthetic board", chairId: alternate.personId, secretaryId: s.sec.personId, quorumRule: { type: "COUNT", value: 2, recusalReducesEligible: false }, votingRule: { threshold: "MAJORITY", basis: "VOTES_CAST" }, policyRef: "ARTICLES-TEST" }, { reviewer: founder });
    for (const [who, position, reviewer] of [[founder, "Director A", alternate], [alternate, "Chair", founder], [s.head, "Director B", founder]]) await w.act(s.sec, "POST", `/bodies/${s.body}/seats`, ["BODY", s.body], { personId: who.personId, position, weight: "1", term: { startsAt: later(-1) } }, { approve: "body.manage", as: "decisionRef", withInput: true, reviewer });
    s.minutes = await w.record(s.sec, "MINUTES", "Synthetic minutes");
    const meeting = await s.sec.post("/meetings", { bodyId: s.body, scheduledAt: later(0), agenda: ["Dividend"], recordRefs: [s.minutes.id] });
    await w.act(s.sec, "POST", `/meetings/${meeting.id}/open`, ["MEETING", meeting.id], { attendeeIds: [founder.personId, alternate.personId, s.head.personId], declarations: [] });
    const motion = async () => (await w.act(s.sec, "POST", `/meetings/${meeting.id}/motions`, ["MEETING", meeting.id], { text: "Approve the synthetic dividend", scope: { agendaItem: "Dividend" }, effectiveAt: later(-1) })).id;
    const vote = (who, id, choice, extra = {}) => w.act(who, "POST", `/motions/${id}/votes`, ["MOTION", id], { choice, ...extra });
    const decide = (id) => w.act(s.sec, "POST", `/motions/${id}/decide`, ["MOTION", id], { reason: "Votes counted", minutesRef: s.minutes.versionId });
    s.lost = await motion();
    await vote(founder, s.lost, "FOR");
    await vote(alternate, s.lost, "RECUSED", { conflictReason: "Shareholder" });
    await vote(s.head, s.lost, "RECUSED", { conflictReason: "Shareholder" });
    assert.equal((await decide(s.lost)).outcome, "UNRESOLVED");
    const record = await w.record(s.sec, "RESOLUTION", "Dividend resolution");
    const signatureEvidenceId = await w.upload(s.sec, { type: "RECORD", id: record.id });
    const sign = (body) => w.row("RECORD", record.id).then((row) => s.sec.fail("POST", `/records/${record.id}/sign`, { ifMatch: row.version, body: { revision: 1, signatureEvidenceId, ...body } }));
    assert.equal((await sign({ approvalRef: s.lost })).code, "INCOMPLETE_EVIDENCE");
    s.passed = await motion();
    await vote(founder, s.passed, "FOR");
    await vote(alternate, s.passed, "FOR");
    await vote(s.head, s.passed, "AGAINST");
    assert.equal((await decide(s.passed)).outcome, "PASSED");
    Object.assign(s, { record, signatureEvidenceId, sign });
  });
  await step("a signature must be for the exact revision, separate and by the right person", async () => {
    const version = await prisma.hqRecordVersion.findFirst({ where: { recordId: s.record.id } });
    assert.equal((await s.sign({ approvalRef: s.passed, signatureEvidenceId: version.evidenceId })).code, "INCOMPLETE_EVIDENCE");
    assert.equal((await s.sign({ approvalRef: s.passed, revision: 2 })).code, "INVALID_TRANSITION");
    await w.revise(s.sec, s.record.id, { title: "Changed wording" });
    assert.equal((await s.sign({ approvalRef: s.passed })).code, "INVALID_TRANSITION");
    assert.equal(await prisma.hqRecordVersion.count({ where: { recordId: s.record.id, signedAt: { not: null } } }), 0);
  });

  await step("a branch cannot close while something is still owed", async () => {
    const evidenceIds = [await w.upload(founder, w.entityRef())];
    s.branch = await w.controlled(founder, "POST", "/entities", { parentId: w.entityId, code: "BR1", legalName: "Synthetic Branch", kind: "BRANCH_COMPANY", country: "NG", currency: "NGN", zone: "Africa/Lagos", registrationRef: "RC-TEST-9", evidenceIds });
    const obligation = await founder.post("/obligations", { subjectRef: await w.ref("ENTITY", s.branch), kind: "FILING", ownerId: s.sec.personId, dueAt: later(30 * 1440), noticeAt: later(10) });
    const open = async () => {
      const effectiveAt = iso(Date.now() + 300);
      const change = await founder.post("/changes", { kind: "CLOSURE", targetRef: await w.ref("ENTITY", s.branch), effectiveAt, reason: "Close the synthetic branch", successorMap: [] });
      await w.act(founder, "POST", `/changes/${change.id}/impact`, ["CHANGE", change.id], { evidenceIds: [], externalAssessments: AREAS });
      return { id: change.id, effectiveAt };
    };
    const first = await open();
    assert.equal((await founder.get(`/changes/${first.id}`)).impact.areas.find((a) => a.area === "RECORDS").counts.openObligations, 1);
    const refused = await founder.fail("POST", `/changes/${first.id}/submit`, { ifMatch: (await w.row("CHANGE", first.id)).version, body: { impactVersion: 1, requestedDate: first.effectiveAt } });
    assert.equal(refused.code, "INVALID_TRANSITION");
    assert.match(refused.body.message, /openObligations 1/);
    await prisma.hqObligation.update({ where: { id: obligation.id }, data: { status: "CLOSED" } });
    const second = await open();
    const sent = await w.act(founder, "POST", `/changes/${second.id}/submit`, ["CHANGE", second.id], { impactVersion: 1, requestedDate: second.effectiveAt });
    await w.decide(sent.requestId, alternate);
    // Something new is owed after approval: the closure goes back to review.
    await prisma.hqObligation.update({ where: { id: obligation.id }, data: { status: "OPEN" } });
    await new Promise((resolve) => { setTimeout(resolve, 350); });
    const applied = await w.act(founder, "POST", `/changes/${second.id}/apply`, ["CHANGE", second.id], { requestVersionId: sent.requestVersionId });
    assert.equal(applied.applied, false);
    assert.notEqual((await w.row("ENTITY", s.branch)).state, "CLOSED");
  });

  await step("every request template can be drafted, submitted and reaches a real reviewer", async () => {
    const term = { startsAt: later(5 * 1440), endsAt: later(7 * 1440) };
    const reason = "Synthetic justification text";
    const work = await s.head.post("/work", { title: "Synthetic item", assigneeId: s.head.personId, dueAt: later(1440), priority: "LOW" });
    const forms = {
      STAFFING: { officeTitle: "Engineer", headcount: 1, startsAt: term.startsAt, managerId: s.head.personId, justification: reason },
      SPENDING: { amount: "10.00", currency: "NGN", costCenter: "ENG", category: "SOFTWARE", justification: reason },
      ACCESS: { actions: ["work.read"], fields: ["title"], startsAt: later(0), endsAt: later(600) },
      TRAVEL: { travelerId: s.eze.personId, itinerary: "Lagos to Kano", fundingNote: "Team budget", ...term },
      LEAVE: { leaveType: "ANNUAL", coverage: "Head covers", ...term },
      PURCHASING: { item: "Laptop", quantity: 1, specification: "Standard build", requiredBy: later(30 * 1440).slice(0, 10), conflicts: "None known" },
      POLICY_EXCEPTION: { ruleVersion: "RULE-1", target: "One laptop", justification: reason, compensatingControl: "Weekly manual check", risk: "LOW", ...term },
      PUBLICATION: { brand: "Karryam", channel: "EMAIL", audience: "Synthetic list" },
      PRODUCT_ACTION: { productKey: "karryam", capability: "drivers.review", target: "Synthetic case" },
    };
    assert.equal(Object.keys(forms).length, 9);
    for (const [key, fields] of Object.entries(forms)) {
      const draft = await s.eze.post("/requests", { typeVersionId: w.type(key), targetScope: w.scope({ departmentId: w.departments.D07, ...(key === "ACCESS" ? { resourceRef: { type: "WORK", id: work.id } } : {}) }), purpose: `Synthetic ${key}`, fields });
      if (key === "SPENDING") {
        const evidenceId = await w.upload(s.eze, { type: "REQUEST", id: draft.id });
        await w.act(s.eze, "PATCH", `/requests/${draft.id}`, ["REQUEST", draft.id], { evidenceIds: [evidenceId] });
      }
      const row = await w.row("REQUEST", draft.id);
      const current = await s.eze.get(`/requests/${draft.id}`);
      const sent = await s.eze.post(`/requests/${draft.id}/submit`, { draftVersion: current.draft.revision }, row.version);
      const after = await w.row("REQUEST", draft.id);
      const routed = await prisma.hqRequestStep.findMany({ where: { requestId: draft.id }, orderBy: { stage: "asc" } });
      t.diagnostic(`${key}: ${after.status}${after.blockedReason ? ` (${after.blockedReason})` : ""}, ${routed.length} stage(s)`);
      assert.ok(["IN_REVIEW", "BLOCKED"].includes(after.status), `${key} ${JSON.stringify(sent)}`);
      // Blocked is only ever "nobody independent can review this", said aloud.
      if (after.status === "BLOCKED") assert.match(after.blockedReason, /^NO_ELIGIBLE_REVIEWER_STAGE_\d$/);
      assert.ok(routed.every((r) => r.assigneeId !== s.eze.personId), key);
      assert.equal(await prisma.hqExecution.count({ where: { requestId: draft.id } }), 0, "submitting never executes");
    }
  });

  const ask = async (who, key, fields, scope = {}) => {
    const draft = await who.post("/requests", { typeVersionId: w.type(key), targetScope: w.scope({ departmentId: w.departments.D07, ...scope }), purpose: `Synthetic ${key}`, fields });
    const current = await who.get(`/requests/${draft.id}`);
    await who.post(`/requests/${draft.id}/submit`, { draftVersion: current.draft.revision }, current.version);
    return draft.id;
  };
  await step("an approved publication or product action is never reported as done by HQ", async () => {
    const post = await prisma.socialPost.findFirst().catch(() => null);
    assert.equal(post, null, "no live marketing record exists here");
    for (const [key, destination, fields] of [["PUBLICATION", "MARKETING_PUBLICATION", { brand: "Karryam", channel: "EMAIL", audience: "Synthetic list" }], ["PRODUCT_ACTION", "PRODUCT_ACTION", { productKey: "karryam", capability: "drivers.review", target: "Synthetic case" }]]) {
      const id = await ask(s.eze, key, fields);
      const reviewer = (await prisma.hqRequestStep.findFirst({ where: { requestId: id, state: "READY" } })).assigneeId;
      assert.equal((await w.decide(id, [s.head, s.chief, founder, alternate].find((p) => p.personId === reviewer))).status, "APPROVED");
      const row = await w.row("REQUEST", id);
      const r = await s.eze.raw("POST", `/requests/${id}/execute`, { ifMatch: row.version, body: { approvedVersionId: row.currentVersionId, destinationKeys: [destination] } });
      const states = (await prisma.hqExecution.findMany({ where: { requestId: id } })).map((e) => e.state);
      assert.ok(!states.includes("SUCCEEDED"), `${key} ${states}`);
      assert.notEqual((await w.row("REQUEST", id)).status, "SUCCEEDED");
      t.diagnostic(`${key} without an owner record: HTTP ${r.status} ${r.code || states}`);
    }
  });
  await step("with no independent reviewer a request is blocked and nothing is skipped", async () => {
    const held = await prisma.hqGrant.findMany({ where: { revokedAt: null, roleVersionRef: { roleActionRoleVersionIdList: { some: { actionKey: "mandate.read" } } } }, select: { id: true } });
    const ids = held.map((g) => g.id);
    await prisma.hqGrant.updateMany({ where: { id: { in: ids } }, data: { revokedAt: new Date() } });
    const id = await ask(s.eze, "TRAVEL", { travelerId: s.eze.personId, itinerary: "Lagos to Jos", startsAt: later(7200), endsAt: later(8640), fundingNote: "Team budget" });
    const row = await w.row("REQUEST", id);
    assert.equal(row.status, "BLOCKED");
    assert.match(row.blockedReason, /^NO_ELIGIBLE_REVIEWER_STAGE_\d$/);
    await prisma.hqGrant.updateMany({ where: { id: { in: ids } }, data: { revokedAt: null } });
  });
  await step("a stage that needs two people waits for both", async () => {
    const policy = await founder.post("/policies", { key: "PAIR_REVIEW", kind: "POLICY_EXCEPTION", conditions: { family: "POLICY_EXCEPTION" }, stages: [{ stage: 1, label: "Two people", slots: 2, quorum: 2, mandatory: true, requiredAction: "work.assign", dueMinutes: 1440 }], term: { startsAt: later(-1) } });
    await w.act(founder, "POST", `/policies/${policy.id}/publish`, ["POLICY", policy.id], { revision: 1 }, { approve: "policy.publish" });
    const type = await founder.post("/request-types", { key: "PAIR", name: "Two person review", family: "POLICY_EXCEPTION", category: "Governance", form: { fields: { topic: { kind: "label", required: true } } }, ownerOfficeId: w.offices["Hana Head post"], handlerKey: "HQ_PLANNING", policyId: policy.id });
    await w.act(founder, "POST", `/request-types/${type.id}/publish`, ["REQUEST_TYPE", type.id], { revision: 1 }, { approve: "type.publish" });
    const draft = await s.eze.post("/requests", { typeVersionId: type.id, targetScope: w.scope({ departmentId: w.departments.D07 }), purpose: "Two person check", fields: { topic: "Synthetic" } });
    await s.eze.post(`/requests/${draft.id}/submit`, { draftVersion: 1 }, draft.version);
    assert.equal((await w.decide(draft.id, s.head)).status, "IN_REVIEW");
    await assert.rejects(w.decide(draft.id, s.head), /CONFLICT_OF_DUTY/);
    assert.equal((await w.decide(draft.id, s.chief)).status, "APPROVED");
  });
  await step("a growing queue is reported, drains completely and repeats nothing", async () => {
    await w.worker.drain();
    const before = await prisma.hqNotice.count();
    for (let i = 0; i < 40; i += 1) await s.head.post("/work", { title: `Queue item ${i}`, assigneeId: s.eze.personId, dueAt: later(1440), priority: "LOW" });
    await prisma.hqOutbox.updateMany({ where: { state: "PENDING", nextAt: { lte: new Date() } }, data: { nextAt: new Date(Date.now() - 10 * 60_000) } });
    const { probes } = require("../../src/modules/hq/platform/health");
    const queue = async () => (typeof probes === "function" ? probes(w.deps) : probes).QUEUE();
    assert.deepEqual(await queue(), { state: "DEGRADED", reasonCode: "BACKLOG" });
    await w.worker.drain();
    assert.equal(await prisma.hqOutbox.count({ where: { state: "PENDING", nextAt: { lte: new Date() } } }), 0);
    assert.equal(await prisma.hqNotice.count(), before + 40);
  });

  await step("an unrelated company group is invisible, even to the Founder", async () => {
    const { id: _i, createdAt: _c, updatedAt: _u, ...own } = await prisma.hqEntity.findUnique({ where: { id: w.entityId } });
    const id = crypto.randomUUID();
    const group = await prisma.hqEntity.create({ data: { ...own, id, groupId: id, code: "ZZ", legalName: "Hidden Unrelated Group", registrationRef: "RC-HIDDEN" } });
    assert.ok(!JSON.stringify(await founder.get("/entities?limit=100")).includes("Hidden Unrelated"));
    assert.equal((await founder.fail("GET", `/entities/${group.id}`)).status, 404);
    founder.entity = group.id;
    const r = await founder.fail("GET", "/work");
    founder.entity = null;
    assert.equal(r.code, "SCOPE_DENIED");
  });

  await step("an export loses its file when access changes or time runs out", async () => {
    const departmentId = w.departments.D07;
    const input = { type: "WORK", filter: { departmentId }, fields: ["title", "status"], purpose: "Synthetic check" };
    const request = async () => s.chief.post("/exports", { ...input, decisionRef: await w.approval(s.chief, "export.create", { input, departmentId, reviewer: founder }) });
    const late = await request();
    await w.worker.drain();
    const ready = await s.chief.get(`/exports/${late.id}`);
    const fetchFile = () => s.chief.raw("GET", ready.result.url.replace("/api/v1/hq", ""), { headers: { "x-hq-download-ticket": ready.result.ticket } });
    await prisma.hqExportJob.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.ok((await fetchFile()).status >= 400, "an expired export is refused before any clean-up runs");
    const { objectRef } = await prisma.hqExportJob.findUnique({ where: { id: late.id } });
    await w.worker.schedule(["exportFiles"]);
    assert.equal((await prisma.hqExportJob.findUnique({ where: { id: late.id } })).state, "EXPIRED");
    await assert.rejects(w.storage.get(objectRef));
    // Access changes between asking and building.
    const mid = await request();
    await prisma.hqPerson.update({ where: { id: s.chief.personId }, data: { policyEpoch: { increment: 1 } } });
    await w.worker.drain();
    const gone = await prisma.hqExportJob.findUnique({ where: { id: mid.id } });
    assert.deepEqual([gone.state, gone.objectRef], ["REVOKED", null]);
  });
});
