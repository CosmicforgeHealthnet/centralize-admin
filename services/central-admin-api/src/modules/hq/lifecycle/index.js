"use strict";

// W09: memberships, offboarding and staff sessions.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const { createSessionService } = require("../../../shared/auth/session.service");
const approvals = require("../requests/approvals");
const service = require("./service");
const work = require("../work/service");
const { names, requireStaff } = require("../people");

const ENTITY_PERSON = (personField) => (hq) => ({ [personField]: { entityMemberPersonIdList: { some: { entityId: hq.entityId } } } });
resources.define("PERSON", { model: "HqPerson", tenant: false, readAction: "member.read", label: "displayName", dims: { self: ["id"] }, scopeWhere: (hq) => ({ entityMemberPersonIdList: { some: { entityId: hq.entityId } } }), fields: ["displayName", "kind", "verifiedAt"] });
resources.define("ACCOUNT_LINK", { model: "HqAccountLink", status: "linkStatus", readAction: "member.read", tenant: false, scopeWhere: ENTITY_PERSON("personRef"), fields: ["personId", "adminUserId", "validFrom", "validTo", "verifiedBy"] });
resources.define("ACCOUNT", { model: "AdminUser", tenant: false, readAction: "session.review", label: "name", scopeWhere: (hq) => ({ hqAccountLinkAdminUserIdList: { some: { personRef: { entityMemberPersonIdList: { some: { entityId: hq.entityId } } } } } }), fields: ["name"] });
resources.define("MEMBERSHIP", { model: "HqEntityMember", status: "state", readAction: "member.read", dims: { self: ["personId"] }, history: true, include: { personRef: { select: { displayName: true, status: true } } }, fields: ["personId", "kind", "employmentRef", "sponsorId", "startAt", "endAt", "suspendReason", "setup", "approvalRef", "updatedAt"], actions: { "member.activate": ["PENDING", "INVITED"], "member.suspend": ["ACTIVE"], "member.restore": ["SUSPENDED"] },
  extend: async (row, hq) => {
    const ready = await readiness(hq, row);
    const assignments = await hq.db.hqAppointment.findMany({ where: { memberId: row.id, state: { in: ["ACTIVE", "SCHEDULED"] } }, include: { officeRef: { select: { title: true, departmentId: true } } } });
    return { displayName: row.personRef?.displayName, readiness: ready, outstanding: Object.entries(ready).filter(([, ok]) => !ok).map(([k]) => k), assignments: assignments.map((a) => ({ id: a.id, title: a.officeRef.title, departmentId: a.officeRef.departmentId, home: a.home, status: a.state })) };
  } });
resources.define("OFFBOARDING", { model: "HqOffboardingCase", status: "state", readAction: "exit.read", fields: ["personId", "memberId", "scope", "effectiveAt", "successorId", "reason", "cutoffAt", "openItems", "retained", "dispositions", "completionRef", "updatedAt"], actions: { "exit.transfer": ["SCHEDULED", "ACTIVE", "AWAITING_CLOSURE"], "exit.manage": ["ACTIVE"], "exit.close": ["AWAITING_CLOSURE"] },
  extend: async (row, hq) => {
    const [steps, people] = [await hq.db.hqExitStep.findMany({ where: { caseId: row.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }), await names(hq.db, [row.personId, row.successorId])];
    return { personName: people.get(row.personId), successorName: people.get(row.successorId) || null, steps: steps.map((s) => ({ id: s.id, type: s.type, status: s.state, attempt: s.attempt, outcome: s.outcome, lastError: s.lastError, completedAt: s.completedAt })), cancellable: false };
  } });
resources.define("EXIT_STEP", { model: "HqExitStep", status: "state", readAction: "exit.read", fields: ["caseId", "type", "attempt", "outcome", "lastError", "completedAt"] });

async function readiness(hq, member) {
  const link = await hq.db.hqAccountLink.findFirst({ where: { personId: member.personId, validTo: null, linkStatus: { in: ["PROPOSED", "VERIFIED"] } }, include: { adminUserRef: { select: { status: true, mfaEnrollment: { select: { enrolledAt: true } } } } } });
  const appointment = await hq.db.hqAppointment.count({ where: { memberId: member.id, state: { in: ["ACTIVE", "SCHEDULED"] } } });
  return { accountReady: link?.adminUserRef.status === "ACTIVE", identityVerified: link?.linkStatus === "VERIFIED", twoFactorReady: Boolean(link?.adminUserRef.mfaEnrollment?.enrolledAt), assignmentReady: appointment > 0 };
}
const notSelf = (hq, personId, message = "You cannot do this for yourself") => { if (personId === hq.me) throw hqError("CONFLICT_OF_DUTY", message); };
const groupWide = (hq) => { if (!hq.policy.predicates(hq.op.action).some((p) => p.relation === "GROUP")) throw hqError("SCOPE_DENIED", "A group-wide action needs group-wide authority"); };

op("POST", "/memberships", "member.join", { mfa: true, summary: "Admit an account holder", body: { accountId: t.id, entityId: t.id, employmentRef: t.label(80), kind: z.enum(["STAFF", "TRAINEE", "CONTRACTOR", "PARTNER"]), sponsorId: t.id.optional(), term: t.term, approvalRef: t.id },
  async run(hq, { body }) {
    if (body.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "Select that company first", { field: "entityId" });
    if (body.kind !== "STAFF" && !body.sponsorId) throw hqError("INVALID_SCOPE", "Name an internal sponsor", { field: "sponsorId" });
    if (["CONTRACTOR", "TRAINEE"].includes(body.kind) && !body.term.endsAt) throw hqError("INVALID_SCOPE", "This membership needs an end date", { field: "term.endsAt" });
    if (body.sponsorId && (await hq.member(body.sponsorId, { field: "sponsorId" })).kind !== "STAFF") throw hqError("INVALID_SCOPE", "The sponsor must be a staff member", { field: "sponsorId" });
    const account = await hq.db.adminUser.findUnique({ where: { id: body.accountId }, select: { id: true, name: true, status: true } });
    if (!account || !["ACTIVE", "PENDING"].includes(account.status)) throw hqError("INVALID_SCOPE", "That account is not available", { field: "accountId" });
    await hq.lockEntity("account", account.id);
    let link = await hq.db.hqAccountLink.findFirst({ where: { adminUserId: account.id, validTo: null, linkStatus: { not: "CLOSED" } }, include: { personRef: true } });
    if (link && (link.linkStatus === "DISPUTED" || !["ACTIVE", "CANDIDATE"].includes(link.personRef.status))) throw hqError("INVALID_TRANSITION", "This identity needs a review before it can join");
    if (link) notSelf(hq, link.personId);
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    if (!link) {
      const person = await hq.create("PERSON", { displayName: account.name, kind: body.kind, status: "CANDIDATE", primaryAccountId: account.id });
      link = await hq.create("ACCOUNT_LINK", { personId: person.id, adminUserId: account.id, validFrom: hq.now });
    }
    if (body.sponsorId === link.personId) throw hqError("CONFLICT_OF_DUTY", "A person cannot sponsor themselves", { field: "sponsorId" });
    if (await hq.db.hqEntityMember.findFirst({ where: { entityId: hq.entityId, personId: link.personId, state: { not: "ENDED" } } })) throw hqError("CONFLICTING_TERM", "This person already has a membership here");
    const row = await hq.create("MEMBERSHIP", { personId: link.personId, kind: body.kind, employmentRef: body.employmentRef, sponsorId: body.sponsorId || null, startAt: body.term.startsAt, endAt: body.term.endsAt || null, state: account.status === "PENDING" ? "INVITED" : "PENDING", approvalRef: body.approvalRef });
    hq.emit("membership.changed", { aggregateType: "MEMBERSHIP", aggregateId: row.id, payload: { personId: link.personId } });
    return { type: "MEMBERSHIP", id: row.id, created: true };
  } });
op("GET", "/memberships/{id}", "member.read", { summary: "Term and setup readiness", resource: "MEMBERSHIP", run: (hq, _i, row) => hq.present("MEMBERSHIP", row) });
op("POST", "/memberships/{id}/activate", "member.activate", { mfa: true, summary: "Activate after verified setup", resource: "MEMBERSHIP", body: { appointmentId: t.id, evidenceIds: t.ids.min(1) },
  async run(hq, { body }, row) {
    notSelf(hq, row.personId);
    if (!["PENDING", "INVITED"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (row.startAt > hq.now || (row.endAt && row.endAt <= hq.now)) throw hqError("INVALID_TRANSITION", "The membership term is not in force");
    const appointment = await hq.db.hqAppointment.findFirst({ where: { id: body.appointmentId, memberId: row.id, entityId: hq.entityId, state: { in: ["ACTIVE", "SCHEDULED"] } } });
    if (!appointment) throw hqError("INVALID_SCOPE", "That assignment does not belong to this member", { field: "appointmentId" });
    await approvals.requireClean(hq, body.evidenceIds);
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "MEMBERSHIP", id: row.id, version: row.version, purpose: "IDENTITY", visibility: "RESTRICTED" });
    const ready = await readiness(hq, row);
    if (!ready.accountReady || !ready.twoFactorReady) throw hqError("INCOMPLETE_EVIDENCE", "The account must finish setup and two-factor enrollment first");
    const link = await hq.db.hqAccountLink.findFirst({ where: { personId: row.personId, validTo: null, linkStatus: { in: ["PROPOSED", "VERIFIED"] } } });
    if (link.linkStatus === "PROPOSED") await hq.save("ACCOUNT_LINK", link, { linkStatus: "VERIFIED", verifiedBy: hq.me, evidenceId: body.evidenceIds[0] });
    const person = await hq.db.hqPerson.findUnique({ where: { id: row.personId } });
    if (person.status === "CANDIDATE") await hq.save("PERSON", person, { status: "ACTIVE", verifiedBy: hq.me, verifiedAt: hq.now });
    await hq.save("MEMBERSHIP", row, { state: "ACTIVE", setup: { ...ready, identityVerified: true, appointmentId: appointment.id, verifiedAt: hq.now.toISOString() } });
    await bumpEpoch(hq.db, { personIds: [row.personId] });
    hq.emit("membership.changed", { aggregateType: "MEMBERSHIP", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { personId: row.personId } });
    return { type: "MEMBERSHIP", id: row.id };
  } });
op("POST", "/memberships/{id}/suspend", "member.suspend", { mfa: true, summary: "Suspend access now", resource: "MEMBERSHIP", body: { reason: t.reason, scope: z.enum(["ENTITY", "GROUP"]), incidentRef: t.id.optional() },
  async run(hq, { body }, row) {
    notSelf(hq, row.personId);
    if (row.state !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    if (body.scope === "GROUP") groupWide(hq);
    await service.protectedOffice(hq, row.personId);
    if (body.incidentRef && !(await hq.db.hqSecurityCase.count({ where: { id: body.incidentRef, entityId: hq.entityId } }))) throw hqError("INVALID_SCOPE", "That incident was not found", { field: "incidentRef" });
    const effects = await service.suspend(hq, row, body);
    return { type: "MEMBERSHIP", id: row.id, extra: { effects } };
  } });
op("POST", "/memberships/{id}/restore", "member.restore", { mfa: true, summary: "Restore after review", resource: "MEMBERSHIP", body: { reviewRef: t.id, reason: t.reason },
  async run(hq, { body }, row) {
    notSelf(hq, row.personId);
    if (row.state !== "SUSPENDED") throw hqError("INVALID_TRANSITION");
    if (row.endAt && row.endAt <= hq.now) throw hqError("INVALID_TRANSITION", "The membership term has ended. Start a new membership");
    await approvals.consumeApproval(hq, body.reviewRef, { row });
    const person = await hq.db.hqPerson.findUnique({ where: { id: row.personId } });
    if (person.status === "SUSPENDED") { groupWide(hq); await hq.save("PERSON", person, { status: "ACTIVE" }); } else if (person.status !== "ACTIVE") throw hqError("INVALID_TRANSITION", "This person's identity is not active");
    await hq.save("MEMBERSHIP", row, { state: "ACTIVE", suspendReason: null });
    await bumpEpoch(hq.db, { personIds: [row.personId] });
    hq.emit("membership.changed", { aggregateType: "MEMBERSHIP", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { personId: row.personId } });
    // Earlier grants stay revoked; each one needs its own new decision.
    return { type: "MEMBERSHIP", id: row.id, extra: { grantsRestored: 0, grantsToRequest: await hq.db.hqGrant.count({ where: { personId: row.personId, entityId: hq.entityId, revokeReason: "Membership suspended" } }) } };
  } });

// --- Offboarding ------------------------------------------------------------------------
op("POST", "/offboarding", "exit.start", { mfa: true, summary: "Schedule or start an exit", body: { personId: t.id, scope: z.enum(["ENTITY", "GROUP"]), effectiveAt: t.time, successorId: t.id.optional(), reason: t.reason, approvalRef: t.id },
  async run(hq, { body }) {
    notSelf(hq, body.personId, "You cannot offboard yourself");
    if (body.scope === "GROUP") groupWide(hq);
    await service.protectedOffice(hq, body.personId);
    await hq.db.$queryRawUnsafe('SELECT 1 FROM "hq_persons" WHERE "id" = $1::uuid FOR UPDATE', body.personId);
    const scope = { scope: body.scope, personId: body.personId, entityId: hq.entityId };
    const members = await service.membersFor(hq, scope);
    const here = members.find((m) => m.entityId === hq.entityId);
    if (!here) throw hqError("INVALID_SCOPE", "This person has no membership here", { field: "personId" });
    if (await hq.db.hqOffboardingCase.findFirst({ where: { personId: body.personId, state: { notIn: ["COMPLETED", "CANCELLED"] }, OR: [{ entityId: hq.entityId }, { scope: "GROUP" }] } })) throw hqError("CONFLICTING_TERM", "An exit is already open for this person");
    if (body.successorId) { if (body.successorId === body.personId) throw hqError("INVALID_SCOPE", "Choose a different successor", { field: "successorId" }); await hq.member(body.successorId, { field: "successorId" }); }
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    const entityIds = members.map((m) => m.entityId);
    const row = await hq.create("OFFBOARDING", { personId: body.personId, memberId: here.id, scope: body.scope, effectiveAt: body.effectiveAt, successorId: body.successorId || null, reason: body.reason, approvalRef: body.approvalRef, openItems: await service.openItems(hq, body.personId, entityIds), retained: await service.retained(hq, body.personId) });
    if (body.effectiveAt <= hq.now) {
      await service.cutoff(hq, row);
      return { type: "OFFBOARDING", id: row.id, created: true };
    }
    // Checks evaluate these dates directly, so access ends on time even if
    // the worker that records the remaining effects is late.
    for (const m of members) {
      if (!m.endAt || m.endAt > body.effectiveAt) await hq.save("MEMBERSHIP", m, { endAt: body.effectiveAt > m.startAt ? body.effectiveAt : new Date(m.startAt.getTime() + 1) });
      for (const a of await hq.db.hqAppointment.findMany({ where: { memberId: m.id, state: { in: ["ACTIVE", "SCHEDULED"] }, startsAt: { lt: body.effectiveAt }, OR: [{ endsAt: null }, { endsAt: { gt: body.effectiveAt } }] } })) await hq.save("APPOINTMENT", a, { endsAt: body.effectiveAt, endReason: "Offboarding scheduled" });
    }
    await bumpEpoch(hq.db, { personIds: [body.personId] });
    hq.emit("exit.step", { aggregateType: "OFFBOARDING", aggregateId: row.id, payload: { caseId: row.id, cutoff: true }, nextAt: body.effectiveAt });
    return { type: "OFFBOARDING", id: row.id, created: true };
  } });
op("GET", "/offboarding/{id}", "exit.read", { summary: "Exit steps and retained records", resource: "OFFBOARDING", run: (hq, _i, row) => hq.present("OFFBOARDING", row) });
op("POST", "/offboarding/{id}/handover", "exit.transfer", { mfa: true, summary: "Reassign remaining work", resource: "OFFBOARDING", body: { assignments: z.array(z.strictObject({ workId: t.id, assigneeId: t.id })).min(1).max(200).refine((v) => new Set(v.map((a) => a.workId)).size === v.length, "List each item once"), queueOwnerId: t.id.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    notSelf(hq, row.personId);
    if (["COMPLETED", "CANCELLED"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (body.queueOwnerId) await hq.member(body.queueOwnerId, { field: "queueOwnerId" });
    const results = [];
    for (const a of body.assignments) {
      const item = await hq.db.hqWorkItem.findFirst({ where: { id: a.workId, entityId: hq.entityId, state: { in: work.OPEN }, OR: [{ ownerId: row.personId }, { ownerId: null, workLogWorkIdList: { some: { kind: "TRANSFER", fromPersonId: row.personId } } }] } });
      if (!item || a.assigneeId === row.personId) { results.push({ workId: a.workId, outcome: "NOT_PART_OF_THIS_EXIT" }); continue; }
      try {
        await requireStaff(hq, { personId: a.assigneeId, departmentId: item.departmentId, unitId: item.unitId });
        await work.assign(hq, item, { assigneeId: a.assigneeId, reason: body.reason, kind: "TRANSFER" });
        results.push({ workId: a.workId, outcome: "REASSIGNED" });
      } catch (error) {
        if (!["INVALID_SCOPE", "CONFLICT_OF_DUTY"].includes(error?.errors?.[0]?.code)) throw error;
        results.push({ workId: a.workId, outcome: "NOT_ELIGIBLE" });
      }
    }
    const left = await hq.db.hqWorkItem.count({ where: { entityId: hq.entityId, state: { in: work.OPEN }, OR: [{ ownerId: row.personId }, { ownerId: null, workLogWorkIdList: { some: { kind: "TRANSFER", fromPersonId: row.personId } } }] } });
    const step = await hq.db.hqExitStep.findFirst({ where: { caseId: row.id, type: "WORK" } });
    if (step && !left && step.state === "UNRESOLVED") await hq.save("EXIT_STEP", step, { state: "SUCCEEDED", completedAt: hq.now, outcome: { ...step.outcome, unassigned: 0 } });
    if (body.queueOwnerId && left) await require("../platform/exceptions").raise(hq, { kind: "ORPHANED_WORK", severity: "HIGH", title: "Work needs a new owner after an exit", resourceType: "OFFBOARDING", resourceId: row.id, ownerId: body.queueOwnerId });
    if (body.queueOwnerId) { const open = await hq.db.hqExceptionCase.findFirst({ where: { entityId: hq.entityId, resourceType: "OFFBOARDING", resourceId: row.id, state: { not: "RESOLVED" } } }); if (open) await hq.save("EXCEPTION", open, { ownerId: body.queueOwnerId }); }
    await hq.save("OFFBOARDING", row, { openItems: { ...(row.openItems || {}), openWork: left } });
    return { type: "OFFBOARDING", id: row.id, extra: { results, unresolved: left } };
  } });
op("POST", "/offboarding/{id}/retry", "exit.manage", { mfa: true, summary: "Retry a failed step", resource: "OFFBOARDING", body: { stepId: t.id, reason: t.reason },
  async run(hq, { body }, row) {
    const step = await hq.db.hqExitStep.findFirst({ where: { id: body.stepId, caseId: row.id } });
    if (!step) throw notFound();
    if (step.type !== "MAIL" || step.state !== "FAILED") throw hqError("INVALID_TRANSITION", "Only a failed downstream step can be retried");
    await hq.save("EXIT_STEP", step, { state: "PENDING", lastError: null });
    await hq.save("OFFBOARDING", row, { lastError: null });
    hq.emit("exit.step", { aggregateType: "EXIT_STEP", aggregateId: step.id, aggregateVersion: step.version + 1, payload: { caseId: row.id, stepId: step.id } });
    return { type: "OFFBOARDING", id: row.id, http: 202, extra: { stepId: step.id } };
  } });
op("POST", "/offboarding/{id}/complete", "exit.close", { mfa: true, summary: "Close after every control", resource: "OFFBOARDING", body: { evidenceIds: t.ids.min(1), unresolvedDispositions: z.array(z.strictObject({ stepId: t.id, disposition: z.enum(["CONFIRMED_BY_OWNER", "TRANSFERRED", "RESTRICTED"]), ownerId: t.id, note: t.text(500, 5) })).max(50) },
  async run(hq, { body }, row) {
    notSelf(hq, row.personId);
    if (row.createdBy === hq.me) throw hqError("CONFLICT_OF_DUTY", "Someone other than the person who started the exit must close it");
    if (row.state !== "AWAITING_CLOSURE") throw hqError("INVALID_TRANSITION", "Some steps are still running or failed");
    const steps = await hq.db.hqExitStep.findMany({ where: { caseId: row.id } });
    const open = steps.filter((s) => !["SUCCEEDED", "SKIPPED"].includes(s.state));
    const given = new Map(body.unresolvedDispositions.map((d) => [d.stepId, d]));
    if (given.size !== body.unresolvedDispositions.length || [...given.keys()].some((id) => !open.some((s) => s.id === id))) throw hqError("INVALID_INPUT", "Give one disposition per unresolved step", { field: "unresolvedDispositions" });
    if (open.some((s) => !given.has(s.id))) throw hqError("INCOMPLETE_EVIDENCE", "Every unresolved step needs a recorded disposition");
    for (const d of given.values()) await hq.member(d.ownerId, { field: "unresolvedDispositions.ownerId" });
    const entityIds = row.scope === "GROUP" ? (await hq.db.hqEntityMember.findMany({ where: { personId: row.personId }, select: { entityId: true } })).map((m) => m.entityId) : [row.entityId];
    const accounts = (await hq.db.hqAccountLink.findMany({ where: { personId: row.personId }, select: { adminUserId: true, adminUserRef: { select: { status: true } } } }));
    const [grantsLeft, workLeft, membersLeft, sessions] = await Promise.all([hq.db.hqGrant.count({ where: { personId: row.personId, entityId: { in: entityIds }, revokedAt: null } }), hq.db.hqWorkItem.count({ where: { ownerId: row.personId, entityId: { in: entityIds }, state: { in: work.OPEN } } }), hq.db.hqEntityMember.count({ where: { personId: row.personId, entityId: { in: entityIds }, state: { not: "ENDED" } } }), row.scope === "GROUP" ? hq.db.adminSession.count({ where: { adminUserId: { in: accounts.map((a) => a.adminUserId) }, revokedAt: null, absoluteExpiresAt: { gt: hq.now } } }) : 0]);
    if (grantsLeft || workLeft || membersLeft || sessions || (row.scope === "GROUP" && accounts.some((a) => a.adminUserRef.status === "ACTIVE"))) throw hqError("INCOMPLETE_EVIDENCE", "Access or work still remains with this person");
    const now = await service.retained(hq, row.personId);
    if (Object.entries(row.retained || {}).some(([k, n]) => (now[k] ?? 0) < n)) throw hqError("INCOMPLETE_EVIDENCE", "Some retained records are missing. Investigate before closing");
    await approvals.requireClean(hq, body.evidenceIds);
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "OFFBOARDING", id: row.id, version: row.version, purpose: "CLOSURE", visibility: "RESTRICTED" });
    await hq.save("OFFBOARDING", row, { state: "COMPLETED", evidenceIds: body.evidenceIds, dispositions: body.unresolvedDispositions, completionRef: hq.me });
    return { type: "OFFBOARDING", id: row.id };
  } });

// --- Sessions --------------------------------------------------------------------------------
const device = (agent) => { const ua = String(agent || ""); const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown system"; const app = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Unknown app"; return `${app} on ${os}`; };
const maskIp = (ip) => (!ip ? null : ip.includes(":") ? `${ip.split(":").slice(0, 2).join(":")}:…` : `${ip.split(".").slice(0, 2).join(".")}.x.x`);
op("GET", "/accounts/{id}/sessions", "session.review", { mfa: true, summary: "Masked active sessions", resource: "ACCOUNT",
  async run(hq, _i, row) {
    const list = await createSessionService({ client: hq.db, env: hq.deps.env }).listActive(row.id);
    return { accountId: row.id, name: row.name, sessions: list.map((s) => ({ id: s.id, device: device(s.userAgent), network: maskIp(s.ipAddress), signInMethod: s.authMethod, startedAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), expiresAt: s.absoluteExpiresAt.toISOString(), twoFactorAt: s.mfaVerifiedAt?.toISOString() || null })) };
  } });
op("POST", "/accounts/{id}/revoke", "session.revoke", { mfa: true, match: false, summary: "End sessions", resource: "ACCOUNT", body: z.strictObject({ sessionId: t.id.optional(), all: z.literal(true).optional(), reason: t.reason }).refine((v) => Boolean(v.sessionId) !== Boolean(v.all), "Send sessionId or all"),
  async run(hq, { body }, row) {
    const link = await hq.db.hqAccountLink.findFirst({ where: { adminUserId: row.id, validTo: null } });
    let ended;
    if (body.all) ended = await service.endSessions(hq, [row.id], "HQ_ADMIN_REVOKED", { inviteToo: false });
    else {
      const session = await hq.db.adminSession.findFirst({ where: { id: body.sessionId, adminUserId: row.id } });
      if (!session) throw notFound();
      ended = Number(await createSessionService({ client: hq.db, env: hq.deps.env, clock: () => hq.now }).revokeSession(session.id, "HQ_ADMIN_REVOKED"));
    }
    hq.note(`ACCOUNT:${row.id}`, { sessionsEnded: ended, reason: body.reason });
    hq.emit("session.revoked", { aggregateType: "ACCOUNT", aggregateId: row.id, payload: { recipients: link ? [link.personId] : [], mandatory: true, title: "Your sessions were ended by an administrator" } });
    return { type: "ACCOUNT", id: row.id, extra: { sessionsEnded: ended } };
  } });

module.exports = { readiness };
