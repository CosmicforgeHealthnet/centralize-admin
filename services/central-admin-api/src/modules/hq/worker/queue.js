"use strict";

// Durable event queue. A short claim commits before any handler runs; a
// handler's database effect, its deduplication row and its completion commit
// together, so a crash at any point replays to the same single effect.

const DELAYS_MIN = [1, 5, 15, 60, 240];
const LEASE_SECONDS = 120;
const QUEUES = ["executions", "exits", "projections", "evidence", "notices", "announcements", "exports"];

// Later events of one aggregate wait for an earlier one that is due, running
// or retrying. An event scheduled for the future never holds others back.
async function claim(prisma, { workerId, queues = QUEUES, limit = 10 }) {
  return prisma.$queryRaw`
    UPDATE "hq_outbox" SET "state" = 'LEASED', "worker_id" = ${workerId}, "attempt" = "attempt" + 1, "lease_until" = clock_timestamp() + make_interval(secs => ${LEASE_SECONDS}::int), "updated_at" = clock_timestamp()
    WHERE "id" IN (
      SELECT o."id" FROM "hq_outbox" o
      WHERE o."queue" = ANY(${queues}::text[])
        AND ((o."state" = 'PENDING' AND o."next_at" <= clock_timestamp()) OR (o."state" = 'LEASED' AND o."lease_until" < clock_timestamp()))
        AND NOT EXISTS (
          SELECT 1 FROM "hq_outbox" e WHERE e."aggregate_type" = o."aggregate_type" AND e."aggregate_id" = o."aggregate_id" AND e."queue" = o."queue" AND e."sequence" < o."sequence"
            AND (e."state" = 'LEASED' OR (e."state" = 'PENDING' AND (e."attempt" > 0 OR e."next_at" <= clock_timestamp()))))
      ORDER BY o."next_at", o."sequence" FOR UPDATE SKIP LOCKED LIMIT ${limit})
    RETURNING "id", "event_id" AS "eventId", "type", "queue", "entity_id" AS "entityId", "aggregate_type" AS "aggregateType", "aggregate_id" AS "aggregateId", "aggregate_version" AS "aggregateVersion",
      "correlation_id" AS "correlationId", "occurred_at" AS "occurredAt", "payload_ref" AS "payload", "attempt", "max_attempts" AS "maxAttempts", "worker_id" AS "workerId", "sequence"`;
}

const owned = (event) => ({ id: event.id, state: "LEASED", workerId: event.workerId, attempt: event.attempt });
const retryDelayMs = (attempt) => Math.round(DELAYS_MIN[Math.min(attempt, DELAYS_MIN.length) - 1] * 60_000 * (0.9 + Math.random() * 0.2));

async function finish(db, event, now, { state = "DONE", code = null } = {}) {
  return (await db.hqOutbox.updateMany({ where: owned(event), data: { state, finishedAt: now, leaseUntil: null, lastErrorCode: code } })).count === 1;
}
async function renew(prisma, event) {
  return (await prisma.$executeRaw`UPDATE "hq_outbox" SET "lease_until" = clock_timestamp() + make_interval(secs => ${LEASE_SECONDS}::int) WHERE "id" = ${event.id}::uuid AND "state" = 'LEASED' AND "worker_id" = ${event.workerId} AND "attempt" = ${event.attempt}`) === 1;
}

// True exactly once per event, consumer and effect, inside the caller's transaction.
async function once(db, { eventId, consumer, effectKey = "" }) {
  return (await db.hqInboxDedup.createMany({ data: [{ eventId, consumer, effectKey }], skipDuplicates: true })).count === 1;
}

module.exports = { claim, finish, renew, once, owned, retryDelayMs, QUEUES, DELAYS_MIN, LEASE_SECONDS };
