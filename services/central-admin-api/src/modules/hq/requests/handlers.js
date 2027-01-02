"use strict";

// Owner handlers. Each declares who owns the outcome and how it is read back.
// No handler accepts an arbitrary destination, and an external owner's result
// is never inferred from an HQ approval.

const { hqError } = require("../../../shared/hq/request-errors");
const registry = require("../registry");
const { accountOf } = require("../people");

const planning = { readiness: "INTAKE_ONLY", owner: "HQ records the planning decision. Execution belongs to a later phase or the named owner." };

const HANDLERS = {
  HQ_PLANNING: planning,
  HQ_CONTROLLED: {
    readiness: "ENABLED", owner: "HQ",
    async execute(hq, { request, version }) {
      const fields = version.normalizedPayload.fields;
      const op = registry.find(fields.operation);
      if (!op) throw hqError("ROUTE_UNAVAILABLE", "Apply this approval from its own action and reference this version");
      if (!hq.policy.has(op.action)) throw hqError("SCOPE_DENIED");
      const params = op.params.parse(fields.params || {});
      const body = op.body.parse(fields.input || {});
      const row = op.resource && op.subject !== false && params.id ? await hq.load(op.resource, params.id, { action: op.action, lock: true }) : null;
      if (row && version.targetRevision !== row.version) return { stale: true };
      const input = { params, body, query: {} };
      const effectiveAt = op.effectiveAt?.(input);
      if (effectiveAt && effectiveAt > hq.now && !hq.due) return { scheduleAt: effectiveAt };
      const child = hq.as(op, { requestVersionId: version.id, requestId: request.id });
      child.subject = row;
      child.used = hq.used;
      if (op.check) await op.check(child, input, row);
      const result = await op.run(child, input, row);
      return { state: "SUCCEEDED", resultType: result.type || null, resultId: result.id || null, extra: result.extra };
    },
  },
  HQ_ACCESS: {
    readiness: "ENABLED", owner: "HQ",
    async execute(hq, { request, version }) {
      const access = require("../access/grants");
      const issued = await access.issueFromRequest(hq, { request, version });
      return { state: "SUCCEEDED", resultType: issued.type, resultId: issued.id };
    },
  },
  HQ_APPEAL: {
    readiness: "ENABLED", owner: "HQ",
    // An upheld appeal records the finding; a new access request follows it.
    async execute() { return { state: "SUCCEEDED" }; },
  },
  // HR keeps its own authoritative decision and balance. HQ links to it.
  HR_LEAVE: {
    readiness: "OWNER_MANAGED", owner: "HR leave",
    async link(hq, { request, fields }) {
      if (!fields.leaveRequestId) return null;
      const accountId = await accountOf(hq.db, request.beneficiaryId || request.requesterId);
      const leave = await hq.db.leaveRequest.findFirst({ where: { id: fields.leaveRequestId, adminUserId: accountId } });
      if (!leave) throw hqError("INVALID_SCOPE", "That leave record does not belong to this employee", { field: "leaveRequestId" });
      return { domain: "HR_LEAVE", externalRef: leave.id };
    },
    async read(hq, link) {
      const leave = await hq.db.leaveRequest.findUnique({ where: { id: link.externalRef }, select: { status: true, updatedAt: true, startDate: true, resumptionDate: true } });
      if (!leave) return { ownerStatus: "MISSING", outcome: "UNKNOWN" };
      return { ownerStatus: leave.status, outcome: { APPROVED: "SUCCEEDED", REJECTED: "FAILED" }[leave.status] || "PENDING", sourceUpdatedAt: leave.updatedAt };
    },
  },
  MARKETING_PUBLICATION: {
    readiness: "OWNER_MANAGED", owner: "Marketing review",
    async link(hq, { fields }) {
      if (!fields.socialPostId) return null;
      const post = await hq.db.socialPost.findUnique({ where: { id: fields.socialPostId }, select: { id: true, currentVersion: true } });
      if (!post) throw hqError("INVALID_SCOPE", "That publication was not found", { field: "socialPostId" });
      if (fields.contentVersion && post.currentVersion !== fields.contentVersion) throw hqError("POLICY_CHANGED", "The publication content changed after it was approved");
      return { domain: "MARKETING_POST", externalRef: post.id };
    },
    async read(hq, link) {
      const post = await hq.db.socialPost.findUnique({ where: { id: link.externalRef }, select: { status: true, updatedAt: true } });
      if (!post) return { ownerStatus: "MISSING", outcome: "UNKNOWN" };
      const outcome = { PUBLISHED: "SUCCEEDED", FAILED: "FAILED", REJECTED: "FAILED", CANCELLED: "CANCELLED" }[post.status] || (/UNVERIFIED|PARTIALLY/.test(post.status) ? "UNKNOWN" : "PENDING");
      return { ownerStatus: post.status, outcome, sourceUpdatedAt: post.updatedAt };
    },
  },
  // Dispatch stays in the product action service: its own grants, reviewer,
  // requester execution and fresh MFA all still apply there.
  PRODUCT_ACTION: {
    readiness: "OWNER_MANAGED", owner: "Product action requests",
    async link(hq, { fields, request }) {
      if (!fields.productActionRequestId) return null;
      const row = await hq.db.productActionRequest.findUnique({ where: { id: fields.productActionRequestId } });
      const accountId = await accountOf(hq.db, request.requesterId);
      if (!row || row.requesterId !== accountId) throw hqError("INVALID_SCOPE", "That product request was not found", { field: "productActionRequestId" });
      if (row.productId !== fields.productKey || row.capabilityId !== fields.capability || (fields.operationDigest && !row.commandDigest.endsWith(fields.operationDigest))) throw hqError("INVALID_SCOPE", "The product request does not match the approved product, capability or digest");
      return { domain: "PRODUCT_ACTION", externalRef: row.id };
    },
    async read(hq, link) {
      const row = await hq.db.productActionRequest.findUnique({ where: { id: link.externalRef }, select: { status: true, updatedAt: true, expiresAt: true } });
      if (!row) return { ownerStatus: "MISSING", outcome: "UNKNOWN" };
      const outcome = { SUCCEEDED: "SUCCEEDED", FAILED: "FAILED", REJECTED: "FAILED", CANCELLED: "CANCELLED", EXECUTING: "UNKNOWN", UNKNOWN: "UNKNOWN" }[row.status] || "PENDING";
      return { ownerStatus: row.status, outcome, sourceUpdatedAt: row.updatedAt };
    },
  },
};

module.exports = { HANDLERS };
