"use strict";

// Synthetic company used by the HQ suites. Everything after the recorded
// bootstrap is created through the public API by the person allowed to do it.

const crypto = require("node:crypto");
const { start, silent } = require("../helpers/hq-test-harness");
const { bootstrap } = require("../../scripts/hq/bootstrap");

const iso = (ms) => new Date(ms).toISOString();
const later = (minutes) => iso(Date.now() + minutes * 60_000);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

// HQ_TEST_LOG=1 prints service and worker warnings while developing.
const debug = process.env.HQ_TEST_LOG ? { ...console, debug() {}, info() {} } : silent;

async function createWorld(options = {}) {
  options = { logger: debug, ...options };
  const h = await start(options);
  const { createHqWorker } = require("../../src/modules/hq/worker");
  const worker = createHqWorker({ deps: h.deps, workerId: `test-${crypto.randomUUID()}`, logger: options.logger });
  const w = { ...h, worker, people: {}, departments: {}, units: {}, offices: {} };

  const [founder, alternate, second] = [await h.account("Fola Founder"), await h.account("Ada Alternate"), await h.account("Bola Reviewer")];
  w.bootstrapInput = {
    database: new URL(h.url).pathname.slice(1), environment: "STAGING", changeReference: "CHG-0001 recorded bootstrap",
    company: { code: "CFG", legalName: "CosmicForge Synthetic Group", country: "NG", currency: "NGN", zone: "Africa/Lagos", registrationRef: "RC-TEST-1" },
    founder: { accountId: founder, title: "Founder and Group CEO" }, alternate: { accountId: alternate, title: "Independent Alternate" }, reviewers: [alternate, second], departments: "ALL",
  };
  w.boot = await bootstrap({ prisma: h.prisma, deps: h.deps, input: w.bootstrapInput, apply: true });
  w.entityId = w.boot.entityId;
  w.founder = Object.assign(await h.signIn(founder), { personId: w.boot.founder.personId });
  w.alternate = Object.assign(await h.signIn(alternate), { personId: w.boot.alternate.personId });
  w.scope = (extra = {}) => ({ entityId: w.entityId, environment: "STAGING", purpose: "Synthetic test", ...extra });

  const types = (await w.founder.get("/request-types?limit=100")).items;
  w.type = (key) => types.find((t) => t.key === key).id;

  // Every open stage is decided by the named reviewers, in order.
  w.decide = async (requestId, reviewers, { choice = "APPROVE", reason = "Reviewed and acceptable" } = {}) => {
    for (const reviewer of [reviewers].flat()) {
      const pending = (await reviewer.get("/decisions/pending?limit=100")).items.find((s) => s.requestId === requestId);
      if (!pending) throw new Error(`No decision is waiting for that reviewer on ${requestId}: ${JSON.stringify((await w.prisma.hqRequestStep.findMany({ where: { requestId } })).map((s) => [s.stage, s.state, s.requiredAction]))}`);
      await reviewer.post(`/steps/${pending.id}/decide`, { versionId: pending.requestVersionId, digest: pending.digest, choice, reason }, pending.version);
    }
    return w.prisma.hqRequest.findUnique({ where: { id: requestId } });
  };
  w.execute = async (who, requestId, key = "HQ_CONTROLLED") => {
    const request = await who.get(`/requests/${requestId}`);
    return who.post(`/requests/${requestId}/execute`, { approvedVersionId: request.currentVersionId, destinationKeys: [key] }, request.version);
  };
  // Proposes a controlled command, has it reviewed, then applies it.
  w.controlled = async (proposer, method, path, body, { reviewer = proposer === w.alternate ? w.founder : w.alternate, ifMatch } = {}) => {
    const opened = await proposer[method.toLowerCase()](path, body, ifMatch);
    if (!opened.requestId) throw new Error(`${path} was not routed to review: ${JSON.stringify(opened)}`);
    await w.decide(opened.requestId, reviewer);
    const done = await w.execute(proposer, opened.requestId);
    const execution = done.executions?.[0];
    if (execution?.state !== "SUCCEEDED") throw new Error(`${path} was not applied: ${JSON.stringify(done)}`);
    return execution.resultId;
  };
  // A general approval consumed by a later command of the same content.
  w.approval = async (proposer, action, { input, targetRef, reviewer = proposer === w.alternate ? w.founder : w.alternate, departmentId, key = "CONTROLLED_CHANGE", fields = {} } = {}) => {
    const draft = await proposer.post("/requests", { typeVersionId: w.type(key), targetScope: w.scope(departmentId ? { departmentId } : {}), purpose: `Approval for ${action}`, fields: { action, ...(input ? { input } : {}), ...(targetRef ? { targetRef } : {}), ...fields } });
    await proposer.post(`/requests/${draft.id}/submit`, { draftVersion: draft.draft?.revision ?? draft.draftVersion ?? 1 }, draft.version);
    const request = await w.decide(draft.id, reviewer);
    if (request.status !== "APPROVED") throw new Error(`Approval is ${request.status}`);
    return request.currentVersionId;
  };
  w.upload = async (who, targetRef, { content = PDF, fileName = "evidence.pdf", mime = "application/pdf", purpose = "Supporting evidence", scan = true } = {}) => {
    const made = await who.post("/evidence", { targetRef, fileName, mime, bytes: content.length, purpose });
    const put = await who.raw("PUT", made.upload?.url || made.uploadUrl, { body: content, root: true, headers: { "content-type": mime } });
    if (put.status !== 204) throw new Error(`Upload failed ${put.status} ${JSON.stringify(put.body)}`);
    await who.post(`/evidence/${made.id}/complete`, { uploadRef: made.upload?.uploadRef || made.uploadRef });
    if (scan) await worker.drain();
    return made.id;
  };
  w.entityRef = () => ({ type: "ENTITY", id: w.entityId });

  w.activateDepartment = async (code) => {
    const row = await w.prisma.hqDepartment.findFirst({ where: { entityId: w.entityId, code } });
    const ref = { type: "DEPARTMENT", id: row.id, version: row.version };
    const effectiveAt = iso(Date.now() + 400);
    const change = await w.founder.post("/changes", { kind: "DEPARTMENT_STATE", targetRef: ref, effectiveAt, reason: "Open this department", successorMap: [] });
    const assessed = await w.founder.post(`/changes/${change.id}/impact`, { evidenceIds: [], externalAssessments: ["PEOPLE", "WORK", "RECORDS", "ACCESS", "FINANCE", "PRODUCTS"].map((area) => ({ area, status: "CLEAR" })) }, change.version);
    const sent = await w.founder.post(`/changes/${change.id}/submit`, { impactVersion: assessed.impactVersion, requestedDate: effectiveAt }, assessed.version);
    await w.decide(sent.requestId, w.alternate);
    await new Promise((resolve) => { setTimeout(resolve, Math.max(0, Date.parse(effectiveAt) + 20 - Date.now())); });
    const fresh = await w.founder.get(`/departments/${row.id}`);
    await w.founder.post(`/departments/${row.id}/state`, { state: "ACTIVE", effectiveAt: iso(Date.now()), changeId: change.id }, fresh.version);
    w.departments[code] = row.id;
    return row.id;
  };
  w.office = async (code, kind, title, { unitId, seats = 1, by = w.founder } = {}) => {
    const body = { kind, title, departmentId: w.departments[code], ...(unitId ? { unitId } : {}), seats };
    const id = ["EXECUTIVE", "HOD", "DEPUTY", "MANAGER"].includes(kind) ? await w.controlled(by, "POST", "/offices", body) : (await by.post("/offices", body)).id;
    w.offices[title] = id;
    return id;
  };
  // Account -> membership -> appointment -> verified activation -> sign-in.
  w.onboard = async (name, officeId, { kind = "STAFF", endsAt, sponsorId, by = w.founder, account = {} } = {}) => {
    const accountId = await h.account(name, account);
    const input = { accountId, entityId: w.entityId, employmentRef: `EMP-${accountId.slice(0, 8)}`, kind, term: { startsAt: later(-1), ...(endsAt ? { endsAt } : {}) }, ...(sponsorId ? { sponsorId } : {}) };
    const approvalRef = await w.approval(w.founder, "member.join", { input });
    const member = await w.founder.post("/memberships", { ...input, approvalRef });
    const { kind: officeKind } = await w.prisma.hqOffice.findUnique({ where: { id: officeId } });
    const body = { memberId: member.id, officeId, home: true, term: { startsAt: later(0), ...(endsAt ? { endsAt } : {}) }, reason: "Synthetic appointment" };
    const appointmentId = ["EXECUTIVE", "HOD", "DEPUTY", "MANAGER"].includes(officeKind) ? await w.controlled(w.founder, "POST", "/appointments", body) : (await by.post("/appointments", body)).id;
    const evidenceId = await w.upload(w.founder, { type: "MEMBERSHIP", id: member.id });
    const current = await w.founder.get(`/memberships/${member.id}`);
    await w.founder.post(`/memberships/${member.id}/activate`, { appointmentId, evidenceIds: [evidenceId] }, current.version);
    const row = await w.prisma.hqEntityMember.findUnique({ where: { id: member.id } });
    const client = Object.assign(await h.signIn(accountId), { personId: row.personId, memberId: member.id, appointmentId, name });
    w.people[name] = client;
    return client;
  };
  w.role = async (key) => (await w.prisma.hqRoleVersion.findFirst({ where: { entityId: w.entityId, roleKey: key, state: "PUBLISHED" }, orderBy: { revision: "desc" } })).id;
  w.grant = async (person, roleKey, { departmentId, unitId, by = w.founder, endsAt, scope = {}, bind = true } = {}) => {
    const body = { subjectId: person.personId, roleVersionId: await w.role(roleKey), scope: w.scope({ ...(departmentId ? { departmentId } : {}), ...(unitId ? { unitId } : {}), ...scope }), term: { startsAt: later(0), ...(endsAt ? { endsAt } : {}) }, purpose: "Synthetic duty", ...(bind ? { appointmentId: person.appointmentId } : {}) };
    const made = await by.post("/grants", body);
    if (!made.requestId) return made.id;
    await w.decide(made.requestId, by === w.alternate ? w.founder : w.alternate);
    return (await w.execute(by, made.requestId)).executions[0].resultId;
  };
  return w;
}

module.exports = { createWorld, iso, later, PDF };
