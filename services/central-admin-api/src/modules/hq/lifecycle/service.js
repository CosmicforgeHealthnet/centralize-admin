"use strict";

// Joining, suspension and exit effects shared by routes, legacy account
// endpoints and the worker. The first transaction ends authority; downstream
// owners are separate, retryable steps that can never give access back.

const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const { createSessionService } = require("../../../shared/auth/session.service");
const { hqError } = require("../../../shared/hq/request-errors");
const appointments = require("../directory/appointments");
const grants = require("../access/grants");
const work = require("../work/service");
const exceptions = require("../platform/exceptions");
const { accountsOf, accountOf } = require("../people");

const live = (now) => ({ OR: [{ endAt: null }, { endAt: { gt: now } }] });

// Ends every session, refresh token and open invitation, in this transaction.
async function endSessions(hq, accountIds, reason, { inviteToo = true } = {}) {
  const service = createSessionService({ client: hq.db, env: hq.deps.env, clock: () => hq.now, events: ({ adminUserId, action, targetType, targetId, metadata }) => hq.db.adminAuthEvent.create({ data: { adminUserId: adminUserId || null, action, targetType: targetType || null, targetId: targetId ? String(targetId) : null, metadata: metadata || undefined } }) });
  let ended = 0;
  for (const id of accountIds) {
    ended += await service.revokeAllForUser(id, reason, { actorId: hq.actor?.adminUserId || null });
    if (inviteToo) await hq.db.accountSetupToken.updateMany({ where: { subjectId: id, usedAt: null, revokedAt: null }, data: { revokedAt: hq.now } });
  }
  return ended;
}

async function protectedOffice(hq, personId) {
  if (await hq.db.hqAppointment.findFirst({ where: { personId, state: { in: ["ACTIVE", "SCHEDULED"] }, officeRef: { founder: true }, OR: [{ endsAt: null }, { endsAt: { gt: hq.now } }] } })) throw hqError("SCOPE_DENIED", "The Founder appointment is changed only through the recorded bootstrap");
}

async function dropAuthority(hq, personId, { entityIds, reason }) {
  const counts = { grants: 0, delegations: 0, shares: 0, emergencies: 0 };
  for (const g of await hq.db.hqGrant.findMany({ where: { personId, entityId: { in: entityIds }, revokedAt: null } })) { await grants.revoke(hq, g, reason); counts.grants += 1; }
  for (const d of await hq.db.hqDelegation.findMany({ where: { OR: [{ delegateId: personId }, { representedId: personId }], entityId: { in: entityIds }, state: "ACTIVE" } })) { await hq.save("DELEGATION", d, { state: "REVOKED", revokedAt: hq.now }); await bumpEpoch(hq.db, { personIds: [d.delegateId] }); counts.delegations += 1; }
  for (const s of await hq.db.hqShare.findMany({ where: { OR: [{ recipientId: personId }, { sharerId: personId }], entityId: { in: entityIds }, revokedAt: null } })) { await hq.save("SHARE", s, { revokedAt: hq.now, revokeReason: reason }); await bumpEpoch(hq.db, { personIds: [s.recipientId] }); counts.shares += 1; }
  for (const e of await hq.db.hqEmergencyTerm.findMany({ where: { requesterId: personId, entityId: { in: entityIds }, state: { in: ["REQUESTED", "ACTIVE"] } } })) { await hq.save("EMERGENCY", e, { state: "ENDED", endReason: reason }); counts.emergencies += 1; }
  for (const s of await hq.db.hqRequestStep.findMany({ where: { claimedBy: personId, entityId: { in: entityIds }, state: "CLAIMED" } })) await hq.save("STEP", s, { state: "READY", claimedBy: null, claimedAt: null });
  return counts;
}

async function suspend(hq, member, { reason, scope }) {
  await hq.save("MEMBERSHIP", member, { state: "SUSPENDED", suspendReason: reason });
  const others = await hq.db.hqEntityMember.findMany({ where: { personId: member.personId, state: "ACTIVE", id: { not: member.id }, ...live(hq.now) } });
  const entityIds = [member.entityId];
  if (scope === "GROUP") {
    for (const m of others) { await hq.save("MEMBERSHIP", m, { state: "SUSPENDED", suspendReason: reason }); entityIds.push(m.entityId); }
    await hq.save("PERSON", await hq.db.hqPerson.findUnique({ where: { id: member.personId } }), { status: "SUSPENDED" });
  }
  const dropped = await dropAuthority(hq, member.personId, { entityIds, reason: "Membership suspended" });
  const sessionsEnded = await endSessions(hq, await accountsOf(hq.db, member.personId), "HQ_MEMBERSHIP_SUSPENDED", { inviteToo: scope === "GROUP" });
  await bumpEpoch(hq.db, { personIds: [member.personId] });
  hq.emit("membership.changed", { aggregateType: "MEMBERSHIP", aggregateId: member.id, aggregateVersion: member.version + 1, payload: { personId: member.personId } });
  return { ...dropped, sessionsEnded };
}

// What must still exist, unchanged, after the exit.
async function retained(hq, personId) {
  const ids = (await hq.db.hqAccountLink.findMany({ where: { personId, linkStatus: { in: ["VERIFIED", "CLOSED"] } }, select: { adminUserId: true } })).map((l) => l.adminUserId);
  const own = { adminUserId: { in: ids } };
  const [payslips, payroll, documents, leave, reports, attendance, tasks, decisions, requests, auditEntries] = await Promise.all([
    hq.db.payslip.count({ where: own }), hq.db.payrollRecord.count({ where: own }), hq.db.adminDocument.count({ where: own }), hq.db.leaveRequest.count({ where: own }), hq.db.adminReport.count({ where: own }), hq.db.attendanceLog.count({ where: own }),
    hq.db.task.count({ where: { assignerId: { in: ids } } }), hq.db.hqDecision.count({ where: { personId } }), hq.db.hqRequest.count({ where: { requesterId: personId } }), hq.db.hqAuditEntry.count({ where: { actorId: personId } }),
  ]);
  return { payslips, payroll, documents, leave, reports, attendance, tasksAssigned: tasks, decisions, requests, auditEntries };
}

async function openItems(hq, personId, entityIds) {
  const [openWork, reviews, devices, schedules, services, requests, steps] = await Promise.all([
    hq.db.hqWorkItem.count({ where: { ownerId: personId, entityId: { in: entityIds }, state: { in: work.OPEN } } }), hq.db.hqWorkItem.count({ where: { reviewerId: personId, entityId: { in: entityIds }, state: { in: work.OPEN } } }),
    hq.db.hqDevice.count({ where: { OR: [{ holderId: personId }, { pendingHolderId: personId }], entityId: { in: entityIds } } }), hq.db.hqSchedule.count({ where: { ownerId: personId, entityId: { in: entityIds }, state: "ACTIVE" } }),
    hq.db.hqServiceIdentity.count({ where: { ownerId: personId, entityId: { in: entityIds }, state: "ACTIVE" } }), hq.db.hqRequest.count({ where: { requesterId: personId, entityId: { in: entityIds }, status: { in: ["IN_REVIEW", "BLOCKED", "APPROVED", "EXECUTING"] } } }),
    hq.db.hqRequestStep.count({ where: { OR: [{ assigneeId: personId }, { claimedBy: personId }], entityId: { in: entityIds }, state: { in: ["READY", "CLAIMED"] } } }),
  ]);
  return { openWork, reviews, devices, schedules, serviceIdentities: services, requests, decisionsWaiting: steps };
}

const membersFor = (hq, { scope, personId, entityId }) => hq.db.hqEntityMember.findMany({ where: { personId, state: { not: "ENDED" }, ...(scope === "ENTITY" ? { entityId } : {}) } });

// The boundary. Idempotent: a repeated call finds the case already ACTIVE.
async function cutoff(hq, found) {
  await hq.db.$queryRawUnsafe('SELECT 1 FROM "hq_persons" WHERE "id" = $1::uuid FOR UPDATE', found.personId);
  const exit = await hq.db.hqOffboardingCase.findUnique({ where: { id: found.id } });
  if (exit.state !== "SCHEDULED") return exit;
  const accounts = await accountsOf(hq.db, exit.personId);
  const members = await membersFor(hq, exit);
  const entityIds = members.map((m) => m.entityId);
  const moved = [];
  const unassigned = [];
  for (const member of members) {
    const entity = { ...hq.actor, entityId: member.entityId };
    const scoped = hq.as(hq.op, hq.approved);
    scoped.actor = entity;
    for (const a of await hq.db.hqAppointment.findMany({ where: { memberId: member.id, state: { in: ["ACTIVE", "SCHEDULED"] } } })) {
      const result = await appointments.end(scoped, a, { effectiveAt: hq.now, successorId: member.entityId === exit.entityId ? exit.successorId : null, reason: "Offboarding", releaseWork: false });
      void result;
    }
    const released = await work.release(scoped, { personId: exit.personId, successorId: member.entityId === exit.entityId ? exit.successorId : null, reason: "Offboarding" });
    moved.push(...released.moved);
    unassigned.push(...released.unassigned);
    await hq.save("MEMBERSHIP", member, { state: "ENDED", endAt: member.startAt < hq.now ? hq.now : new Date(member.startAt.getTime() + 1) });
  }
  const dropped = await dropAuthority(hq, exit.personId, { entityIds, reason: "Offboarding" });
  for (const s of await hq.db.hqSchedule.findMany({ where: { ownerId: exit.personId, entityId: { in: entityIds }, state: "ACTIVE" } })) await hq.save("SCHEDULE", s, { state: "PAUSED", stateReason: "Its owner left. A new owner must accept it" });
  for (const s of await hq.db.hqServiceIdentity.findMany({ where: { ownerId: exit.personId, entityId: { in: entityIds }, state: "ACTIVE" } })) await hq.save("SERVICE_IDENTITY", s, { state: "DISABLED", disabledReason: "Its owner left" });

  const sessionsEnded = await endSessions(hq, accounts, "HQ_OFFBOARDED");
  const elsewhere = await hq.db.hqEntityMember.count({ where: { personId: exit.personId, state: { in: ["ACTIVE", "SUSPENDED", "PENDING"] } } });
  const leaving = exit.scope === "GROUP" || !elsewhere;
  let legacyTasks = 0;
  if (leaving) {
    const successorAccount = exit.successorId ? await accountOf(hq.db, exit.successorId, { required: false }) : null;
    const linked = (await hq.db.hqWorkItem.findMany({ where: { taskId: { in: (await hq.db.task.findMany({ where: { assigneeId: { in: accounts }, status: { not: "COMPLETED" } }, select: { id: true } })).map((x) => x.id) } }, select: { taskId: true } })).map((w) => w.taskId);
    legacyTasks = (await hq.db.task.updateMany({ where: { assigneeId: { in: accounts }, status: { not: "COMPLETED" }, id: { notIn: linked } }, data: { assigneeId: successorAccount } })).count;
    await hq.db.adminUser.updateMany({ where: { id: { in: accounts } }, data: { status: "INACTIVE" } });
    await hq.save("PERSON", await hq.db.hqPerson.findUnique({ where: { id: exit.personId } }), { status: "EXITED" });
  }
  const held = await hq.db.hqDevice.count({ where: { holderId: exit.personId, entityId: { in: entityIds } } });
  const step = (type, target, state, outcome) => hq.create("EXIT_STEP", { entityId: exit.entityId, caseId: exit.id, type, target, state, outcome, completedAt: ["SUCCEEDED", "SKIPPED"].includes(state) ? hq.now : null, attempt: state === "SUCCEEDED" ? 1 : 0 });
  await step("ACCESS", "HQ", "SUCCEEDED", { ...dropped, memberships: members.length, accountsDisabled: leaving ? accounts.length : 0 });
  await step("SESSIONS", "AUTH", "SUCCEEDED", { ended: sessionsEnded });
  await step("WORK", "HQ", unassigned.length || (legacyTasks && !exit.successorId) ? "UNRESOLVED" : "SUCCEEDED", { moved: moved.length, unassigned: unassigned.length, legacyTasks });
  if (leaving) for (const id of accounts) {
    const mail = await step("MAIL", id, "PENDING", undefined);
    hq.emit("exit.step", { aggregateType: "EXIT_STEP", aggregateId: mail.id, entityId: exit.entityId, payload: { caseId: exit.id, stepId: mail.id } });
  }
  await step("DEVICES", "IT", held ? "UNRESOLVED" : "SKIPPED", { held });
  await step("PRODUCTS", "PRODUCT_OWNERS", leaving ? "UNRESOLVED" : "SKIPPED", { note: "HQ has no product directory link. Each owner confirms its own access" });
  await step("FINAL_PAY", "FINANCE", "UNRESOLVED", { note: "Finance confirms outstanding pay outside HQ" });
  const saved = await hq.save("OFFBOARDING", exit, { state: "ACTIVE", cutoffAt: hq.now });
  if (unassigned.length) await exceptions.raise(hq, { kind: "ORPHANED_WORK", severity: "HIGH", title: "Work needs a new owner after an exit", resourceType: "OFFBOARDING", resourceId: exit.id, ownerId: exit.createdBy, entityId: exit.entityId });
  await bumpEpoch(hq.db, { personIds: [exit.personId] });
  hq.emit("membership.ended", { aggregateType: "OFFBOARDING", aggregateId: exit.id, entityId: exit.entityId, payload: { personId: exit.personId } });
  return settle(hq, saved);
}

// Moves the case on once nothing is running. Unresolved steps still need a
// recorded disposition at closure.
async function settle(hq, exit) {
  const busy = await hq.db.hqExitStep.count({ where: { caseId: exit.id, state: { in: ["PENDING", "FAILED"] } } });
  const next = busy ? "ACTIVE" : "AWAITING_CLOSURE";
  return exit.state === next || !["ACTIVE", "AWAITING_CLOSURE"].includes(exit.state) ? exit : hq.save("OFFBOARDING", exit, { state: next });
}

module.exports = { suspend, cutoff, settle, endSessions, retained, openItems, membersFor, protectedOffice, dropAuthority, live };
