"use strict";

// W05/W06: assignment, lifecycle, dependencies, checklists, time and
// recurring schedules.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const service = require("./service");
const approvals = require("../requests/approvals");
const { names } = require("../people");
const { nextOccurrence, localDate } = require("../calendar");
const { assertNoCycle } = require("../directory/graph");

const PRIORITY = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
const STATES = [...service.OPEN, "COMPLETED", "CANCELLED"];

resources.define("WORK", {
  model: "HqWorkItem", status: "state", readAction: "work.read", label: "title", search: ["title", "description"], dims: { self: ["ownerId"], assigned: ["ownerId", "reviewerId"] }, aliases: { summary: "submittedSummary" },
  fields: ["taskId", "title", "description", "departmentId", "unitId", "ownerId", "assignerId", "reviewerId", "parentId", "projectId", "priority", "cycle", "checklistVersion", "scheduleId", "occurrenceAt", "dueAt", "submittedSummary", "completedAt", "sourceRequestId", "createdAt", "updatedAt"],
  actions: { "work.edit": service.OPEN, "work.assign": service.OPEN, "work.respond": ["ASSIGNED"], "work.perform": ["ACCEPTED", "IN_PROGRESS"], "work.review": ["IN_REVIEW"], "work.reopen": ["COMPLETED"], "work.cancel": service.OPEN, "work.comment": STATES, "work.time": ["ACCEPTED", "IN_PROGRESS", "IN_REVIEW", "COMPLETED"] },
  extend: async (row, hq) => {
    const visible = hq.where("WORK");
    const [edges, children, checklist, people, links] = await Promise.all([
      hq.db.hqWorkEdge.findMany({ where: { workId: row.id, removedAt: null }, include: { prerequisiteRef: { select: { id: true, title: true, state: true } } } }),
      hq.db.hqWorkItem.findMany({ where: { AND: [{ parentId: row.id, entityId: hq.entityId }, visible] }, select: { id: true, title: true, state: true }, take: 100 }),
      hq.db.hqChecklistItem.findMany({ where: { workId: row.id }, orderBy: { order: "asc" } }), names(hq.db, [row.ownerId, row.reviewerId, row.assignerId]),
      hq.db.hqEvidenceLink.findMany({ where: { targetKind: "WORK", targetId: row.id }, include: { evidenceRef: { select: { id: true, fileName: true, mediaType: true, bytes: true, scanState: true, state: true } } }, take: 100 }),
    ]);
    const seen = new Set((await hq.db.hqWorkItem.findMany({ where: { AND: [{ id: { in: edges.map((e) => e.prerequisiteId) } }, visible] }, select: { id: true } })).map((w) => w.id));
    return {
      ownerName: people.get(row.ownerId) || null, reviewerName: people.get(row.reviewerId) || null, assignerName: people.get(row.assignerId) || null, overdue: service.OPEN.includes(row.state) && row.dueAt < hq.now,
      dependencies: edges.map((e) => ({ id: e.id, relation: e.relation, satisfied: e.relation !== "BLOCKS" || e.prerequisiteRef.state === "COMPLETED", work: seen.has(e.prerequisiteId) ? { id: e.prerequisiteRef.id, title: e.prerequisiteRef.title, status: e.prerequisiteRef.state } : null })),
      children: children.map((c) => ({ id: c.id, title: c.title, status: c.state })), checklist: checklist.map((c) => ({ id: c.id, order: c.order, label: c.label, required: c.required, completedAt: c.completedAt, completedBy: c.completedBy, version: c.version })),
      proof: links.filter((l) => l.evidenceRef.state === "AVAILABLE").map((l) => ({ id: l.evidenceRef.id, fileName: l.evidenceRef.fileName, mediaType: l.evidenceRef.mediaType, bytes: l.evidenceRef.bytes })),
    };
  },
});
resources.define("WORK_LOG", { model: "HqWorkLog", status: null, readAction: "work.read", fields: ["workId", "kind", "cycle", "actorId", "body", "minutes", "startAt", "endAt", "fromPersonId", "toPersonId", "mentionIds", "proofIds", "supersedesId", "recordedAt"] });
resources.define("WORK_EDGE", { model: "HqWorkEdge", status: null, readAction: "work.read", fields: ["workId", "prerequisiteId", "relation", "removedAt"] });
resources.define("CHECKLIST_ITEM", { model: "HqChecklistItem", status: null, readAction: "work.read", fields: ["workId", "order", "label", "required", "completedBy", "completedAt"] });
resources.define("SCHEDULE", { model: "HqSchedule", status: "state", readAction: "schedule.read", dims: { self: ["ownerId"] }, fields: ["departmentId", "unitId", "ownerId", "zone", "frequency", "interval", "weekday", "monthDay", "localTime", "startsAt", "nextAt", "stopAt", "template", "lastOccurrenceSlot", "updatedAt"], actions: { "schedule.manage": ["ACTIVE", "PAUSED"] } });

const createBody = { title: t.label(200), description: t.description.optional(), assigneeId: t.id, dueAt: t.time, priority: PRIORITY, unitId: t.id.optional(), projectId: t.legacyId.optional(), parentId: t.id.optional(), reviewerId: t.id.optional() };

op("GET", "/work", "work.read", { summary: "Scoped work queue", list: true, query: { mine: t.flag.optional(), unitId: t.id.optional(), state: z.enum(STATES).optional(), priority: PRIORITY.optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("WORK", { query, sort: query.dueBefore ? { field: "dueAt", dir: "asc" } : undefined, where: { ...(query.mine ? { ownerId: hq.me } : {}), ...(query.unitId ? { unitId: query.unitId } : {}), ...(query.state ? { state: query.state } : {}), ...(query.priority ? { priority: query.priority } : {}), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}) }, map: (row) => ({ overdue: service.OPEN.includes(row.state) && row.dueAt < hq.now }) }) });

async function createWork(hq, body, parent = null) {
  const place = await service.placement(hq, { unitId: body.unitId, departmentId: parent?.departmentId, assigneeId: body.assigneeId });
  hq.require("work.create", { type: "WORK", ...place, ownerId: null });
  const row = await service.create(hq, { ...body, ...place, parentId: parent?.id || null });
  return { type: "WORK", id: row.id, created: true, departmentId: place.departmentId };
}
op("POST", "/work", "work.create", { summary: "Assign work", body: createBody,
  async run(hq, { body }) {
    const parent = body.parentId ? await hq.load("WORK", body.parentId, { action: "work.read" }) : null;
    if (parent && !service.OPEN.includes(parent.state)) throw hqError("INVALID_TRANSITION", "The parent work is closed");
    return createWork(hq, body, parent);
  } });
op("GET", "/work/{id}", "work.read", { summary: "Read one item", resource: "WORK", run: (hq, _i, row) => hq.present("WORK", row) });
op("PATCH", "/work/{id}", "work.edit", { summary: "Revise open work", resource: "WORK", body: { title: t.label(200).optional(), description: t.description.optional(), dueAt: t.time.optional(), priority: PRIORITY.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (!service.OPEN.includes(row.state)) throw hqError("INVALID_TRANSITION", "Closed work cannot be edited");
    const { reason, ...changes } = body;
    const next = await hq.save("WORK", row, { ...changes, ...(body.dueAt ? { overdueNotifiedAt: null } : {}) });
    await service.log(hq, next, "EDIT", { body: reason, detail: plain({ changed: Object.keys(changes), dueAtBefore: body.dueAt ? row.dueAt : undefined }) });
    await service.project(hq, next);
    if (body.dueAt) service.notify(hq, next, "work.assigned", "The due date of your work changed", [next.ownerId]);
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/assign", "work.assign", { summary: "Reassign work", resource: "WORK", body: { assigneeId: t.id, reviewerId: t.id.optional(), dueAt: t.time.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state === "IN_REVIEW") throw hqError("INVALID_TRANSITION", "Review this submission before reassigning");
    await service.assign(hq, row, body);
    return { type: "WORK", id: row.id };
  } });

const owned = (hq, row) => { if (row.ownerId !== hq.me) throw hqError("SCOPE_DENIED", "Only the person assigned to this work can do that"); };
op("POST", "/work/{id}/respond", "work.respond", { summary: "Accept or return an assignment", resource: "WORK", body: { choice: z.enum(["ACCEPT", "RETURN"]), reason: t.reason.optional() },
  async run(hq, { body }, row) {
    owned(hq, row);
    if (row.state !== "ASSIGNED") throw hqError("INVALID_TRANSITION");
    if (body.choice === "RETURN" && !body.reason) throw hqError("INVALID_INPUT", "Say why you are returning this", { field: "reason" });
    const accept = body.choice === "ACCEPT";
    const next = await hq.save("WORK", row, accept ? { state: "ACCEPTED" } : { state: "NEEDS_ASSIGNMENT", ownerId: null });
    await service.log(hq, next, accept ? "ACCEPT" : "RETURN", { body: body.reason || null, fromPersonId: hq.me });
    await service.project(hq, next);
    if (!accept) service.notify(hq, next, "work.returned", "Assigned work was returned", [row.assignerId]);
    return { type: "WORK", id: row.id };
  } });

const blockers = (db, workId) => db.hqWorkEdge.count({ where: { workId, removedAt: null, relation: "BLOCKS", prerequisiteRef: { state: { not: "COMPLETED" } } } });
op("POST", "/work/{id}/start", "work.perform", { summary: "Start accepted work", resource: "WORK",
  async run(hq, _i, row) {
    owned(hq, row);
    if (row.state !== "ACCEPTED") throw hqError("INVALID_TRANSITION");
    if (await blockers(hq.db, row.id)) throw hqError("INVALID_TRANSITION", "Prerequisite work is not complete");
    const next = await hq.save("WORK", row, { state: "IN_PROGRESS" });
    await service.log(hq, next, "START");
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/submit", "work.perform", { summary: "Submit for review", resource: "WORK", body: { summary: t.text(4000, 3), proofIds: t.ids, checklistVersion: t.int(1, 1e6) },
  async run(hq, { body }, row) {
    owned(hq, row);
    if (row.state !== "IN_PROGRESS") throw hqError("INVALID_TRANSITION");
    if (row.checklistVersion !== body.checklistVersion) throw hqError("STALE_VERSION", "The checklist changed. Review it and submit again");
    if (await hq.db.hqChecklistItem.count({ where: { workId: row.id, required: true, completedAt: null } })) throw hqError("INCOMPLETE_EVIDENCE", "Complete the required checklist items first");
    if (await blockers(hq.db, row.id)) throw hqError("INVALID_TRANSITION", "Prerequisite work is not complete");
    await approvals.requireClean(hq, body.proofIds);
    await approvals.linkEvidence(hq, body.proofIds, { type: "WORK", id: row.id, version: row.version, purpose: `PROOF_${row.cycle}` });
    const next = await hq.save("WORK", row, { state: "IN_REVIEW", submittedSummary: body.summary, submittedProofIds: body.proofIds });
    await service.log(hq, next, "SUBMIT", { body: body.summary, proofIds: body.proofIds });
    service.notify(hq, next, "work.submitted", "Work is ready for your review", [row.reviewerId || row.assignerId]);
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/review", "work.review", { summary: "Accept or return a submission", resource: "WORK", body: { choice: z.enum(["ACCEPT", "RETURN"]), reason: t.reason, evidenceIds: t.ids.optional() },
  async run(hq, { body }, row) {
    if (row.ownerId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot review your own work");
    if (row.state !== "IN_REVIEW") throw hqError("INVALID_TRANSITION");
    if (row.reviewerId && row.reviewerId !== hq.me && hq.used?.relation === "UNIT") throw hqError("SCOPE_DENIED", "A different reviewer is assigned");
    await approvals.requireClean(hq, body.evidenceIds);
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "WORK", id: row.id, version: row.version, purpose: `REVIEW_${row.cycle}` });
    const accept = body.choice === "ACCEPT";
    if (accept && await blockers(hq.db, row.id)) throw hqError("INVALID_TRANSITION", "Prerequisite work is not complete");
    if (accept && await hq.db.hqWorkItem.count({ where: { parentId: row.id, state: { in: service.OPEN } } })) throw hqError("INVALID_TRANSITION", "Child work is still open");
    const next = await hq.save("WORK", row, accept ? { state: "COMPLETED", completedAt: hq.now } : { state: "IN_PROGRESS" });
    await service.log(hq, next, accept ? "REVIEW_ACCEPT" : "REVIEW_RETURN", { body: body.reason, proofIds: body.evidenceIds || [] });
    await service.project(hq, next);
    service.notify(hq, next, accept ? "work.completed" : "work.returned", accept ? "Your work was accepted" : "Your work needs changes", [row.ownerId]);
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/reopen", "work.reopen", { summary: "Start another cycle", resource: "WORK", body: { reason: t.reason, dueAt: t.time, assigneeId: t.id },
  async run(hq, { body }, row) {
    if (row.state !== "COMPLETED") throw hqError("INVALID_TRANSITION", "Only completed work can be reopened");
    if (body.dueAt <= hq.now) throw hqError("INVALID_INPUT", "Use a future due date", { field: "dueAt" });
    const { requireStaff } = require("../people");
    await requireStaff(hq, { personId: body.assigneeId, departmentId: row.departmentId, unitId: row.unitId, field: "assigneeId" });
    if (body.assigneeId === row.reviewerId) throw hqError("CONFLICT_OF_DUTY", "The reviewer must be a different person", { field: "assigneeId" });
    await hq.db.hqChecklistItem.updateMany({ where: { workId: row.id }, data: { completedAt: null, completedBy: null, version: { increment: 1 } } });
    const next = await hq.save("WORK", row, { state: "ASSIGNED", cycle: row.cycle + 1, ownerId: body.assigneeId, dueAt: body.dueAt, completedAt: null, submittedSummary: null, submittedProofIds: [], overdueNotifiedAt: null });
    await service.log(hq, next, "REOPEN", { body: body.reason, fromPersonId: row.ownerId, toPersonId: body.assigneeId });
    await service.project(hq, next);
    service.notify(hq, next, "work.assigned", "Work was reopened for you", [body.assigneeId]);
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/cancel", "work.cancel", { summary: "Cancel open work", resource: "WORK", body: { reason: t.reason, successorRef: t.ref.optional() },
  async run(hq, { body }, row) {
    if (!service.OPEN.includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (body.successorRef) await hq.ref(body.successorRef, { types: ["WORK"] });
    const dependants = await hq.db.hqWorkEdge.findMany({ where: { prerequisiteId: row.id, removedAt: null }, include: { workRef: { select: { ownerId: true, assignerId: true } } } });
    const next = await hq.save("WORK", row, { state: "CANCELLED" });
    await service.log(hq, next, "CANCEL", { body: body.reason, detail: plain({ successor: body.successorRef }) });
    await service.project(hq, next);
    service.notify(hq, next, "work.cancelled", "Work was cancelled", [row.ownerId, row.reviewerId, ...dependants.flatMap((d) => [d.workRef.ownerId, d.workRef.assignerId])]);
    return { type: "WORK", id: row.id, extra: { dependantsToReview: dependants.length } };
  } });
op("GET", "/work/{id}/history", "work.read", { summary: "Assignment and decision timeline", resource: "WORK", list: true,
  async run(hq, { query }, row) {
    const match = hq.policy.match("work.read", resources.get("WORK").dims, row);
    if (match.fields.length && !match.fields.includes("history")) return { items: [], meta: { asOf: hq.now.toISOString(), coverage: "PARTIAL", nextCursor: null } };
    return logs(hq, row, query);
  } });
async function logs(hq, row, query) {
  const limit = query.limit || 25;
  const { encodeCursor, decodeCursor } = require("../../../shared/hq/pagination");
  const binding = { actor: hq.actor, route: `${hq.op.id}:${row.id}`, filters: {}, sort: "recordedAt" };
  const at = query.cursor ? decodeCursor(binding, query.cursor, { now: hq.now.getTime(), env: hq.deps.env }) : null;
  const rows = await hq.db.hqWorkLog.findMany({ where: { workId: row.id, ...(at ? { OR: [{ recordedAt: { gt: new Date(at[0]) } }, { recordedAt: new Date(at[0]), id: { gt: at[1] } }] } : {}) }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }], take: limit + 1 });
  const page = rows.slice(0, limit);
  const people = await names(hq.db, page.flatMap((l) => [l.actorId, l.toPersonId, l.fromPersonId]));
  const last = page[page.length - 1];
  return { items: page.map((l) => ({ ...resources.project(resources.get("WORK_LOG"), l), actorName: people.get(l.actorId) || null, toName: people.get(l.toPersonId) || null, fromName: people.get(l.fromPersonId) || null })), meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: rows.length > limit ? encodeCursor(binding, [last.recordedAt.toISOString(), last.id], { now: hq.now.getTime(), env: hq.deps.env }) : null } };
}

// --- Details ------------------------------------------------------------------
op("POST", "/work/{id}/children", "work.create", { summary: "Create child work", resource: "WORK", body: createBody,
  async run(hq, { body }, row) {
    if (!service.OPEN.includes(row.state)) throw hqError("INVALID_TRANSITION", "The parent work is closed");
    if (row.unitId && body.unitId && body.unitId !== row.unitId) {
      const unit = await hq.must("UNIT", body.unitId, { field: "unitId" });
      if (unit.parentId !== row.unitId) throw hqError("INVALID_SCOPE", "Child work stays inside the parent scope", { field: "unitId" });
    }
    return createWork(hq, { ...body, unitId: body.unitId || row.unitId || undefined }, row);
  } });
op("POST", "/work/{id}/dependencies", "work.edit", { summary: "Add a dependency", resource: "WORK", body: { prerequisiteId: t.id, relation: z.enum(["BLOCKS", "RELATES"]) },
  async run(hq, { body }, row) {
    if (!service.OPEN.includes(row.state)) throw hqError("INVALID_TRANSITION");
    const other = await hq.load("WORK", body.prerequisiteId, { action: "work.read" });
    if (other.id === row.id) throw hqError("INVALID_SCOPE", "Work cannot depend on itself", { field: "prerequisiteId" });
    await hq.lockEntity("work-graph");
    await assertNoCycle(hq, "WORK_EDGE", other.id, row.id);
    if (await hq.db.hqWorkEdge.findFirst({ where: { workId: row.id, prerequisiteId: other.id, removedAt: null } })) throw hqError("CONFLICTING_TERM", "This dependency already exists");
    const edge = await hq.create("WORK_EDGE", { workId: row.id, prerequisiteId: other.id, relation: body.relation });
    await hq.save("WORK", row, { priority: row.priority });
    return { type: "WORK", id: row.id, created: true, extra: { edgeId: edge.id } };
  } });
op("DELETE", "/work/{id}/dependencies/{edgeId}", "work.edit", { summary: "Remove a dependency", resource: "WORK",
  async run(hq, { params }, row) {
    const edge = await hq.db.hqWorkEdge.findFirst({ where: { id: params.edgeId, workId: row.id, entityId: hq.entityId, removedAt: null } });
    if (!edge) throw notFound();
    await hq.save("WORK_EDGE", edge, { removedAt: hq.now, removedBy: hq.me });
    await hq.save("WORK", row, { priority: row.priority });
    await service.log(hq, row, "EDIT", { body: "Dependency removed", detail: { edgeId: edge.id, prerequisiteId: edge.prerequisiteId } });
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/checklist", "work.edit", { summary: "Add a checklist item", resource: "WORK", body: { label: t.label(200), required: t.bool, order: t.int(1, 200) },
  async run(hq, { body }, row) {
    if (!service.OPEN.includes(row.state) || row.state === "IN_REVIEW") throw hqError("INVALID_TRANSITION");
    if (await hq.db.hqChecklistItem.findFirst({ where: { workId: row.id, order: body.order } })) throw hqError("CONFLICTING_TERM", "That position is already used", { field: "order" });
    const item = await hq.create("CHECKLIST_ITEM", { workId: row.id, ...body });
    await hq.save("WORK", row, { checklistVersion: row.checklistVersion + 1 });
    return { type: "WORK", id: row.id, created: true, extra: { itemId: item.id } };
  } });
op("PATCH", "/work/{id}/checklist/{itemId}", "work.perform", { summary: "Tick or untick an item", resource: "WORK", body: { complete: t.bool },
  async run(hq, { params, body }, row) {
    owned(hq, row);
    if (!["ACCEPTED", "IN_PROGRESS"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    const item = await hq.db.hqChecklistItem.findFirst({ where: { id: params.itemId, workId: row.id } });
    if (!item) throw notFound();
    await hq.save("CHECKLIST_ITEM", item, { completedAt: body.complete ? hq.now : null, completedBy: body.complete ? hq.me : null });
    await hq.save("WORK", row, { priority: row.priority });
    return { type: "WORK", id: row.id };
  } });
op("POST", "/work/{id}/comments", "work.comment", { match: false, summary: "Add an immutable comment", resource: "WORK", body: { text: t.text(4000, 1), mentionIds: t.ids.optional(), evidenceIds: t.ids.optional() },
  async run(hq, { body }, row) {
    await approvals.requireClean(hq, body.evidenceIds, { owner: hq.me });
    const dims = resources.get("WORK").dims;
    for (const personId of body.mentionIds || []) { // a mention never grants or leaks access
      const other = await approvals.personPolicy(hq, personId);
      const may = [row.ownerId, row.reviewerId].includes(personId) || other?.policy.match("work.read", dims, row);
      if (!may) throw hqError("INVALID_SCOPE", "You can mention only people who can already see this work", { field: "mentionIds" });
    }
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "WORK", id: row.id, version: row.version, purpose: "COMMENT" });
    const entry = await service.log(hq, row, "COMMENT", { body: body.text, mentionIds: body.mentionIds || [], proofIds: body.evidenceIds || [] });
    service.notify(hq, row, "work.commented", "There is a new comment on your work", [row.ownerId, row.reviewerId, ...(body.mentionIds || [])]);
    return { type: "WORK_LOG", id: entry.id, created: true, departmentId: row.departmentId, extra: { workId: row.id } };
  } });
op("POST", "/work/{id}/time", "work.time", { match: false, summary: "Record your time", resource: "WORK", body: { startAt: t.time, endAt: t.time, note: t.text(500).optional(), supersedesId: t.id.optional() },
  async run(hq, { body }, row) {
    owned(hq, row);
    if (body.endAt <= body.startAt || body.endAt > hq.now || body.endAt - body.startAt > 24 * 3_600_000) throw hqError("INVALID_INPUT", "Use a past period of up to 24 hours", { field: "endAt" });
    await hq.lockEntity("time", hq.me);
    const superseded = (await hq.db.hqWorkLog.findMany({ where: { actorId: hq.me, kind: "TIME", supersedesId: { not: null } }, select: { supersedesId: true } })).map((l) => l.supersedesId);
    if (body.supersedesId) {
      const old = await hq.db.hqWorkLog.findFirst({ where: { id: body.supersedesId, workId: row.id, actorId: hq.me, kind: "TIME" } });
      if (!old || superseded.includes(old.id)) throw hqError("INVALID_SCOPE", "That entry is not yours or was already corrected", { field: "supersedesId" });
      superseded.push(old.id);
    }
    if (await hq.db.hqWorkLog.findFirst({ where: { actorId: hq.me, kind: "TIME", id: { notIn: superseded }, startAt: { lt: body.endAt }, endAt: { gt: body.startAt } } })) throw hqError("CONFLICTING_TERM", "This overlaps time you already recorded");
    const entry = await service.log(hq, row, "TIME", { body: body.note || null, startAt: body.startAt, endAt: body.endAt, minutes: Math.round((body.endAt - body.startAt) / 60_000), supersedesId: body.supersedesId || null });
    return { type: "WORK_LOG", id: entry.id, created: true, departmentId: row.departmentId, extra: { workId: row.id, payrollEffect: false } };
  } });

// --- Schedules ----------------------------------------------------------------------
op("GET", "/schedules", "schedule.read", { summary: "Recurring work", list: true, query: { mine: t.flag.optional(), state: z.enum(["ACTIVE", "PAUSED", "ENDED"]).optional() }, run: (hq, { query }) => hq.list("SCHEDULE", { query, where: { ...(query.mine ? { ownerId: hq.me } : {}), ...(query.state ? { state: query.state } : {}) } }) });
op("POST", "/schedules", "schedule.manage", { summary: "Create recurring work", body: { templateRef: z.strictObject({ title: t.label(200), description: t.description.optional(), assigneeId: t.id, reviewerId: t.id.optional(), priority: PRIORITY, unitId: t.id.optional(), dueInMinutes: t.int(15, 60 * 24 * 90), checklist: z.array(z.strictObject({ label: t.label(200), required: t.bool })).max(50).optional() }), zone: t.zone, frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]), interval: t.int(1, 52), localTime: t.localTime, startsAt: t.time, stopAt: t.time.optional(), weekday: t.int(0, 6).optional(), monthDay: t.int(1, 31).optional() },
  async run(hq, { body }) {
    const template = body.templateRef;
    const place = await service.placement(hq, { unitId: template.unitId, assigneeId: template.assigneeId });
    hq.require("schedule.manage", { type: "SCHEDULE", ...place, ownerId: null });
    hq.require("work.create", { type: "WORK", ...place, ownerId: null });
    const { requireStaff } = require("../people");
    await requireStaff(hq, { personId: template.assigneeId, ...place, field: "templateRef.assigneeId" });
    if (template.reviewerId === template.assigneeId) throw hqError("CONFLICT_OF_DUTY", "The reviewer must be a different person", { field: "templateRef.reviewerId" });
    if (body.stopAt && body.stopAt <= body.startsAt) throw hqError("INVALID_INPUT", "stopAt must be after startsAt", { field: "stopAt" });
    const local = localDate(body.startsAt, body.zone);
    const schedule = { zone: body.zone, frequency: body.frequency, interval: body.interval, localTime: body.localTime, startsAt: body.startsAt, stopAt: body.stopAt || null, weekday: body.frequency === "WEEKLY" ? body.weekday ?? new Date(`${local}T00:00:00Z`).getUTCDay() : null, monthDay: body.frequency === "MONTHLY" ? body.monthDay ?? Number(local.slice(8)) : null };
    const next = nextOccurrence(schedule, new Date(Math.max(hq.now, body.startsAt) - 1));
    if (!next) throw hqError("INVALID_INPUT", "This schedule never occurs", { field: "stopAt" });
    const row = await hq.create("SCHEDULE", { ...place, ownerId: hq.me, ...schedule, nextAt: next.at, template: plain(template) });
    return { type: "SCHEDULE", id: row.id, created: true, departmentId: place.departmentId };
  } });
op("POST", "/schedules/{id}/state", "schedule.manage", { summary: "Pause, resume or end", resource: "SCHEDULE", body: { state: z.enum(["PAUSE", "RESUME", "END"]), reason: t.reason },
  async run(hq, { body }, row) {
    const from = { PAUSE: ["ACTIVE"], RESUME: ["PAUSED"], END: ["ACTIVE", "PAUSED"] }[body.state];
    if (!from.includes(row.state)) throw hqError("INVALID_TRANSITION");
    // Occurrences missed while paused are skipped, never created in a burst.
    const next = body.state === "RESUME" ? nextOccurrence(row, hq.now) : null;
    await hq.save("SCHEDULE", row, { state: body.state === "PAUSE" ? "PAUSED" : body.state === "RESUME" && next ? "ACTIVE" : "ENDED", nextAt: body.state === "RESUME" ? next?.at || null : body.state === "END" ? null : undefined, stateReason: body.reason });
    return { type: "SCHEDULE", id: row.id };
  } });

module.exports = {};
