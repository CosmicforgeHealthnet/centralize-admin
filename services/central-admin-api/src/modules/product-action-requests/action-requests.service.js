"use strict";

// HQ product action requests (Karryam admin-bridge build plan, contract C2).
//
//   create   a staff member with EDIT on the product section asks to run one
//            typed operation-command.v1; the request stores the exact command
//            and its digest (same digest Product Integration Core computes).
//   approve  a different staff member who holds EDIT on that section and is a
//   reject   Team Lead / Manager of an owning department, or SUPER/EXECUTIVE
//            tier, decides with a recent MFA step-up (enforced by the route).
//   execute  the requester runs the approved command once, before the
//            approval expires (24 h at most), through the product gateway with
//            the `approval` and `sections` delegation claims. PIC and the
//            Product Admin check everything again; the owning service runs its
//            own process.
//
// Every step is audited. Single use is enforced atomically (APPROVED ->
// EXECUTING compare-and-set) and again by PIC (approval id nonce).

const ApiError = require("../../shared/utils/ApiError");
const { digestOf, DIGEST_PATTERN } = require("../product-gateway/command-digest");

const DAY_MS = 24 * 60 * 60 * 1000;
const PRODUCT_ID = /^[a-z][a-z0-9-]{1,31}$/;
const CAPABILITY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMAND_KEYS = ["command_id", "idempotency_key", "capability_id", "target", "params", "reason_code", "scope"];
const MAX_COMMAND_BYTES = 32 * 1024;
const LEADER_TIERS = Object.freeze(["SUPER", "EXECUTIVE"]);
const LEADER_ROLES = Object.freeze(["TEAM_LEAD", "MANAGER"]);
const STATUSES = Object.freeze(["PENDING", "APPROVED", "REJECTED", "CANCELLED", "EXECUTING", "EXECUTED", "EXECUTION_FAILED"]);

const fail = (status, code, message) => new ApiError(status, message, [{ code, retryable: status === 503 }]);

function cleanText(value, { min = 1, max = 1000, field }) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < min || text.length > max) throw fail(400, "VALIDATION_FAILED", `${field} must be ${min}-${max} characters`);
  return text;
}

function checkCommand(command, capabilityId) {
  if (!command || typeof command !== "object" || Array.isArray(command)) throw fail(400, "COMMAND_INVALID", "command must be an operation-command.v1 object");
  for (const key of COMMAND_KEYS) if (!(key in command)) throw fail(400, "COMMAND_INVALID", `command.${key} is required`);
  if (!UUID.test(String(command.command_id))) throw fail(400, "COMMAND_INVALID", "command.command_id must be a UUID");
  if (!CAPABILITY_ID.test(String(command.capability_id))) throw fail(400, "COMMAND_INVALID", "command.capability_id is invalid");
  if (capabilityId !== undefined && capabilityId !== command.capability_id) throw fail(400, "COMMAND_INVALID", "capability_id must match command.capability_id");
  let bytes;
  try { bytes = Buffer.byteLength(JSON.stringify(command)); digestOf(command); } catch { throw fail(400, "COMMAND_INVALID", "command must be plain JSON"); }
  if (bytes > MAX_COMMAND_BYTES) throw fail(400, "COMMAND_INVALID", "command is too large");
}

// Public view of a request (the command is shown in full: it is what the
// approver approves).
function view(row, now) {
  const expired = (row.status === "PENDING" && row.expiresAt.getTime() <= now) || (row.status === "APPROVED" && row.approvalExpiresAt && row.approvalExpiresAt.getTime() <= now);
  return {
    id: row.id, product_id: row.productId, module: row.module, section: row.section, capability_id: row.capabilityId,
    command: row.command, command_digest: row.commandDigest, reason: row.reason,
    approval_required: row.approvalRequired, risk: row.risk ?? null, contract_revision: row.contractRevision ?? null,
    status: expired ? "EXPIRED" : row.status, stored_status: row.status,
    requester_id: row.requesterId, approver_id: row.approverId ?? null, decision_note: row.decisionNote ?? null,
    decided_at: row.decidedAt ? row.decidedAt.toISOString() : null,
    approval_expires_at: row.approvalExpiresAt ? row.approvalExpiresAt.toISOString() : null,
    expires_at: row.expiresAt.toISOString(), executed_at: row.executedAt ? row.executedAt.toISOString() : null,
    execution_http_status: row.executionHttpStatus ?? null, execution_reason: row.executionReason ?? null, operation_id: row.operationId ?? null,
    created_at: row.createdAt.toISOString(),
  };
}

/**
 * deps:
 *   store       create and transition persist supplied audit entries alongside the request
 *   pic         { commandRequirement(req, productId, capabilityId), submitOperation(req, productId, command, claims), governanceFor(req, productId) }
 *   governance  (productId) -> { module, sections, owners(section) } | null
 *   access      { effectiveGrants(user, module), grantsAllow, departmentRole(user) }
 *   now         () => ms
 */
// The product's approval rule for this exact command (from PIC's
// command-requirements read of the ACTIVE contract). PER_ACTION: required
// exactly when command.params.body.action is one of approval_actions, or is
// missing / not a string (fails closed). Otherwise the capability-level
// hq_approval_required answer.
function approvalRequiredFor(result, command) {
  if (result.approval_mode === "PER_ACTION") {
    if (!Array.isArray(result.approval_actions)) return true;
    const body = command && command.params && typeof command.params === "object" ? command.params.body : undefined;
    const action = body && typeof body === "object" && !Array.isArray(body) ? body.action : undefined;
    return typeof action !== "string" || result.approval_actions.includes(action);
  }
  return result.hq_approval_required === true;
}

const { inboxOnly } = require("../../shared/auth/product-sections");

function requireRequestWorkflow(product, capability) {
  if (inboxOnly(product, capability)) throw fail(409, "VERIFICATION_INBOX_REQUIRED", "Review the current case in the verification inbox");
}

function createActionRequestService({ store, pic, governance, access, now = Date.now }) {
  function governed(productId) {
    const g = PRODUCT_ID.test(String(productId)) ? governance(productId) : null;
    if (!g) throw fail(404, "PRODUCT_NOT_GOVERNED", "This product has no HQ sections");
    return g;
  }

  async function holdsEdit(user, g, section) {
    return access.grantsAllow(await access.effectiveGrants(user, g.module), g.module, section, "EDIT");
  }

  // Team Lead / Manager of an owning department, or SUPER/EXECUTIVE tier.
  async function mayApprove(user, g, section) {
    if (!user || user.status !== "ACTIVE") return false;
    if (!(await holdsEdit(user, g, section))) return false;
    if (LEADER_TIERS.includes(user.tier)) return true;
    const role = await access.departmentRole(user);
    return LEADER_ROLES.includes(role) && g.owners(section).includes(user.department);
  }

  async function load(id) {
    if (!UUID.test(String(id))) throw fail(404, "NOT_FOUND", "Action request not found");
    const row = await store.findById(id);
    if (!row) throw fail(404, "NOT_FOUND", "Action request not found");
    return row;
  }

  const auditEntry = (req, actor, action, row, metadata = {}) => ({
    adminUserId: actor.id, action, targetId: row.id, targetType: "product_action_request",
    ipAddress: req?.ip || null, userAgent: req?.headers?.["user-agent"] || null,
    metadata: { product_id: row.productId, section: row.section, capability_id: row.capabilityId, command_digest: row.commandDigest, status: row.status, ...metadata },
  });

  async function recordExecutionOutcome({ req, actor, row, result, failure, readback = false }) {
    const operation = result?.json?.result;
    const httpStatus = result?.status ?? failure?.status ?? 503;
    const bound = httpStatus >= 200 && httpStatus < 300 && operation?.operation_id === row.command.command_id &&
      operation.capability_id === row.capabilityId && operation.outcome_known === true;
    const succeeded = bound && operation.status === "SUCCEEDED" && operation.executed === true;
    const refused = bound && ["FAILED", "REJECTED"].includes(operation.status);
    // A missing operation during readback does not prove a dispatch failed.
    const definiteRefusal = !readback && result?.json?.error && httpStatus >= 400 && httpStatus < 500 && ![408, 429].includes(httpStatus);
    const status = succeeded ? "EXECUTED" : refused || definiteRefusal ? "EXECUTION_FAILED" : "EXECUTING";
    if (readback && status === "EXECUTING") return row;
    const reason = succeeded ? null : refused ? operation.reason_code : definiteRefusal
      ? result.json.error.reason || result.json.error.code : failure?.reason || "AWAITING_OWNER_EVIDENCE";
    const data = { status, executionHttpStatus: httpStatus, executionReason: reason ? String(reason).slice(0, 128) : null,
      operationId: row.command.command_id };
    const updated = { ...row, ...data };
    const entry = status === "EXECUTING" ? undefined : auditEntry(req, actor,
      succeeded ? "PRODUCT_ACTION_REQUEST_EXECUTED" : "PRODUCT_ACTION_REQUEST_EXECUTION_FAILED", updated, {
        approver_id: row.approverId, operation_id: data.operationId, http_status: httpStatus, reason: data.executionReason, readback,
      });
    if ((await store.transition(row.id, "EXECUTING", data, entry)) !== 1) return load(row.id);
    return updated;
  }

  return {
    async create({ actor, req, body = {} }) {
      const g = governed(body.product_id);
      const section = String(body.section || "");
      if (!g.sections.includes(section)) throw fail(400, "SECTION_UNKNOWN", "Unknown product section");
      if (!(await holdsEdit(actor, g, section))) throw fail(403, "SECTION_EDIT_REQUIRED", "You need EDIT on this section to request an action");
      checkCommand(body.command, body.capability_id);
      requireRequestWorkflow(body.product_id, body.command.capability_id);
      const reason = cleanText(body.reason, { min: 3, field: "reason" });
      // The approval rule comes from the product's ACTIVE contract (PIC).
      const requirement = await pic.commandRequirement(req, body.product_id, body.command.capability_id);
      if (requirement.status !== 200 || !requirement.json || !requirement.json.result) {
        const reasonCode = requirement.json && requirement.json.error ? requirement.json.error.reason : "REQUIREMENT_UNAVAILABLE";
        throw fail(requirement.status >= 400 ? requirement.status : 502, reasonCode, "The product did not confirm this command");
      }
      const result = requirement.json.result;
      const created = now();
      const row = await store.create({
        productId: body.product_id, module: g.module, section, capabilityId: body.command.capability_id,
        command: body.command, commandDigest: digestOf(body.command), reason,
        approvalRequired: approvalRequiredFor(result, body.command), risk: typeof result.risk === "string" ? result.risk.slice(0, 8) : null,
        contractRevision: Number.isInteger(result.contract_revision) ? result.contract_revision : null,
        status: "PENDING", requesterId: String(actor.id), createdAt: new Date(created), expiresAt: new Date(created + DAY_MS),
      }, (createdRow) => auditEntry(req, actor, "PRODUCT_ACTION_REQUEST_CREATED", createdRow,
        { approval_required: createdRow.approvalRequired, risk: createdRow.risk }));
      return view(row, now());
    },

    async list({ actor, query = {} }) {
      const productId = query.product_id;
      const g = governed(productId);
      const status = query.status ? String(query.status) : undefined;
      if (status && !STATUSES.includes(status)) throw fail(400, "VALIDATION_FAILED", "Unknown status");
      const grants = await access.effectiveGrants(actor, g.module);
      const visible = g.sections.filter((s) => access.grantsAllow(grants, g.module, s, "VIEW"));
      const rows = await store.list({ productId, status, sections: visible, requesterId: String(actor.id), limit: 100 });
      return rows.filter((row) => !(inboxOnly(row.productId, row.capabilityId) && ["PENDING", "APPROVED"].includes(row.status))).map((row) => view(row, now()));
    },

    async get({ actor, id, req }) {
      const row = await load(id);
      const g = governed(row.productId);
      if (row.requesterId !== String(actor.id) && !access.grantsAllow(await access.effectiveGrants(actor, g.module), g.module, row.section, "VIEW")) {
        throw fail(404, "NOT_FOUND", "Action request not found");
      }
      if (req && row.status === "EXECUTING" && row.requesterId === String(actor.id)) {
        const result = await pic.readOperation(req, row.productId, row.command.command_id).catch(() => null);
        if (result) return view(await recordExecutionOutcome({ req, actor, row, result, readback: true }), now());
      }
      return view(row, now());
    },

    async decide({ actor, req, id, decision, note }) {
      if (!["APPROVE", "REJECT"].includes(decision)) throw fail(400, "VALIDATION_FAILED", "decision must be APPROVE or REJECT");
      const row = await load(id);
      const g = governed(row.productId);
      requireRequestWorkflow(row.productId, row.capabilityId);
      if (row.requesterId === String(actor.id)) throw fail(403, "APPROVER_MUST_BE_INDEPENDENT", "You cannot decide your own request");
      if (!(await mayApprove(actor, g, row.section))) throw fail(403, "APPROVER_NOT_ELIGIBLE", "Only a leader of an owning department, or a Super or Executive account, with EDIT on this section can decide");
      if (row.status !== "PENDING") throw fail(409, "REQUEST_NOT_PENDING", "This request has already been decided");
      const at = now();
      if (row.expiresAt.getTime() <= at) throw fail(409, "REQUEST_EXPIRED", "This request has expired");
      const decisionNote = note === undefined || note === null || note === "" ? null : cleanText(note, { field: "note" });
      const approved = decision === "APPROVE";
      const data = approved
        ? { status: "APPROVED", approverId: String(actor.id), decidedAt: new Date(at), approvalExpiresAt: new Date(at + DAY_MS), decisionNote }
        : { status: "REJECTED", approverId: String(actor.id), decidedAt: new Date(at), decisionNote };
      const updated = { ...row, ...data };
      const entry = auditEntry(req, actor, approved ? "PRODUCT_ACTION_REQUEST_APPROVED" : "PRODUCT_ACTION_REQUEST_REJECTED", updated, { requester_id: row.requesterId });
      if ((await store.transition(row.id, "PENDING", data, entry)) !== 1) throw fail(409, "REQUEST_NOT_PENDING", "This request has already been decided");
      return view(updated, now());
    },

    async cancel({ actor, req, id }) {
      const row = await load(id);
      if (row.requesterId !== String(actor.id)) throw fail(403, "REQUESTER_ONLY", "Only the requester can cancel this request");
      if (row.status !== "PENDING" && row.status !== "APPROVED") throw fail(409, "REQUEST_NOT_CANCELLABLE", "This request can no longer be cancelled");
      const updated = { ...row, status: "CANCELLED" };
      if ((await store.transition(row.id, row.status, { status: "CANCELLED" },
        auditEntry(req, actor, "PRODUCT_ACTION_REQUEST_CANCELLED", updated))) !== 1) {
        throw fail(409, "REQUEST_NOT_CANCELLABLE", "This request can no longer be cancelled");
      }
      return view(updated, now());
    },

    async execute({ actor, req, id }) {
      const row = await load(id);
      const g = governed(row.productId);
      requireRequestWorkflow(row.productId, row.capabilityId);
      if (row.requesterId !== String(actor.id)) throw fail(403, "REQUESTER_ONLY", "Only the requester can execute this request");
      if (row.status !== "APPROVED") throw fail(409, row.status === "PENDING" ? "APPROVAL_REQUIRED" : "APPROVAL_ALREADY_USED", "This request is not approved for execution");
      const at = now();
      if (!row.approvalExpiresAt || row.approvalExpiresAt.getTime() <= at) throw fail(409, "APPROVAL_EXPIRED", "The approval has expired");
      if (!DIGEST_PATTERN.test(row.commandDigest) || digestOf(row.command) !== row.commandDigest) throw fail(409, "COMMAND_DIGEST_MISMATCH", "The stored command no longer matches its approval");
      if (!row.approverId || row.approverId === row.requesterId) throw fail(409, "APPROVAL_INVALID", "The approval is not independent");
      if (!(await holdsEdit(actor, g, row.section))) throw fail(403, "SECTION_EDIT_REQUIRED", "You need EDIT on this section to execute");
      const claims = await pic.governanceFor(req, row.productId);
      if (!Array.isArray(claims.sections) || !claims.sections.some((s) => s.s === row.section && s.m === "EDIT")) throw fail(403, "SECTION_EDIT_REQUIRED", "You need EDIT on this section to execute");
      // Single use: only one caller can move APPROVED -> EXECUTING.
      const dispatch = { status: "EXECUTING", executedAt: new Date(at), operationId: row.command.command_id };
      if ((await store.transition(row.id, "APPROVED", dispatch)) !== 1) throw fail(409, "APPROVAL_ALREADY_USED", "This approval has already been used");
      const approval = {
        id: row.id, requester: row.requesterId, approver: row.approverId,
        approved_at: Math.floor(row.decidedAt.getTime() / 1000), expires_at: Math.floor(row.approvalExpiresAt.getTime() / 1000),
        command_digest: row.commandDigest, section: row.section,
      };
      let result = null;
      let failure = null;
      try {
        result = await pic.submitOperation(req, row.productId, row.command, { sections: claims.sections, approval });
      } catch (err) {
        failure = { status: err.statusCode || 503, reason: err.code || "PRODUCT_INTEGRATION_UNAVAILABLE" };
      }
      const updated = await recordExecutionOutcome({ req, actor, row: { ...row, ...dispatch }, result, failure });
      return { request: view(updated, now()), product_status: updated.executionHttpStatus, product_response: result ? result.json : null };
    },
  };
}

module.exports = { approvalRequiredFor, createActionRequestService, view, DAY_MS, STATUSES };
