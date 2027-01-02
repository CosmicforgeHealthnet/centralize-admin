"use strict";

// Work engine. HqWorkItem is authoritative for the workflow; the existing
// Task row is kept as a compatible projection in the same transaction.

const { hqError } = require("../../../shared/hq/request-errors");
const { accountOf, requireStaff, activeAppointments } = require("../people");

const OPEN = ["ASSIGNED", "NEEDS_ASSIGNMENT", "ACCEPTED", "IN_PROGRESS", "IN_REVIEW"];
const legacyStatus = (state, dueAt, now) => (state === "COMPLETED" ? "COMPLETED" : dueAt < now ? "OVERDUE" : "IN_PROGRESS");

// Keeps the Task row other modules read in step. A cancelled item stays in
// Task for history but loses its assignee, so it leaves active lists.
async function project(hq, work) {
  const assigneeId = work.ownerId && work.state !== "CANCELLED" ? await accountOf(hq.db, work.ownerId) : null;
  await hq.db.task.update({ where: { id: work.taskId }, data: { title: work.title, description: work.description, dueDate: work.dueAt, assigneeId, status: legacyStatus(work.state, work.dueAt, hq.now) } });
}

const log = (hq, work, kind, data = {}) => hq.create("WORK_LOG", { workId: work.id, kind, cycle: work.cycle, proofIds: [], mentionIds: [], ...data });
function notify(hq, work, type, title, recipients, payload = {}) {
  hq.emit(type, { aggregateType: "WORK", aggregateId: work.id, aggregateVersion: work.version, payload: { workId: work.id, recipients: [...new Set(recipients.filter((r) => r && r !== hq.me))], title, resource: { type: "WORK", id: work.id }, ...payload } });
}

// Department and unit the work belongs to, from the unit or the assignee.
async function placement(hq, { unitId, departmentId, assigneeId }) {
  if (unitId) {
    const unit = await hq.must("UNIT", unitId, { where: { status: "ACTIVE" }, field: "unitId" });
    if (departmentId && unit.departmentId !== departmentId) throw hqError("INVALID_SCOPE", "The unit belongs to another department", { field: "unitId" });
    departmentId = unit.departmentId;
  }
  if (!departmentId) {
    const theirs = await activeAppointments(hq.db, { entityId: hq.entityId, personId: assigneeId, at: hq.now });
    const mine = hq.actor?.assignment?.officeRef?.departmentId;
    departmentId = theirs.find((a) => a.officeRef.departmentId === mine)?.officeRef.departmentId || theirs.find((a) => a.home)?.officeRef.departmentId;
  }
  if (!departmentId) throw hqError("INVALID_SCOPE", "The assignee has no department", { field: "assigneeId" });
  const department = await hq.must("DEPARTMENT", departmentId);
  if (department.status !== "ACTIVE") throw hqError("INVALID_TRANSITION", "This department is not active");
  return { departmentId, unitId: unitId || null };
}

async function create(hq, input, { assignerId = hq.me } = {}) {
  const place = await placement(hq, input);
  if (input.assigneeId) await requireStaff(hq, { personId: input.assigneeId, ...place, field: "assigneeId" });
  if (input.reviewerId) {
    await hq.member(input.reviewerId, { field: "reviewerId" });
    if (input.reviewerId === input.assigneeId) throw hqError("CONFLICT_OF_DUTY", "The reviewer must be a different person", { field: "reviewerId" });
  }
  if (input.projectId && !(await hq.db.project.findUnique({ where: { id: input.projectId }, select: { id: true } }))) throw hqError("INVALID_SCOPE", "That project was not found", { field: "projectId" });
  const task = await hq.db.task.create({ data: { title: input.title, description: input.description || null, dueDate: input.dueAt, projectId: input.projectId || null, assignerId: await accountOf(hq.db, assignerId), assigneeId: input.assigneeId ? await accountOf(hq.db, input.assigneeId) : null, status: legacyStatus("ASSIGNED", input.dueAt, hq.now), assignedDate: hq.now } });
  const work = await hq.create("WORK", {
    taskId: task.id, title: input.title, description: input.description || null, ...place, ownerId: input.assigneeId || null, assignerId, reviewerId: input.reviewerId || null, parentId: input.parentId || null, projectId: input.projectId || null,
    priority: input.priority || "MEDIUM", state: input.assigneeId ? "ASSIGNED" : "NEEDS_ASSIGNMENT", dueAt: input.dueAt, scheduleId: input.scheduleId || null, occurrenceAt: input.occurrenceAt || null, occurrenceSlot: input.occurrenceSlot || null, sourceType: input.sourceType || null, sourceId: input.sourceId || null, sourceRequestId: input.sourceRequestId || null,
  });
  let order = 0;
  for (const item of input.checklist || []) await hq.db.hqChecklistItem.create({ data: { entityId: hq.entityId, workId: work.id, order: (order += 1), label: item.label, required: item.required } });
  await log(hq, work, "CREATE", { toPersonId: input.assigneeId || null, actorId: assignerId });
  if (input.assigneeId) notify(hq, work, "work.assigned", "Work was assigned to you", [input.assigneeId]);
  return work;
}

async function assign(hq, work, { assigneeId, reviewerId, dueAt, reason, kind = "ASSIGN" }) {
  if (!OPEN.includes(work.state)) throw hqError("INVALID_TRANSITION", "Closed work cannot be reassigned");
  await requireStaff(hq, { personId: assigneeId, departmentId: work.departmentId, unitId: work.unitId, field: "assigneeId" });
  const reviewer = reviewerId || work.reviewerId;
  if (reviewer === assigneeId) throw hqError("CONFLICT_OF_DUTY", "The reviewer must be a different person", { field: "reviewerId" });
  if (reviewerId) await hq.member(reviewerId, { field: "reviewerId" });
  const next = await hq.save("WORK", work, { ownerId: assigneeId, reviewerId: reviewerId || undefined, dueAt, state: "ASSIGNED", ...(dueAt ? { overdueNotifiedAt: null } : {}) });
  await log(hq, next, kind, { fromPersonId: work.ownerId, toPersonId: assigneeId, body: reason });
  await project(hq, next);
  notify(hq, next, "work.assigned", "Work was assigned to you", [assigneeId]);
  return next;
}

// Moves a leaver's or mover's open work to a successor, or to the visible
// needs-assignment queue. Nothing is silently dropped.
async function release(hq, { personId, departmentId = null, unitId = null, successorId = null, reason }) {
  const scope = { entityId: hq.entityId, ...(departmentId ? { departmentId } : {}), ...(unitId ? { unitId } : {}), state: { in: OPEN } };
  const owned = await hq.db.hqWorkItem.findMany({ where: { ...scope, ownerId: personId }, orderBy: { id: "asc" }, take: 2000 });
  const moved = [];
  const unassigned = [];
  for (const work of owned) {
    if (successorId && successorId !== work.reviewerId) {
      await assign(hq, work, { assigneeId: successorId, reason, kind: "TRANSFER" });
      moved.push(work.id);
    } else {
      const next = await hq.save("WORK", work, { ownerId: null, state: "NEEDS_ASSIGNMENT" });
      await log(hq, next, "TRANSFER", { fromPersonId: personId, body: reason });
      await project(hq, next);
      unassigned.push(work.id);
    }
  }
  for (const work of await hq.db.hqWorkItem.findMany({ where: { ...scope, reviewerId: personId }, take: 2000 })) {
    const current = await hq.db.hqWorkItem.findUnique({ where: { id: work.id } });
    await hq.save("WORK", current, { reviewerId: successorId && successorId !== current.ownerId ? successorId : null });
  }
  return { moved, unassigned };
}

module.exports = { OPEN, create, assign, release, project, log, notify, placement, legacyStatus };
