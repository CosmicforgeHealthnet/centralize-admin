"use strict";

// Durable event vocabulary. The payload carries IDs and safe labels only;
// consumers reload protected content under current authority.

const crypto = require("node:crypto");

const EVENTS = Object.freeze({
  "membership.changed": "projections", "membership.ended": "projections", "appointment.changed": "projections",
  "grant.issued": "projections", "grant.revoked": "projections", "role.published": "projections", "delegation.changed": "projections",
  "share.changed": "projections", "policy.changed": "projections", "security.contained": "projections", "security.restored": "projections",
  "work.assigned": "notices", "work.returned": "notices", "work.submitted": "notices", "work.completed": "notices", "work.cancelled": "notices",
  "work.commented": "notices", "work.overdue": "notices",
  "request.submitted": "notices", "step.ready": "notices", "decision.recorded": "notices", "request.superseded": "projections",
  "request.assigned": "notices", "request.late": "notices", "request.ended": "notices", "notice.email": "notices", "request.outcome": "notices", "execution.unknown": "notices", "execution.confirmed": "notices",
  "execution.dispatch": "executions",
  "evidence.scan.requested": "evidence", "export.requested": "exports", "announcement.due": "announcements",
  "obligation.due": "notices", "review.due": "notices", "health.changed": "projections", "exception.changed": "notices",
  "exit.step": "exits", "account.mail.offboard": "exits", "exit.step.failed": "projections", "ticket.changed": "notices", "custody.changed": "notices",
  "matter.changed": "notices", "filing.changed": "notices", "corporate.changed": "projections", "session.revoked": "notices",
  "schedule.skipped": "projections", "change.scheduled": "executions", "change.applied": "projections", "obligation.changed": "notices",
});

function eventRow(hq, type, { aggregateType, aggregateId, aggregateVersion = 1, payload = {}, nextAt, entityId, causationId } = {}) {
  const queue = EVENTS[type];
  if (!queue) throw new Error(`Unknown HQ event ${type}`);
  return {
    eventId: crypto.randomUUID(), type, queue, schemaVersion: 1,
    entityId: entityId === undefined ? hq.actor?.entityId ?? null : entityId,
    aggregateType, aggregateId: String(aggregateId), aggregateVersion,
    actorRef: hq.actor ? { personId: hq.actor.personId, assignmentId: hq.actor.assignment?.id || null } : { system: true },
    correlationId: hq.correlationId || null, causationId: causationId || null,
    occurredAt: hq.now, nextAt: nextAt || hq.now, payloadRef: payload,
  };
}

module.exports = { EVENTS, eventRow };
