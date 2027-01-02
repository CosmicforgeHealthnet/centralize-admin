"use strict";

// Execution lifecycle. One row per approved version and destination; a repeat
// attempt reuses the same effect reference, and UNKNOWN is only ever resolved
// by reading the owner, never by sending again.

const { hqError } = require("../../../shared/hq/request-errors");
const approvals = require("./approvals");
const { HANDLERS } = require("./handlers");

async function summarize(hq, request) {
  const rows = await hq.db.hqExecution.findMany({ where: { requestVersionId: request.currentVersionId } });
  const states = new Set(rows.map((r) => r.state));
  const status = !rows.length ? request.status
    : states.size === 1 && states.has("SUCCEEDED") ? "SUCCEEDED"
      : states.has("UNKNOWN") && states.size === 1 ? "UNKNOWN"
        : states.has("CLAIMED") || states.has("DISPATCHED") ? "EXECUTING"
          : states.size === 1 && states.has("FAILED") ? "FAILED"
            : states.size === 1 ? "CANCELLED" : "PARTIAL";
  return status === request.status ? request : hq.save("REQUEST", request, { status });
}

const destinationOf = (type) => (type.handlerKey === "HQ_ACCESS" ? "HQ_ACCESS" : type.handlerKey);

async function runHandler(hq, { execution, request, version, type }) {
  const handler = HANDLERS[type.handlerKey];
  const base = { aggregateType: "EXECUTION", aggregateId: execution.id, aggregateVersion: execution.version + 1, payload: { requestId: request.id, executionId: execution.id, recipients: [request.requesterId], resource: { type: "REQUEST", id: request.id } } };
  if (handler.readiness === "OWNER_MANAGED") {
    const fields = version.normalizedPayload.fields || {};
    const link = await handler.link(hq, { request, fields, version });
    if (!link) return hq.save("EXECUTION", execution, { state: "DISPATCHED", safeStatus: { ownerStatus: "AWAITING_OWNER_ACCEPTANCE", owner: handler.owner } });
    const existing = await hq.db.hqOwnerLink.findUnique({ where: { domain_externalRef: link } });
    if (existing && existing.requestVersionId !== version.id) throw hqError("CONFLICTING_TERM", "That owner record is already linked to another request");
    const observed = await handler.read(hq, link);
    if (!existing) await hq.create("OWNER_LINK", { ...link, requestVersionId: version.id, ...observed, lastReadbackAt: hq.now, safeStatus: { ownerStatus: observed.ownerStatus } });
    return applyOutcome(hq, execution, { ...observed, externalRef: link.externalRef }, base);
  }
  const result = await handler.execute(hq, { request, version, execution });
  if (result.stale) return { stale: true };
  if (result.scheduleAt) {
    const accepted = await hq.accept("SCHEDULED_CHANGE", { type: "EXECUTION", id: execution.id, effectRef: execution.effectRef, departmentId: request.destinationDepartmentId, event: "execution.dispatch", payload: { executionId: execution.id }, nextAt: result.scheduleAt });
    return { accepted };
  }
  const saved = await hq.save("EXECUTION", execution, { state: result.state, resultType: result.resultType || null, resultId: result.resultId || null, confirmedAt: hq.now });
  hq.emit("execution.confirmed", { ...base, payload: { ...base.payload, title: "Your approved request was applied" } });
  return saved;
}

async function applyOutcome(hq, execution, observed, base) {
  const state = observed.outcome === "PENDING" ? "DISPATCHED" : observed.outcome;
  const saved = await hq.save("EXECUTION", execution, {
    state, externalRef: observed.externalRef || execution.externalRef, lastReadbackAt: hq.now, safeStatus: { ownerStatus: observed.ownerStatus },
    confirmedAt: state === "SUCCEEDED" ? hq.now : null, failureCode: state === "FAILED" ? `OWNER_${observed.ownerStatus}` : null, provenNonexecution: ["FAILED", "CANCELLED"].includes(state),
  });
  if (state === "UNKNOWN") hq.emit("execution.unknown", { ...base, payload: { ...base.payload, title: "An outcome needs checking with its owner" } });
  if (state === "SUCCEEDED") hq.emit("execution.confirmed", { ...base, payload: { ...base.payload, title: "The owner confirmed your request" } });
  return saved;
}

async function start(hq, request, { approvedVersionId, destinationKeys }) {
  if (!["APPROVED", "EXECUTING", "PARTIAL"].includes(request.status) || request.currentVersionId !== approvedVersionId) throw hqError("INVALID_TRANSITION", "Only the current approved version can be executed");
  const version = await hq.db.hqRequestVersion.findUnique({ where: { id: approvedVersionId } });
  const type = await hq.db.hqRequestType.findUnique({ where: { id: request.typeVersionId } });
  const handler = HANDLERS[type.handlerKey];
  if (!handler || type.availability === "INTAKE_ONLY" || handler.readiness === "INTAKE_ONLY") throw hqError("ROUTE_UNAVAILABLE", "HQ records this decision only. Close the request with the next owner");
  const allowed = destinationOf(type);
  if (destinationKeys.some((k) => k !== allowed)) throw hqError("INVALID_SCOPE", "That destination was not approved", { field: "destinationKeys" });
  const voters = await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id }, select: { personId: true } });
  if (voters.some((v) => v.personId === hq.me)) throw hqError("CONFLICT_OF_DUTY");
  if (!hq.due && await hq.db.hqExecution.findFirst({ where: { requestVersionId: version.id, destinationKey: allowed } })) throw hqError("INVALID_TRANSITION", "This destination was already started");
  const problem = await approvals.revalidate(hq, { request, version });
  const review = async (reason) => ({ type: "REQUEST", id: (await hq.save("REQUEST", request, { status: "REVIEW_REQUIRED", blockedReason: reason })).id, extra: { applied: false, reason } });
  if (problem) return review(problem);
  const execution = hq.due || await hq.create("EXECUTION", { requestVersionId: version.id, requestId: request.id, destinationKey: allowed, handler: type.handlerKey, effectRef: `${version.id}:${allowed}`, executorId: hq.me, departmentId: request.destinationDepartmentId });
  const outcome = await runHandler(hq, { execution, request, version, type });
  if (outcome.stale) {
    await hq.save("EXECUTION", execution, { state: "CANCELLED", failureCode: "TARGET_CHANGED", provenNonexecution: true });
    return review("TARGET_CHANGED");
  }
  const next = await summarize(hq, request);
  if (next.status === "SUCCEEDED") for (const r of await hq.db.hqReservation.findMany({ where: { requestVersionId: version.id, state: "RESERVED" } })) await hq.save("RESERVATION", r, { state: "CONSUMED" });
  if (outcome.accepted) return { type: "REQUEST", id: request.id, http: 202, extra: { ...outcome.accepted, executionId: execution.id } };
  return { type: "REQUEST", id: request.id, extra: { executions: [{ id: outcome.id, destinationKey: allowed, state: outcome.state, resultType: outcome.resultType, resultId: outcome.resultId }] } };
}

async function readback(hq, execution) {
  if (!["DISPATCHED", "UNKNOWN"].includes(execution.state)) throw hqError("INVALID_TRANSITION", "This outcome is already settled");
  const version = await hq.db.hqRequestVersion.findUnique({ where: { id: execution.requestVersionId } });
  const request = await hq.raw("REQUEST", execution.requestId, { lock: true });
  const handler = HANDLERS[execution.handler];
  if (!handler.read) throw hqError("SOURCE_UNAVAILABLE", "This owner does not publish a status");
  let link = await hq.db.hqOwnerLink.findFirst({ where: { requestVersionId: version.id } });
  const base = { aggregateType: "EXECUTION", aggregateId: execution.id, aggregateVersion: execution.version + 1, payload: { requestId: request.id, executionId: execution.id, recipients: [request.requesterId], resource: { type: "REQUEST", id: request.id } } };
  if (!link) {
    const found = await handler.link(hq, { request, fields: version.normalizedPayload.fields || {}, version });
    if (!found) return hq.save("EXECUTION", execution, { lastReadbackAt: hq.now });
    link = await hq.create("OWNER_LINK", { ...found, requestVersionId: version.id, ownerStatus: "LINKED" });
  }
  const observed = await handler.read(hq, link);
  await hq.save("OWNER_LINK", link, { ...observed, lastReadbackAt: hq.now, safeStatus: { ownerStatus: observed.ownerStatus } });
  const saved = await applyOutcome(hq, execution, { ...observed, externalRef: link.externalRef }, base);
  await summarize(hq, request);
  return saved;
}

module.exports = { start, readback, summarize, runHandler };
