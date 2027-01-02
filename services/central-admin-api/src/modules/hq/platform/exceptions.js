"use strict";

// Operational exceptions: one open case per fingerprint. A repeat updates the
// same case; a repeat after resolution reopens it with its history intact.

const { digest } = require("../../../shared/hq/values");

const RANK = { INFO: 0, WARNING: 1, HIGH: 2, CRITICAL: 3 };
const DUE_HOURS = { INFO: 168, WARNING: 48, HIGH: 8, CRITICAL: 1 };

// Somebody always owns an issue: a person who may manage it, else one who can
// see it and appoint somebody. Authority of that place comes before group-wide.
async function operator(hq, target) {
  const { holders } = require("../people");
  for (const action of ["exception.manage", "exception.read"]) {
    const people = await holders(hq, action, { type: "EXCEPTION", ...target });
    const near = people.length > 1 && await hq.db.hqGrant.findFirst({ where: { personId: { in: people }, entityId: hq.entityId, revokedAt: null, scopeRef: { relation: { not: "GROUP" } }, roleVersionRef: { roleActionRoleVersionIdList: { some: { actionKey: action, effect: "ALLOW" } } } }, orderBy: { startsAt: "asc" }, select: { personId: true } });
    if (people.length) return near?.personId || people[0];
  }
  return null;
}

// A fault of the platform belongs to no company, and a case without one would
// be invisible to everybody. Each root company that is served gets its own.
async function raiseShared(hq, issue) {
  const { cohort } = hq.deps.config;
  const roots = await hq.db.hqEntity.findMany({ where: { parentId: null, state: "ACTIVE", ...(cohort.length ? { id: { in: cohort } } : {}) }, select: { id: true } });
  for (const { id } of roots) await raise(Object.create(hq, { actor: { value: { entityId: id, personId: null } } }), { ...issue, entityId: id });
  if (!roots.length) hq.deps.logger?.error?.("[HQ] an operational issue has no company to own it", { kind: issue.kind, resourceId: issue.resourceId });
  return null;
}

async function raise(hq, issue) {
  const entityId = issue.entityId === undefined ? hq.actor?.entityId || null : issue.entityId;
  if (!entityId) return raiseShared(hq, issue);
  return record(hq, { ...issue, entityId });
}

async function record(hq, { kind, severity = "WARNING", title, departmentId = null, resourceType = null, resourceId = null, ownerId = null, fingerprint, entityId, reason = null }) {
  const key = digest(fingerprint || { kind, resourceType, resourceId });
  await hq.db.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text", `hq:exception:${entityId}:${key}`);
  const existing = await hq.db.hqExceptionCase.findFirst({ where: { fingerprint: key, entityId }, orderBy: { firstSeen: "desc" } });
  const event = (exceptionId, name, extra = {}) => hq.db.hqExceptionEvent.create({ data: { exceptionId, event: name, reason, severity, actorId: hq.actor?.personId || null, ...extra } });
  const caseOwner = ownerId || existing?.ownerId || await operator(hq, { departmentId });
  if (!existing) {
    const row = await hq.db.hqExceptionCase.create({ data: { entityId, departmentId, fingerprint: key, kind, title, severity, ownerId: caseOwner, resourceType, resourceId: resourceId && String(resourceId), firstSeen: hq.now, lastSeen: hq.now, dueAt: new Date(hq.now.getTime() + DUE_HOURS[severity] * 3_600_000) } });
    await event(row.id, "OPENED");
    hq.emit("exception.changed", { aggregateType: "EXCEPTION", aggregateId: row.id, entityId, payload: { exceptionId: row.id, severity, recipients: caseOwner ? [caseOwner] : [], title: "An operational issue needs attention", resource: { type: "EXCEPTION", id: row.id } } });
    return row;
  }
  const reopened = existing.state === "RESOLVED";
  const worse = RANK[severity] > RANK[existing.severity];
  const row = await hq.db.hqExceptionCase.update({ where: { id: existing.id }, data: { lastSeen: hq.now, occurrences: { increment: 1 }, version: { increment: 1 }, title, ownerId: existing.ownerId || caseOwner, ...(worse ? { severity } : {}), ...(reopened ? { state: "OPEN", resolutionRef: null, dueAt: new Date(hq.now.getTime() + DUE_HOURS[severity] * 3_600_000) } : {}) } });
  // Routine repeats only move the counters; the timeline records real changes.
  if (reopened || worse) {
    await event(row.id, reopened ? "REOPEN" : "RECURRED");
    hq.emit("exception.changed", { aggregateType: "EXCEPTION", aggregateId: row.id, aggregateVersion: row.version, entityId, payload: { exceptionId: row.id, severity, recipients: row.ownerId ? [row.ownerId] : [], title: "An operational issue came back or worsened", resource: { type: "EXCEPTION", id: row.id } } });
  }
  return row;
}

module.exports = { raise, DUE_HOURS, RANK };
