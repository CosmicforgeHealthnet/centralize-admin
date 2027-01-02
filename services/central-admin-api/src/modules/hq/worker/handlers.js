"use strict";

// One handler per queue. Handlers reload current state and authority: an
// event is a prompt to look again, never proof that something is allowed.

const crypto = require("node:crypto");
const resources = require("../../../shared/hq/resources");
const { runSystem } = require("../../../shared/hq/mutation");
const { HqContext } = require("../../../shared/hq/context");
const { resolveActor, activeTerm } = require("../../../shared/auth/hq-actor");
const { policyFor } = require("../../../shared/auth/hq-policy");
const notifications = require("../../notifications/notifications.service");
const registry = require("../registry");
const approvals = require("../requests/approvals");
const execution = require("../requests/execution");
const appointments = require("../directory/appointments");
const { setDepartmentState } = require("../directory");
const lifecycle = require("../lifecycle/service");
const exceptions = require("../platform/exceptions");
const exporter = require("../platform/exports");
const { accountOf } = require("../people");
const { finish, once } = require("./queue");
const { isQuiet } = require("../calendar");
const { inForce } = require("../platform/settings-rule");

const EXPORT_TTL_MS = 24 * 3_600_000;
const transient = (code) => Object.assign(new Error(code), { code, transient: true });
const stopped = (code) => Object.assign(new Error(code), { code, permanent: true });

// Effect, deduplication and completion in one transaction.
const settle = (deps, event, work) => runSystem({ prisma: deps.prisma, deps, action: event.type, entityId: event.entityId, correlationId: event.correlationId, async work(hq) {
  if (!(await finish(hq.db, event, hq.now))) throw stopped("LEASE_LOST");
  if (!(await once(hq.db, { eventId: event.eventId, consumer: event.queue }))) return null;
  return work(hq);
} });

async function operation(hq, event, data) {
  if (!event.payload?.operationId) return;
  const row = await hq.db.hqOperation.findUnique({ where: { id: event.payload.operationId } });
  if (row && !["SUCCEEDED", "FAILED", "CANCELLED"].includes(row.status)) await hq.db.hqOperation.update({ where: { id: row.id }, data: { ...data, ...(["SUCCEEDED", "FAILED"].includes(data.status) ? { finishedAt: hq.now, progress: data.status === "SUCCEEDED" ? 100 : row.progress } : {}), version: { increment: 1 } } });
}

// --- Notices ----------------------------------------------------------------
const CATEGORY = { work: "WORK", request: "REQUEST", step: "DECISION", decision: "REQUEST", execution: "REQUEST", review: "REVIEW", obligation: "OBLIGATION", ticket: "IT", custody: "IT", matter: "LEGAL", filing: "LEGAL", exception: "OPERATIONS", session: "SECURITY", appointment: "ACCESS", announcement: "ANNOUNCEMENT" };
const ICON = { SECURITY: "alert", OPERATIONS: "alert", DECISION: "bell", REVIEW: "bell" };

async function notice(hq, { eventId, personId, category, title, resource = null, mandatory = false }) {
  const key = { sourceEventId: eventId, personId, channel: "IN_APP" };
  if (await hq.db.hqNotice.findUnique({ where: { sourceEventId_personId_channel: key }, select: { id: true } })) return null;
  const adminUserId = await accountOf(hq.db, personId, { required: false });
  if (!adminUserId) return null;
  const legacy = await notifications.createNotificationWithClient(hq.db, { adminUserId, icon: ICON[category] || "check", title, subtitle: "CosmicForge HQ" });
  const row = await hq.db.hqNotice.create({ data: { ...key, entityId: hq.entityId ?? null, category, title, mandatory, resourceType: resource?.type || null, resourceId: resource?.id || null, notificationId: legacy.id } });
  await alsoByEmail(hq, [row]);
  return row;
}

// The optional second channel. It is a separate event, so a mail outage never
// holds an in-app notice back, and it says only that something is waiting.
async function alsoByEmail(hq, rows) {
  if (!hq.deps.config.noticeEmail || !rows.length) return;
  const wanted = new Set((await hq.db.hqPreference.findMany({ where: { personId: { in: rows.map((r) => r.personId) }, channels: { array_contains: ["EMAIL"] } }, select: { personId: true } })).map((p) => p.personId));
  for (const r of rows) if (wanted.has(r.personId)) hq.emit("notice.email", { aggregateType: "NOTICE", aggregateId: r.id, payload: { noticeId: r.id } });
}

// Own quiet hours first, then the company's. Mandatory notices go at any time.
async function quietNow(hq, personId) {
  const own = await hq.db.hqPreference.findUnique({ where: { personId } });
  const company = own?.quietHours || !hq.entityId ? null : await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, departmentId: null, key: "quietHours", ...inForce(hq.now) }, orderBy: { revision: "desc" } });
  return isQuiet(own?.quietHours || company?.typedValue, hq.now, own?.zone || "UTC");
}

async function noticeEmail(deps, event) {
  const plan = await runSystem({ prisma: deps.prisma, deps, action: event.type, entityId: event.entityId, correlationId: event.correlationId, async work(hq) {
    const row = await hq.db.hqNotice.findUnique({ where: { id: event.payload.noticeId } });
    const key = row && { sourceEventId: row.sourceEventId, personId: row.personId, channel: "EMAIL" };
    if (!row || row.readAt || row.state !== "DELIVERED" || await hq.db.hqNotice.findUnique({ where: { sourceEventId_personId_channel: key } })) return null;
    const preference = await hq.db.hqPreference.findUnique({ where: { personId: row.personId } });
    const accountId = preference?.channels.includes("EMAIL") && await accountOf(hq.db, row.personId, { required: false });
    const account = accountId && await hq.db.adminUser.findUnique({ where: { id: accountId }, select: { email: true, status: true } });
    if (account?.status !== "ACTIVE") return null;
    const resource = row.resourceType ? { type: row.resourceType, id: row.resourceId } : null;
    if (!row.mandatory && !(await readable(hq, row.personId, resource))) return null;
    return { to: account.email, quiet: !row.mandatory && await quietNow(hq, row.personId), record: { ...key, entityId: row.entityId, category: row.category, title: row.title, mandatory: row.mandatory, resourceType: row.resourceType, resourceId: row.resourceId } };
  } });
  if (plan && !plan.quiet) await deps.sendNoticeEmail({ to: plan.to, messageId: event.eventId }).catch(() => { throw transient("NOTICE_EMAIL_FAILED"); });
  return settle(deps, event, async (hq) => { if (plan) await hq.db.hqNotice.create({ data: { ...plan.record, state: plan.quiet ? "SUPPRESSED" : "DELIVERED" } }); });
}

// Obsolete reminders never arrive: the step, work or request moved on.
async function current(hq, event, resource) {
  if (event.type === "step.ready") {
    const step = await hq.db.hqRequestStep.findUnique({ where: { id: event.payload.stepId } });
    return step && ["READY", "CLAIMED"].includes(step.state) ? { step } : null;
  }
  if (event.type === "work.assigned" || event.type === "work.overdue") {
    const work = await hq.db.hqWorkItem.findUnique({ where: { id: resource.id } });
    if (!work || ["COMPLETED", "CANCELLED"].includes(work.state)) return null;
    return event.type === "work.assigned" ? { only: [work.ownerId] } : {};
  }
  return {};
}
// Own and assigned items come with the membership; the rest with any of the
// person's assignments.
async function readable(hq, personId, resource) {
  const held = await approvals.personPolicy(hq, personId);
  const self = await asPerson(hq, { personId, op: hq.op }).catch((error) => { if (Number(error?.statusCode) < 500 || error?.permanent) return null; throw error; });
  if (!held && !self) return false;
  if (!resource || !resources.has(resource.type)) return true;
  const spec = resources.get(resource.type);
  for (const policy of [self?.policy, held?.policy].filter(Boolean)) {
    const scope = policy.where(spec.readAction, spec.dims);
    if (scope && await hq.db[spec.delegate].findFirst({ where: { AND: [{ id: resource.id }, self ? self.tenant(spec) : hq.tenant(spec), scope] }, select: { id: true } })) return true;
  }
  return false;
}
async function deliver(hq, event) {
  const { payload } = event;
  const resource = payload.resource || null;
  const state = await current(hq, event, resource);
  if (!state) return;
  let recipients = [...new Set((payload.recipients || []).filter(Boolean))];
  if (state.only) recipients = recipients.filter((id) => state.only.includes(id));
  if (state.step && !recipients.length) {
    const [request, version] = await Promise.all([hq.db.hqRequest.findUnique({ where: { id: state.step.requestId } }), hq.db.hqRequestVersion.findUnique({ where: { id: state.step.requestVersionId } })]);
    recipients = await approvals.candidates(hq, { step: state.step, request, payload: version.normalizedPayload });
  }
  const category = CATEGORY[event.type.split(".")[0]] || "GENERAL";
  for (const personId of recipients) {
    // Account-security notices must reach a person who has lost other access.
    if (payload.mandatory || await readable(hq, personId, resource)) await notice(hq, { eventId: event.eventId, personId, category, title: payload.title || "An item was updated", resource, mandatory: Boolean(payload.mandatory) });
  }
}

const suppressSteps = (hq, requestId) => hq.db.hqNotice.updateMany({ where: { resourceType: "REQUEST", resourceId: requestId, category: "DECISION", readAt: null, state: "DELIVERED" }, data: { state: "SUPPRESSED" } });

const notices = (deps, event) => event.type === "notice.email" ? noticeEmail(deps, event) : settle(deps, event, async (hq) => {
  if (["decision.recorded", "request.outcome"].includes(event.type)) {
    const open = await hq.db.hqRequestStep.count({ where: { requestId: event.payload.requestId, state: { in: ["READY", "CLAIMED"] } } });
    if (!open) await suppressSteps(hq, event.payload.requestId);
  }
  await deliver(hq, event);
});

// --- Projections ------------------------------------------------------------
// Authority is always evaluated live, so these only clean up what it left.
const projections = (deps, event) => settle(deps, event, async (hq) => {
  const { payload } = event;
  if (event.type === "appointment.changed" && payload.close) {
    const row = await hq.db.hqAppointment.findUnique({ where: { id: payload.appointmentId } });
    if (row && ["ACTIVE", "SCHEDULED"].includes(row.state) && row.endsAt && row.endsAt <= hq.now) await appointments.end(hq, row, { effectiveAt: hq.now, successorId: payload.successorId, reason: row.endReason || "Term ended" });
    return;
  }
  if (event.type === "request.superseded") await suppressSteps(hq, event.aggregateId);
  if (event.type === "membership.ended") {
    await hq.db.hqFollow.updateMany({ where: { ownerId: payload.personId, entityId: hq.entityId, state: "ACTIVE" }, data: { state: "REMOVED" } });
    await hq.db.hqNotice.updateMany({ where: { personId: payload.personId, entityId: hq.entityId, readAt: null }, data: { state: "SUPPRESSED" } });
  }
  if (event.type === "exit.step.failed") await exceptions.raise(hq, { kind: "EXIT_STEP_FAILED", severity: "HIGH", title: "An exit step needs attention", resourceType: "OFFBOARDING", resourceId: payload.caseId, ownerId: payload.ownerId || null });
  if (payload?.recipients?.length) await deliver(hq, event);
});

// --- Executions -------------------------------------------------------------
// Acts as the person who started the work, under their authority today.
async function asPerson(hq, { personId, assignmentId = null, op }) {
  const adminUserId = await accountOf(hq.db, personId, { required: false });
  if (!adminUserId) throw stopped("SCOPE_DENIED");
  const actor = await resolveActor(hq.db, { adminUserId, entityId: hq.entityId, assignmentId, now: hq.now });
  const child = new HqContext({ ...hq, op, actor, policy: await policyFor(hq.db, actor, hq.deps), system: false });
  Object.assign(child, { events: hq.events, diff: hq.diff, after: hq.after });
  return child;
}
const executions = (deps, event) => settle(deps, event, async (hq) => {
  if (event.type === "change.scheduled") {
    await hq.lockEntity("graph");
    const change = await hq.raw("CHANGE", event.payload.changeId, { lock: true });
    if (event.payload.departmentState) {
      if (change.state !== "SCHEDULED") return operation(hq, event, { status: "CANCELLED" });
      await setDepartmentState(hq, await hq.raw("DEPARTMENT", change.targetId, { lock: true }), { state: event.payload.departmentState, change });
      const next = await hq.save("CHANGE", change, { state: "APPLIED", appliedAt: hq.now });
      hq.emit("change.applied", { aggregateType: "CHANGE", aggregateId: change.id, aggregateVersion: next.version, payload: { kind: change.kind } });
    } else {
      if (change.state !== "SCHEDULED") return operation(hq, event, { status: "CANCELLED" });
      const result = await registry.find("POST /changes/{id}/apply").run(hq, { body: { requestVersionId: change.requestVersionId } }, change);
      if (result.extra?.applied === false) return operation(hq, event, { status: "FAILED", lastFailureCode: result.extra.reason });
    }
    return operation(hq, event, { status: "SUCCEEDED", resultType: "CHANGE", resultId: change.id });
  }
  const row = await hq.raw("EXECUTION", event.payload.executionId, { lock: true });
  if (!row || row.state !== "CLAIMED") return operation(hq, event, { status: "CANCELLED" });
  const request = await hq.raw("REQUEST", row.requestId, { lock: true });
  const acting = await asPerson(hq, { personId: row.executorId, op: registry.find("POST /requests/{id}/execute") });
  if (!acting.policy.has("execution.start")) throw stopped("SCOPE_DENIED");
  acting.due = row;
  const result = await execution.start(acting, request, { approvedVersionId: row.requestVersionId, destinationKeys: [row.destinationKey] });
  const done = await hq.db.hqExecution.findUnique({ where: { id: row.id } });
  return operation(hq, event, done.state === "SUCCEEDED" ? { status: "SUCCEEDED", resultType: done.resultType, resultId: done.resultId } : { status: "FAILED", lastFailureCode: result.extra?.reason || done.failureCode || "NOT_APPLIED" });
});

// --- Files ------------------------------------------------------------------
async function evidence(deps, event) {
  const { evaluateAttachment } = require("../../mail/scanning/attachment-scanner");
  const row = await deps.prisma.hqEvidence.findUnique({ where: { id: event.payload.evidenceId } });
  let verdict = null;
  if (row?.state === "QUARANTINED") {
    if (!deps.storage?.available) throw transient("STORE_UNAVAILABLE");
    const buffer = await deps.storage.get(row.objectRef, { purpose: "hq-evidence", sha256: row.digest }).catch((error) => { throw error?.code === "MAIL_STORAGE_INTEGRITY" ? stopped("DIGEST_MISMATCH") : transient("STORE_UNAVAILABLE"); });
    if (crypto.createHash("sha256").update(buffer).digest("hex") !== row.digest) throw stopped("DIGEST_MISMATCH");
    verdict = await evaluateAttachment(deps.scanner, { filename: row.fileName, contentType: row.mediaType, buffer, maxBytes: deps.config.evidence.maxBytes });
    if (!["CLEAN", "INFECTED"].includes(verdict.scanStatus) && !verdict.policyBlocked) throw transient("SCANNER_UNAVAILABLE");
  }
  await settle(deps, event, async (hq) => {
    if (!verdict) return;
    const fresh = await hq.raw("EVIDENCE", row.id, { lock: true });
    if (fresh.state !== "QUARANTINED") return;
    const clean = verdict.scanStatus === "CLEAN" && !verdict.quarantined;
    await hq.save("EVIDENCE", fresh, { state: clean ? "AVAILABLE" : "REJECTED", scanState: clean ? "CLEAN" : verdict.scanStatus === "INFECTED" ? "INFECTED" : "FAILED", scanDetail: verdict.policyBlocked ? verdict.scanDetail : null, scannedAt: hq.now });
    if (!clean) await notice(hq, { eventId: event.eventId, personId: fresh.ownerId, category: "SECURITY", title: "A file you added was blocked by a security check", resource: { type: "EVIDENCE", id: fresh.id } });
  });
}

// --- Exports ----------------------------------------------------------------
async function exports_(deps, event) {
  const { prisma } = deps;
  const job = await prisma.hqExportJob.findUnique({ where: { id: event.payload.exportId } });
  let outcome = null;
  if (job && ["QUEUED", "RUNNING"].includes(job.state)) {
    if (!deps.storage?.available) throw transient("STORE_UNAVAILABLE");
    await prisma.hqExportJob.updateMany({ where: { id: job.id, state: "QUEUED" }, data: { state: "RUNNING" } });
    const now = await deps.now(prisma);
    const base = new HqContext({ db: prisma, op: registry.find("POST /exports"), actor: { entityId: job.entityId, personId: null }, policy: null, now, correlationId: event.correlationId, deps });
    let acting = null;
    try { acting = await asPerson(base, { personId: job.requesterId, assignmentId: job.assignmentId, op: base.op }); } catch { outcome = { state: "REVOKED", code: "ACCESS_CHANGED" }; }
    if (acting && acting.actor.epoch !== job.policyEpoch) outcome = { state: "REVOKED", code: "ACCESS_CHANGED" };
    if (acting && !outcome) {
      const built = await exporter.build(acting, job);
      if (built.denied) outcome = { state: "REVOKED", code: "ACCESS_CHANGED" };
      else if (built.tooLarge) outcome = { state: "FAILED", code: "TOO_LARGE" };
      else outcome = { state: "READY", built, stored: await deps.storage.put("hq-export", built.content, { purpose: "hq-export" }) };
    }
  }
  await settle(deps, event, async (hq) => {
    if (!outcome) return;
    const fresh = await hq.raw("EXPORT", job.id, { lock: true });
    if (!["QUEUED", "RUNNING"].includes(fresh.state)) return;
    if (outcome.state === "READY") {
      // Access may have changed while the file was being built.
      const acting = await asPerson(hq, { personId: job.requesterId, assignmentId: job.assignmentId, op: registry.find("POST /exports") }).catch(() => null);
      if (acting?.actor.epoch !== job.policyEpoch) outcome = { state: "REVOKED", code: "ACCESS_CHANGED", stored: outcome.stored };
    }
    const ready = outcome.state === "READY";
    await hq.save("EXPORT", fresh, { state: outcome.state, failureCode: outcome.code || null, ...(ready ? { objectRef: outcome.stored.key, digest: outcome.stored.sha256, bytes: outcome.built.content.length, rowCount: outcome.built.rowCount, expiresAt: new Date(hq.now.getTime() + EXPORT_TTL_MS) } : {}) });
    await operation(hq, event, ready ? { status: "SUCCEEDED", resultType: "EXPORT", resultId: job.id } : { status: "FAILED", lastFailureCode: outcome.code });
    await notice(hq, { eventId: event.eventId, personId: job.requesterId, category: "GENERAL", title: ready ? "Your export is ready" : "Your export could not be completed", resource: { type: "EXPORT", id: job.id } });
  });
  if (outcome?.stored && outcome.state !== "READY") await deps.storage.remove(outcome.stored.key).catch(() => {});
}

// --- Announcements ----------------------------------------------------------
const announcements = (deps, event) => settle(deps, event, async (hq) => {
  const row = await hq.raw("ANNOUNCEMENT", event.payload.announcementId, { lock: true });
  if (!row || row.state !== "SCHEDULED") return;
  if (row.expiresAt <= hq.now) { await hq.save("ANNOUNCEMENT", row, { state: "EXPIRED" }); return; }
  const member = { state: "ACTIVE", ...activeTerm(hq.now, "startAt", "endAt"), entityId: hq.entityId, personRef: { status: "ACTIVE" } };
  const where = row.departmentId ? { ...member, appointmentMemberIdList: { some: { state: { in: ["ACTIVE", "SCHEDULED"] }, ...activeTerm(hq.now), officeRef: { departmentId: row.departmentId, ...(row.unitId ? { unitId: row.unitId } : {}) } } } } : member;
  const people = [...new Set((await hq.db.hqEntityMember.findMany({ where, select: { personId: true } })).map((m) => m.personId))];
  const accounts = new Map((await hq.db.hqAccountLink.findMany({ where: { personId: { in: people }, linkStatus: "VERIFIED", validTo: null }, orderBy: { validFrom: "desc" }, select: { personId: true, adminUserId: true } })).map((l) => [l.personId, l.adminUserId]));
  const rows = people.filter((id) => accounts.has(id)).map((personId) => ({ personId, noticeId: crypto.randomUUID(), notificationId: crypto.randomUUID() }));
  // Set-based so a whole company fits one short transaction.
  await hq.db.notification.createMany({ data: rows.map((r) => ({ id: r.notificationId, adminUserId: accounts.get(r.personId), icon: "bell", title: row.title, subtitle: "CosmicForge HQ", isRead: false })) });
  await hq.db.hqNotice.createMany({ data: rows.map((r) => ({ id: r.noticeId, entityId: hq.entityId, personId: r.personId, category: "ANNOUNCEMENT", sourceEventId: event.eventId, title: row.title, resourceType: "ANNOUNCEMENT", resourceId: row.id, notificationId: r.notificationId })) });
  await hq.db.hqDelivery.createMany({ data: [...rows.map((r) => ({ entityId: hq.entityId, announcementId: row.id, recipientId: r.personId, state: "DELIVERED", attempt: 1, deliveredAt: hq.now, noticeId: r.noticeId })), ...people.filter((id) => !accounts.has(id)).map((id) => ({ entityId: hq.entityId, announcementId: row.id, recipientId: id, state: "SUPPRESSED", attempt: 1 }))] });
  await alsoByEmail(hq, rows.map((r) => ({ id: r.noticeId, personId: r.personId })));
  await hq.save("ANNOUNCEMENT", row, { state: "PUBLISHED" });
});

// --- Exits ------------------------------------------------------------------
async function exits(deps, event) {
  // Mail left behind by an older account endpoint when Mail was unreachable.
  if (event.type === "account.mail.offboard") {
    const account = await deps.prisma.adminUser.findUnique({ where: { id: event.payload.accountId }, select: { status: true } });
    // Access returned through a review since then: nothing is taken away again.
    if (account && account.status !== "ACTIVE" && (await deps.offboardMail({ accountId: event.payload.accountId, actorId: null, trigger: "ACCOUNT_ENDED_RETRY" })).status === "FAILED") throw transient("MAIL_OFFBOARD_FAILED");
    return settle(deps, event, async () => {});
  }
  const { caseId, stepId, cutoff } = event.payload;
  if (cutoff) return settle(deps, event, async (hq) => {
    const row = await hq.raw("OFFBOARDING", caseId, { lock: true });
    if (row?.state === "SCHEDULED") await lifecycle.cutoff(hq, row);
  });
  const step = await deps.prisma.hqExitStep.findUnique({ where: { id: stepId }, include: { caseRef: true } });
  if (!step || !["PENDING", "FAILED"].includes(step.state)) return settle(deps, event, async () => {});
  if (step.type !== "MAIL") throw stopped("UNKNOWN_STEP");
  // Idempotent at its owner: a repeat finds the mailbox already closed.
  const result = await deps.offboardMail({ accountId: step.target, actorId: null, trigger: "HQ_OFFBOARDING" });
  if (result.status === "FAILED") throw transient("MAIL_OFFBOARD_FAILED");
  return settle(deps, event, async (hq) => {
    const fresh = await hq.raw("EXIT_STEP", stepId, { lock: true });
    const skipped = result.status.startsWith("SKIPPED");
    // A mail service that could not be reached is not a closed mailbox.
    await hq.save("EXIT_STEP", fresh, { state: skipped ? "UNRESOLVED" : "SUCCEEDED", attempt: fresh.attempt + 1, lastError: null, outcome: { status: result.status }, completedAt: skipped ? null : hq.now });
    await lifecycle.settle(hq, await hq.raw("OFFBOARDING", caseId, { lock: true }));
  });
}

// --- Stopped events ---------------------------------------------------------
// The owner sees a case, and the record the event belonged to says it failed.
async function onDead(hq, event, code) {
  const { payload } = event;
  await operation(hq, event, { status: "FAILED", lastFailureCode: code });
  if (event.queue === "evidence") {
    const row = await hq.raw("EVIDENCE", payload.evidenceId);
    if (row?.state === "QUARANTINED") await hq.save("EVIDENCE", row, { scanState: "FAILED", scanDetail: code, ...(code === "DIGEST_MISMATCH" ? { state: "REJECTED" } : {}) });
  }
  if (event.queue === "exports") {
    const row = await hq.raw("EXPORT", payload.exportId);
    if (row && ["QUEUED", "RUNNING"].includes(row.state)) await hq.save("EXPORT", row, { state: "FAILED", failureCode: code });
  }
  if (event.queue === "executions" && payload.executionId) {
    const row = await hq.raw("EXECUTION", payload.executionId, { lock: true });
    if (row?.state === "CLAIMED") {
      await hq.save("EXECUTION", row, { state: "FAILED", failureCode: code, provenNonexecution: true });
      await execution.summarize(hq, await hq.raw("REQUEST", row.requestId, { lock: true }));
    }
  }
  if (event.queue === "executions" && payload.changeId) {
    const row = await hq.raw("CHANGE", payload.changeId, { lock: true });
    if (row?.state === "SCHEDULED") await hq.save("CHANGE", row, { state: "REVIEW_REQUIRED" });
  }
  let ownerId = null;
  if (event.queue === "exits" && payload.caseId) {
    const exit = await hq.raw("OFFBOARDING", payload.caseId);
    ownerId = exit?.createdBy || null;
    if (payload.stepId) {
      const row = await hq.raw("EXIT_STEP", payload.stepId, { lock: true });
      if (row && ["PENDING", "FAILED"].includes(row.state)) await hq.save("EXIT_STEP", row, { state: "FAILED", attempt: row.attempt + 1, lastError: code });
    } else if (exit) await hq.save("OFFBOARDING", exit, { lastError: code });
    hq.emit("exit.step.failed", { aggregateType: "OFFBOARDING", aggregateId: payload.caseId, payload: { caseId: payload.caseId, ownerId } });
  }
  await exceptions.raise(hq, { kind: "JOB_STOPPED", severity: ["executions", "exits"].includes(event.queue) ? "HIGH" : "WARNING", title: "A background job stopped and needs review", resourceType: "JOB", resourceId: event.id, ownerId, reason: code, fingerprint: { kind: "JOB_STOPPED", type: event.type, aggregateId: event.aggregateId } });
}

module.exports = { handlers: { notices, projections, executions, evidence, exports: exports_, announcements, exits }, onDead, notice, asPerson };
