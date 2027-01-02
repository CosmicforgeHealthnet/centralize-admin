"use strict";

// Time-driven work, once a minute. Every rule locks its own due rows and
// records what it did in the same transaction, so any number of workers or
// repeated runs give one result. Expiry itself never waits for this: access
// ends by evaluation, and these rules only record and announce it.

const crypto = require("node:crypto");
const { runSystem } = require("../../../shared/hq/mutation");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const work = require("../work/service");
const approvals = require("../requests/approvals");
const execution = require("../requests/execution");
const appointments = require("../directory/appointments");
const exceptions = require("../platform/exceptions");
const { holders, requireStaff, activeAppointments } = require("../people");
const { nextOccurrence } = require("../calendar");
const { once } = require("./queue");
const { projectPayslip, loadPayEvidence, PAYSLIP_INCLUDE } = require("../../hrm/payroll/payslip.projection");

const DAY = 86_400_000;
const BATCH = 200;
const keyId = (key) => { const h = crypto.createHash("sha256").update(key).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
// One reminder per rule, target and slot, for ever.
const firstTime = (hq, rule, target, slot = "") => once(hq.db, { eventId: keyId(`${rule}:${target}:${slot}`), consumer: "scheduler" });
const lock = (hq, table, id) => hq.db.$queryRawUnsafe(`SELECT 1 FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE SKIP LOCKED`, id).then((rows) => rows.length > 0);

const RULES = {
  async recurringWork({ prisma, now, each }) {
    const due = await prisma.hqSchedule.findMany({ where: { state: "ACTIVE", nextAt: { lte: now } }, orderBy: { nextAt: "asc" }, take: BATCH, select: { id: true, entityId: true } });
    return each(due, "hq_schedules", async (hq, id) => {
      const row = await hq.db.hqSchedule.findUnique({ where: { id } });
      if (row.state !== "ACTIVE" || row.nextAt > hq.now) return false;
      const owner = await approvals.personPolicy(hq, row.ownerId);
      const department = await hq.db.hqDepartment.findUnique({ where: { id: row.departmentId } });
      if (department.status !== "ACTIVE" || !owner?.policy.match("schedule.manage", { type: "SCHEDULE", department: "departmentId", unit: "unitId", self: ["ownerId"] }, row)) {
        await hq.save("SCHEDULE", row, { state: "PAUSED", stateReason: "Its owner can no longer schedule work here" });
        await exceptions.raise(hq, { kind: "SCHEDULE_PAUSED", title: "Recurring work stopped", departmentId: row.departmentId, resourceType: "SCHEDULE", resourceId: id });
        return true;
      }
      // After an outage only the latest due slot is created; older ones are
      // recorded as skipped instead of arriving in a burst.
      let slot = nextOccurrence(row, new Date(row.nextAt.getTime() - 1));
      let skipped = 0;
      for (let next = slot && nextOccurrence(row, slot.at); next && next.at <= hq.now; next = nextOccurrence(row, slot.at)) { slot = next; skipped += 1; }
      if (slot && !(await hq.db.hqWorkItem.findFirst({ where: { scheduleId: id, occurrenceSlot: slot.slot }, select: { id: true } }))) {
        const { dueInMinutes, assigneeId, ...template } = row.template;
        const ready = await requireStaff(hq, { personId: assigneeId, departmentId: row.departmentId, unitId: row.unitId, field: "assigneeId" }).then(() => true, () => false);
        const reviewerId = template.reviewerId && await hq.member(template.reviewerId).then(() => template.reviewerId, () => null);
        await work.create(hq, { ...template, reviewerId, assigneeId: ready ? assigneeId : null, departmentId: row.departmentId, unitId: row.unitId, dueAt: new Date(slot.at.getTime() + dueInMinutes * 60_000), scheduleId: id, occurrenceAt: slot.at, occurrenceSlot: slot.slot }, { assignerId: row.ownerId });
        if (!ready) await exceptions.raise(hq, { kind: "ORPHANED_WORK", severity: "HIGH", title: "Recurring work needs an assignee", departmentId: row.departmentId, resourceType: "SCHEDULE", resourceId: id, ownerId: row.ownerId });
      }
      const next = slot ? nextOccurrence(row, slot.at) : null;
      await hq.save("SCHEDULE", row, { nextAt: next?.at || null, lastOccurrenceSlot: slot?.slot || row.lastOccurrenceSlot, ...(next ? {} : { state: "ENDED", stateReason: "Every occurrence was created" }) });
      if (skipped) hq.emit("schedule.skipped", { aggregateType: "SCHEDULE", aggregateId: id, aggregateVersion: row.version + 1, payload: { skipped } });
      return true;
    });
  },
  async overdueWork({ prisma, now, each }) {
    const due = await prisma.hqWorkItem.findMany({ where: { state: { in: work.OPEN }, dueAt: { lt: now }, overdueNotifiedAt: null }, orderBy: { dueAt: "asc" }, take: BATCH, select: { id: true, entityId: true } });
    return each(due, "hq_work_items", async (hq, id) => {
      const row = await hq.db.hqWorkItem.findUnique({ where: { id } });
      if (!work.OPEN.includes(row.state) || row.overdueNotifiedAt || row.dueAt >= hq.now) return false;
      const next = await hq.save("WORK", row, { overdueNotifiedAt: hq.now });
      await work.project(hq, next);
      work.notify(hq, next, "work.overdue", "Work is overdue", [row.ownerId, row.reviewerId || row.assignerId]);
      return true;
    });
  },
  async obligations({ prisma, now, each }) {
    const due = await prisma.hqObligation.findMany({ where: { status: { in: ["OPEN", "REJECTED"] }, noticeAt: { lte: now } }, orderBy: { dueAt: "asc" }, take: 1000, select: { id: true, entityId: true, dueAt: true } });
    return each(due, "hq_obligations", async (hq, id) => {
      const row = await hq.db.hqObligation.findUnique({ where: { id } });
      const overdue = row.dueAt < hq.now;
      if (!(await firstTime(hq, `obligation.${overdue ? "overdue" : "notice"}`, id, String(row.occurrence)))) return false;
      hq.emit("obligation.due", { aggregateType: "OBLIGATION", aggregateId: id, aggregateVersion: row.version, payload: { recipients: [row.ownerId], title: overdue ? "An obligation is overdue" : "An obligation is coming due", resource: { type: "OBLIGATION", id } } });
      if (overdue) await exceptions.raise(hq, { kind: "OBLIGATION_OVERDUE", severity: "HIGH", title: "An obligation is overdue", resourceType: "OBLIGATION", resourceId: id, ownerId: row.ownerId });
      return true;
    });
  },
  async reviews({ prisma, now, each }) {
    const due = await prisma.hqReviewItem.findMany({ where: { state: { in: ["OPEN", "REFERRED"] }, dueAt: { lte: new Date(now.getTime() + 7 * DAY) } }, orderBy: { dueAt: "asc" }, take: 1000, select: { id: true, entityId: true } });
    return each(due, "hq_review_items", async (hq, id) => {
      const row = await hq.db.hqReviewItem.findUnique({ where: { id } });
      const late = row.dueAt < hq.now;
      if (!(await firstTime(hq, late ? "review.late" : "review.due", id, String(row.cycle)))) return false;
      const recipients = row.reviewerId ? [row.reviewerId] : await holders(hq, "review.decide", { type: "REVIEW", ...row }, { exclude: [row.subjectPersonId], limit: 5 });
      hq.emit("review.due", { aggregateType: "REVIEW", aggregateId: id, aggregateVersion: row.version, payload: { recipients, title: late ? "An access review is overdue" : "An access review is due", resource: { type: "REVIEW", id } } });
      if (late) await exceptions.raise(hq, { kind: "REVIEW_OVERDUE", title: "An access review is overdue", departmentId: row.departmentId, resourceType: "REVIEW", resourceId: id });
      return true;
    });
  },
  async decisions({ prisma, now, each }) {
    const due = await prisma.hqRequestStep.findMany({ where: { state: { in: ["READY", "CLAIMED"] }, dueAt: { lt: now } }, orderBy: { dueAt: "asc" }, take: 1000, select: { id: true, entityId: true } });
    return each(due, "hq_request_steps", async (hq, id) => {
      const row = await hq.db.hqRequestStep.findUnique({ where: { id }, include: { requestRef: true, requestVersionRef: true } });
      if (!["READY", "CLAIMED"].includes(row.state) || !(await firstTime(hq, "decision.overdue", id, row.dueAt.toISOString()))) return false;
      const waiting = row.claimedBy || row.assigneeId;
      const recipients = waiting ? [waiting, row.alternateId] : await approvals.candidates(hq, { step: row, request: row.requestRef, payload: row.requestVersionRef.normalizedPayload });
      hq.emit("review.due", { aggregateType: "STEP", aggregateId: id, aggregateVersion: row.version, payload: { recipients: recipients.filter(Boolean), title: "A decision is overdue", resource: { type: "REQUEST", id: row.requestId } } });
      return true;
    });
  },
  // A service nobody picked up in its published response time goes to the
  // office the department named for that.
  async responses({ prisma, now, each }) {
    const due = await prisma.$queryRaw`SELECT r."id", r."entity_id" AS "entityId" FROM "hq_requests" r
      WHERE r."respond_by" < ${now} AND r."assigned_to_id" IS NULL AND r."status" IN ('IN_REVIEW', 'APPROVED', 'EXECUTING', 'BLOCKED')
        AND NOT EXISTS (SELECT 1 FROM "hq_exception_cases" c WHERE c."entity_id" = r."entity_id" AND c."kind" = 'SERVICE_RESPONSE_LATE' AND c."resource_id" = r."id"::text)
      ORDER BY r."respond_by" LIMIT 200`;
    return each(due, "hq_requests", async (hq, id) => {
      const row = await hq.db.hqRequest.findUnique({ where: { id }, include: { typeVersionRef: { include: { serviceOfferRef: true } } } });
      if (row.assignedToId || !(await firstTime(hq, "response.late", id, row.respondBy.toISOString()))) return false;
      const offer = row.typeVersionRef.serviceOfferRef;
      const staff = offer?.escalationId ? await activeAppointments(hq.db, { entityId: hq.entityId, officeId: offer.escalationId, at: hq.now }) : [];
      const people = [...new Set(staff.map((a) => a.personId))].filter((p) => p !== row.requesterId);
      hq.emit("request.late", { aggregateType: "REQUEST", aggregateId: id, aggregateVersion: row.version, payload: { requestId: id, recipients: people, title: "A service request passed its response time", resource: { type: "SERVICE_REQUEST", id } } });
      await exceptions.raise(hq, { kind: "SERVICE_RESPONSE_LATE", severity: people.length ? "WARNING" : "HIGH", title: "A service request passed its response time", departmentId: row.destinationDepartmentId, resourceType: "REQUEST", resourceId: id, ownerId: people[0] || null });
      return true;
    });
  },
  // A policy exception stops counting at its own end, whether or not a renewal
  // is being reviewed. The people concerned are told once.
  async exceptionsEnded({ prisma, now, each }) {
    const ended = await prisma.$queryRaw`SELECT r."id", r."entity_id" AS "entityId" FROM "hq_requests" r JOIN "hq_request_versions" v ON v."id" = r."current_version_id"
      WHERE r."family" = 'POLICY_EXCEPTION' AND r."status" IN ('APPROVED', 'SUCCEEDED') AND v."normalized_payload"->'fields'->>'endsAt' <= ${now.toISOString()}
        AND NOT EXISTS (SELECT 1 FROM "hq_outbox" o WHERE o."aggregate_id" = r."id"::text AND o."type" = 'request.ended')
      ORDER BY r."updated_at" LIMIT 200`;
    return each(ended, "hq_requests", async (hq, id) => {
      const row = await hq.db.hqRequest.findUnique({ where: { id }, include: { requestStepRequestIdList: { where: { claimedBy: { not: null } }, select: { claimedBy: true } } } });
      if (!(await firstTime(hq, "exception.ended", row.currentVersionId))) return false;
      hq.emit("request.ended", { aggregateType: "REQUEST", aggregateId: id, aggregateVersion: row.version, payload: { requestId: id, recipients: [...new Set([row.requesterId, ...row.requestStepRequestIdList.map((s) => s.claimedBy)])], title: "An approved exception has ended", resource: { type: "REQUEST", id } } });
      return true;
    });
  },
  async appointments({ prisma, now, each }) {
    const starting = await prisma.hqAppointment.findMany({ where: { state: "SCHEDULED", startsAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true } });
    const ending = await prisma.hqAppointment.findMany({ where: { state: { in: ["ACTIVE", "SCHEDULED"] }, endsAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true } });
    return await each(starting, "hq_appointments", async (hq, id) => {
      const row = await hq.db.hqAppointment.findUnique({ where: { id } });
      if (row.state !== "SCHEDULED") return false;
      await hq.save("APPOINTMENT", row, { state: "ACTIVE" });
      await bumpEpoch(hq.db, { personIds: [row.personId] });
      return true;
    }) + await each(ending, "hq_appointments", async (hq, id) => {
      const row = await hq.db.hqAppointment.findUnique({ where: { id } });
      // A queued close carries the named successor and goes first.
      const queued = await hq.db.hqOutbox.count({ where: { aggregateType: "APPOINTMENT", aggregateId: id, type: "appointment.changed", state: { in: ["PENDING", "LEASED"] }, payloadRef: { path: ["close"], equals: true } } });
      if (queued || !["ACTIVE", "SCHEDULED"].includes(row.state)) return false;
      await appointments.end(hq, row, { effectiveAt: hq.now, reason: row.endReason || "Term ended" });
      return true;
    });
  },
  async expiry({ prisma, now, each }) {
    let count = 0;
    const grants = await prisma.hqGrant.findMany({ where: { revokedAt: null, expiresAt: { lte: now }, reviewItemSubjectGrantIdList: { some: { state: "OPEN" } } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(grants, "hq_grants", async (hq, id) => {
      const row = await hq.db.hqGrant.findUnique({ where: { id } });
      for (const r of await hq.db.hqReviewItem.findMany({ where: { subjectGrantId: id, state: "OPEN" } })) await hq.save("REVIEW", r, { state: "LAPSED", reason: "Grant expired" });
      if (row.personId) await bumpEpoch(hq.db, { personIds: [row.personId] });
      return true;
    });
    const delegations = await prisma.hqDelegation.findMany({ where: { state: "ACTIVE", endAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(delegations, "hq_delegations", async (hq, id) => {
      const row = await hq.db.hqDelegation.findUnique({ where: { id } });
      if (row.state !== "ACTIVE") return false;
      await hq.save("DELEGATION", row, { state: "EXPIRED" });
      await bumpEpoch(hq.db, { personIds: [row.delegateId] });
      hq.emit("delegation.changed", { aggregateType: "DELEGATION", aggregateId: id, aggregateVersion: row.version + 1, payload: { personId: row.delegateId } });
      return true;
    });
    const emergencies = await prisma.hqEmergencyTerm.findMany({ where: { state: { in: ["REQUESTED", "ACTIVE"] }, endsAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(emergencies, "hq_emergency_terms", async (hq, id) => {
      const row = await hq.db.hqEmergencyTerm.findUnique({ where: { id } });
      if (!["REQUESTED", "ACTIVE"].includes(row.state)) return false;
      await hq.save("EMERGENCY", row, { state: "EXPIRED", endReason: "Term ended" });
      await bumpEpoch(hq.db, { personIds: [row.requesterId] });
      return true;
    });
    const contained = await prisma.hqSecurityCase.findMany({ where: { containmentRule: { not: null }, containmentExpiresAt: { lte: now }, state: { in: ["CONTAINED", "IN_REVIEW"] } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(contained, "hq_security_cases", async (hq, id) => {
      const row = await hq.db.hqSecurityCase.findUnique({ where: { id } });
      if (!(await firstTime(hq, "containment.expired", id, row.containmentExpiresAt.toISOString()))) return false;
      await hq.db.hqSecurityEvent.create({ data: { entityId: row.entityId, caseId: id, event: "EXPIRE", reason: "The containment period ended" } });
      if (row.containmentRule !== "DISABLE_SERVICE_IDENTITY") await bumpEpoch(hq.db, { personIds: row.affectedIds });
      await exceptions.raise(hq, { kind: "CONTAINMENT_EXPIRED", severity: "HIGH", title: "A security restriction ended without a recorded restore", resourceType: "SECURITY_CASE", resourceId: id, ownerId: row.ownerId });
      return true;
    });
    const uploads = await prisma.hqEvidence.findMany({ where: { state: "INTENT", createdAt: { lt: new Date(now.getTime() - DAY) } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(uploads, "hq_evidence", async (hq, id) => { const row = await hq.db.hqEvidence.findUnique({ where: { id } }); if (row.state !== "INTENT") return false; await hq.save("EVIDENCE", row, { state: "EXPIRED" }); return true; });
    const news = await prisma.hqAnnouncement.findMany({ where: { state: "PUBLISHED", expiresAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true } });
    count += await each(news, "hq_announcements", async (hq, id) => { const row = await hq.db.hqAnnouncement.findUnique({ where: { id } }); if (row.state !== "PUBLISHED") return false; await hq.save("ANNOUNCEMENT", row, { state: "EXPIRED" }); return true; });
    return count;
  },
  // Pay records that contradict each other go to a person. The issue carries
  // no amount and no name; only people who may see pay can open the payslip.
  async payConflicts({ prisma, now, each }) {
    const recent = await prisma.hqPayEvidence.findMany({ where: { recordedAt: { gt: new Date(now.getTime() - DAY) } }, orderBy: { recordedAt: "asc" }, take: BATCH, select: { id: true, entityId: true } });
    return each(recent, "hq_pay_evidence", async (hq, id) => {
      if (!(await firstTime(hq, "pay.conflict", id))) return false;
      const { payslipId } = await hq.db.hqPayEvidence.findUnique({ where: { id } });
      const slip = await hq.db.payslip.findUnique({ where: { id: payslipId }, include: PAYSLIP_INCLUDE });
      const view = slip && projectPayslip(slip, (await loadPayEvidence(hq.db, [payslipId])).get(payslipId));
      if (slip && !view.contradiction) return false;
      await exceptions.raise(hq, { kind: "PAY_EVIDENCE_CONFLICT", severity: "HIGH", title: "Pay evidence does not agree and needs Finance review", resourceType: "PAYSLIP", resourceId: payslipId, reason: slip ? view.issues[0] || view.paymentState : "PAYSLIP_MISSING" });
      return true;
    });
  },
  async exportFiles({ deps, prisma, now, each }) {
    const rows = await prisma.hqExportJob.findMany({ where: { state: "READY", expiresAt: { lte: now } }, take: BATCH, select: { id: true, entityId: true, objectRef: true } });
    let count = 0;
    for (const row of rows) {
      if (deps.storage?.available) await deps.storage.remove(row.objectRef).catch(() => {});
      count += await each([row], "hq_export_jobs", async (hq, id) => { const fresh = await hq.db.hqExportJob.findUnique({ where: { id } }); if (fresh.state !== "READY") return false; await hq.save("EXPORT", fresh, { state: "EXPIRED" }); return true; });
    }
    return count;
  },
  // Reads the owner's own status; never sends the operation again.
  async ownerStatus({ prisma, now, each }) {
    const rows = await prisma.hqExecution.findMany({ where: { state: { in: ["DISPATCHED", "UNKNOWN"] }, OR: [{ lastReadbackAt: null }, { lastReadbackAt: { lt: new Date(now.getTime() - 15 * 60_000) } }] }, orderBy: { updatedAt: "asc" }, take: BATCH, select: { id: true, entityId: true } });
    return each(rows, "hq_executions", async (hq, id) => { const row = await hq.db.hqExecution.findUnique({ where: { id } }); if (!["DISPATCHED", "UNKNOWN"].includes(row.state)) return false; await execution.readback(hq, row); return true; });
  },
};

async function runDue({ deps, logger = deps.logger, rules = Object.keys(RULES) }) {
  const { prisma } = deps;
  const now = await deps.now(prisma);
  const cohort = deps.config.cohort;
  const totals = {};
  for (const name of rules) {
    const each = async (rows, table, apply) => {
      let count = 0;
      for (const { id, entityId } of rows) {
        if (cohort.length && !cohort.includes(entityId)) continue;
        try {
          if (await runSystem({ prisma, deps, action: `schedule.${name}`, entityId, work: async (hq) => ((await lock(hq, table, id)) ? apply(hq, id) : false) })) count += 1;
        } catch (error) {
          // One bad row never stops the others or the next rule.
          logger?.error?.("[HQWorker] scheduled rule failed", { rule: name, id, code: error?.errors?.[0]?.code || error?.code || "ERROR" });
        }
      }
      return count;
    };
    try { totals[name] = await RULES[name]({ deps, prisma, now, each }); } catch (error) { totals[name] = null; logger?.error?.("[HQWorker] scheduled rule unavailable", { rule: name, code: error?.code || "ERROR" }); }
  }
  return totals;
}

module.exports = { runDue, RULES };
