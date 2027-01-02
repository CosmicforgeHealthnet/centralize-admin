"use strict";

// The one write path. State, version, immutable audit entry, domain events
// and the idempotency receipt commit together or not at all.

const crypto = require("node:crypto");
const { hqError } = require("./request-errors");
const { digest, plain } = require("./values");
const { HqContext } = require("./context");
const { resolveActor } = require("../auth/hq-actor");
const { policyFor } = require("../auth/hq-policy");
const resources = require("./resources");

const RECEIPT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TX = { maxWait: 10_000, timeout: 20_000 };
const TRANSIENT = new Set(["P2034", "40001", "40P01"]);
const isTransient = (error) => TRANSIENT.has(error?.code) || TRANSIENT.has(error?.meta?.code) || TRANSIENT.has(error?.cause?.originalCode) || TRANSIENT.has(error?.meta?.driverAdapterError?.cause?.originalCode);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function transact(prisma, work, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, TX);
    } catch (error) {
      if (!isTransient(error) || attempt >= attempts) throw error;
      await pause(20 * attempt + Math.floor(Math.random() * 40));
    }
  }
}

function auditRow(hq, { decision, resourceType, resourceId, departmentId, reasonCode, action }) {
  return {
    entityId: hq.actor?.entityId || null, eventId: crypto.randomUUID(), actorKind: hq.system ? "SYSTEM" : "PERSON", actorId: hq.actor?.personId || null,
    representedOfficeId: hq.actor?.assignment?.officeId || null, assignmentId: hq.actor?.assignment?.id || null, decision,
    action: action || hq.op?.action || "system", resourceType: resourceType || null, resourceId: resourceId ? String(resourceId) : null, departmentId: departmentId || null,
    grantId: hq.used?.grantId || null, ruleVersion: hq.used?.rule || null, reasonCode: reasonCode || null, correlationId: hq.correlationId || null,
    redactedDiff: Object.keys(hq.diff || {}).length ? plain(hq.diff) : undefined, recordedAt: hq.now,
  };
}

async function presentResult(hq, { type, id, status, extra }) {
  if (!type) return { ...(extra || {}) };
  const resource = resources.get(type);
  const row = await hq.raw(type, id, { include: resource.include });
  if (!row) return { id, ...(extra || {}) };
  const readable = hq.policy.match(resource.readAction, resource.dims, row);
  const body = readable ? await hq.present(type, row) : { id: row.id, version: row.version, status: row[resource.status] ?? status ?? null, permittedActions: [] };
  return { ...body, ...(extra || {}) };
}

// request: { params, query, body, ifMatch, idempotencyKey, routeTarget }
async function runCommand({ prisma, op, identity, request, deps, correlationId }) {
  const bodyDigest = digest({ method: op.method, target: request.routeTarget, entity: identity.entityId || null, assignment: identity.assignmentId || null, version: request.ifMatch ?? null, body: request.body ?? null });
  return transact(prisma, async (tx) => {
    const open = async () => {
      const at = await deps.now(tx);
      const who = await resolveActor(tx, { ...identity, now: at });
      const context = new HqContext({ db: tx, op, actor: who, policy: await policyFor(tx, who, deps), now: at, correlationId, deps });
      context.request = request;
      if (!context.policy.has(op.action)) throw hqError("SCOPE_DENIED");
      return context;
    };
    const hq = await open();
    const { now, actor, policy } = hq;

    const scope = { entityId: actor.entityId, actorId: actor.personId, method: op.method, routeTarget: request.routeTarget, key: request.idempotencyKey };
    const claimed = await tx.$queryRaw`INSERT INTO "hq_receipts" ("id","entity_id","actor_id","method","route_target","key","digest","status","created_at","expires_at")
      VALUES (${crypto.randomUUID()}::uuid, ${actor.entityId}::uuid, ${actor.personId}::uuid, ${op.method}, ${request.routeTarget}, ${request.idempotencyKey}, ${bodyDigest}, 'CLAIMED', ${now}, ${new Date(now.getTime() + RECEIPT_TTL_MS)})
      ON CONFLICT ("entity_id","actor_id","method","route_target","key") DO NOTHING RETURNING "id"`;
    if (!claimed.length) {
      const receipt = await tx.hqReceipt.findFirst({ where: scope });
      if (!receipt || receipt.digest !== bodyDigest) throw hqError("DUPLICATE_KEY_BODY");
      // The twin may have waited here for the first to commit. Its own clock and
      // authority are older than the result it returns, so both are read again.
      const later = await open();
      const data = { ...(await presentResult(later, { type: receipt.responseType, id: receipt.responseId, extra: receipt.extra })), ...(op.reveal ? await op.reveal(later, receipt.responseId) : {}) };
      return { httpStatus: receipt.httpStatus, data, replayed: true, type: receipt.responseType, id: receipt.responseId, version: receipt.responseVersion };
    }

    const input = { params: request.params, query: request.query, body: request.body };
    let row = null;
    if (op.resource && op.subject !== false && request.params.id) {
      row = await hq.load(op.resource, request.params.id, { action: op.action, lock: true });
      if (op.match) assertVersion(request, row);
    }
    hq.subject = row;
    const controlled = !hq.approved && (typeof op.controlled === "function" ? await op.controlled(hq, input, row) : op.controlled);
    let result;
    if (controlled) {
      if (op.check) await op.check(hq, input, row);
      result = await deps.openControlled(hq, { op, input, row });
    } else {
      result = await op.run(hq, input, row);
    }
    result = result || {};
    const httpStatus = result.http || (result.created ? 201 : 200);
    const data = await presentResult(hq, { ...result, extra: result.extra ? plain(result.extra) : undefined });
    if (op.reveal && !controlled) Object.assign(data, await op.reveal(hq, result.id)); // never stored in the receipt
    await tx.hqReceipt.updateMany({ where: scope, data: { status: "COMMITTED", responseType: result.type || null, responseId: result.id || null, responseVersion: data.version ?? null, httpStatus, extra: result.extra ? plain(result.extra) : undefined, effectRef: result.effectRef || null } });
    await tx.hqAuditEntry.create({ data: auditRow(hq, { decision: "ALLOW", resourceType: result.type || op.resource, resourceId: result.id || row?.id, departmentId: result.departmentId || row?.departmentId, reasonCode: controlled ? "REVIEW_OPENED" : null }) });
    if (hq.events.length) await tx.hqOutbox.createMany({ data: hq.events });
    return { httpStatus, data, type: result.type, id: result.id, version: data.version, after: hq.after };
  });
}

function assertVersion(request, row) {
  if (request.ifMatch === null || request.ifMatch === undefined) throw hqError("PRECONDITION_REQUIRED");
  if (row.version !== request.ifMatch) throw hqError("STALE_VERSION");
}

// System work (worker, scripts): same durability rules, no human actor.
async function runSystem({ prisma, deps, work, ...rest }) {
  return transact(prisma, async (tx) => systemWork(tx, { ...rest, deps, now: await deps.now(tx), work }));
}

// The same, inside a transaction the caller already holds.
async function systemWork(tx, { deps, now, action, entityId = null, correlationId = null, work }) {
  const hq = new HqContext({ db: tx, op: { id: `system:${action}`, action }, actor: entityId ? { entityId, personId: null } : null, policy: null, now, correlationId, deps, system: true });
  const result = await work(hq);
  if (Object.keys(hq.diff).length || result?.audit) await tx.hqAuditEntry.create({ data: auditRow(hq, { decision: "ALLOW", ...(result?.audit || {}) }) });
  if (hq.events.length) await tx.hqOutbox.createMany({ data: hq.events });
  return result;
}

module.exports = { runCommand, runSystem, systemWork, transact, auditRow, assertVersion };
