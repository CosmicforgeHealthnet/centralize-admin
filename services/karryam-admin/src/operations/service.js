"use strict";

// Governed action pipeline (Section 4.3-4.5) behind POST /operations.
//
// HQ (Centralized Admin) authorizes; this service carries the command; the
// Bridge executes it in the owning service, which keeps its own process
// (build plan C2/C4).
//
//  1. Typed command (operation-command.v1) with an operation.submit
//     delegation; scope must stay inside the delegation.
//  2. Exact capability mapping: karryam.<bridge capability> commands from
//     the pinned registry. Anything not AVAILABLE is durably REJECTED.
//  3. The requester must hold EDIT on an HQ section covering the command
//     (security/sections.js); recent MFA and scope are HQ facts re-checked
//     from the delegation.
//  4. The exact Bridge body is validated against the pinned source schema;
//     server-bound fields (operation_id, idempotency_key, reason_code,
//     expected_version, case_ref, approval_id) must equal the command's own
//     values.
//  5. A command needing approval (R3/R4) must carry the HQ approval claim
//     (delegation.approval): requester is the submitting staff member, the
//     approver is someone else, it is bound to digestOf(command), unexpired,
//     for a section the requester holds EDIT on, and single use (consumed
//     durably together with the intent). It travels to the Bridge as the
//     staff-assertion claim hq_approval, and the source body's approval_id
//     is the HQ approval ID. There are no local approvals.
//  6. Intent + audit are persisted BEFORE dispatch.
//  7. One dispatch. A definite refusal is FAILED; a timeout, 5xx or broken
//     response after the request may have arrived is UNKNOWN_OUTCOME and is
//     never resubmitted: only authoritative readback of the original
//     operation (GET /operations/{id}) can settle it.

const { contracts } = require("../packages");
const R = require("../bridge/contracts/registry");
const { protocolMapping } = require("../bridge/errors");
const { bridgeStaffContext, StaffContextError } = require("../bridge/capabilities");
const { commandExposure, commandNeedsApproval } = require("../modules/catalog");
const { requireCommand, commandSections, holdsEdit, SectionError } = require("../security/sections");

const P = contracts.ProtocolError;
const validateCommand = contracts.compile(contracts.schemas.SCHEMAS["operation-command.v1"]);
const ANY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPAQUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const MAX_APPROVAL_LIFETIME_S = 24 * 3600;
const CLOCK_SKEW_S = 5;
const STALE_DISPATCH_MS = 60 * 1000;
const REQUESTED_AT_SKEW_MS = 5 * 60 * 1000;
// An approved command was fixed (and digest-bound) when HQ created the action
// request, which lives at most 24 hours before it is approved. Its
// requested_at is therefore bounded by the approval, not by "now":
//   approved_at - 24 h - skew <= requested_at <= approved_at + skew,
// and the approval's own expires_at (at most 24 h) caps the lifetime.
const APPROVAL_REQUEST_MAX_AGE_MS = 24 * 3600 * 1000;
const APPROVAL_CLOCK_SKEW_MS = 60 * 1000;
const PRICING_DRAFT_UPDATE = "pricing.policy.draft.update";
const PRICING_VERSION_READ = "pricing.policy.version.read";
const BODY_HASH = /^[0-9a-f]{64}$/;

function pricingDraftEvidence(result, targetId) {
  const record = result?.success === true && result.data;
  if (!record || record.id !== targetId || record.status !== "DRAFT" ||
      typeof record.body_hash !== "string" || !BODY_HASH.test(record.body_hash) ||
      !Number.isSafeInteger(record.version_no) || record.version_no < 1) return null;
  return { id: record.id, body_hash: record.body_hash, version_no: record.version_no };
}

// Readback: GET <command path>/{x} where body[x] names the original operation.
const READBACK = (() => {
  const gets = R.CAPABILITIES.filter((c) => c.method === "GET");
  const out = new Map();
  for (const c of R.CAPABILITIES.filter((x) => x.kind === "COMMAND" || x.kind === "RETRIEVAL")) {
    const rb = gets.find((g) => g.path_params.length === 1 && g.path.startsWith(c.path + "/{") && g.path.split("/").length === c.path.split("/").length + 1);
    if (rb) out.set(c.id, { capability: rb, field: rb.path_params[0].name });
  }
  return out;
})();

function withinScope(requested, delegated) {
  if (!requested || typeof requested !== "object" || Array.isArray(requested)) return false;
  if (!delegated || typeof delegated !== "object" || Array.isArray(delegated)) return false;
  const required = new Set(["market", "organization", ...Object.keys(delegated)]);
  for (const dim of required) if (!Array.isArray(requested[dim]) || requested[dim].length === 0) return false;
  return Object.entries(requested).every(([dim, values]) => Array.isArray(values) && values.length > 0 && Array.isArray(delegated[dim]) && values.every((v) => delegated[dim].includes(v)));
}

// Source result -> settled status. Only explicit owner evidence settles.
function settle(result) {
  const status = result && typeof result === "object" ? result.status : undefined;
  if (status === undefined) return { status: "SUCCEEDED", sourceStatus: "ACCEPTED_RECORD_RETURNED" };
  if (["CONFIRMED", "APPROVED", "CONSUMED", "COMPLETED"].includes(status)) return { status: "SUCCEEDED", sourceStatus: status };
  if (["REJECTED", "FAILED_TERMINAL", "EXPIRED", "CANCELLED_WHEN_SAFE"].includes(status)) return { status: "FAILED", sourceStatus: status };
  return { status: "UNKNOWN_OUTCOME", sourceStatus: status };
}

function evidenceOf(res, sourceStatus) {
  const r = res.result && typeof res.result === "object" ? res.result : {};
  const version = Number.isSafeInteger(r.source_version) ? r.source_version : Number.isSafeInteger(r.receipt && r.receipt.recorded_version) ? r.receipt.recorded_version : null;
  return { source_status: sourceStatus, source_version: version, observed_at: res.asOf, bridge_correlation_id: res.bridgeCorrelationId, bridge_capability_id: res.capability.id };
}

class ApprovalRefusal extends Error {
  constructor(reason) { super(reason); this.name = "ApprovalRefusal"; this.reason = reason; }
}

const rfc3339 = (seconds) => new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

// Verifies the HQ approval claim against this exact submission (plan C2/C3).
// PIC already checked requester/approver/digest/expiry; this is the product
// side of the same contract, so a forged or replayed claim never executes.
function verifyHqApproval(approval, { delegation, command, source, nowS }) {
  if (!approval || typeof approval !== "object" || Array.isArray(approval)) throw new ApprovalRefusal("HQ_APPROVAL_INVALID");
  const { id, requester, approver, approved_at: approvedAt, expires_at: expiresAt, command_digest: digest } = approval;
  const section = typeof approval.section === "string" ? approval.section.replace(/^karryam\//, "") : null;
  if (typeof id !== "string" || !ANY_UUID.test(id) || typeof requester !== "string" || !OPAQUE.test(requester) || typeof approver !== "string" || !OPAQUE.test(approver) ||
      !Number.isInteger(approvedAt) || !Number.isInteger(expiresAt) || typeof digest !== "string" || !DIGEST.test(digest) || !section) {
    throw new ApprovalRefusal("HQ_APPROVAL_INVALID");
  }
  if (requester !== delegation.sub) throw new ApprovalRefusal("HQ_APPROVAL_REQUESTER_MISMATCH");
  if (approver === delegation.sub) throw new ApprovalRefusal("HQ_APPROVAL_NOT_INDEPENDENT");
  if (digest !== contracts.digestOf(command)) throw new ApprovalRefusal("HQ_APPROVAL_COMMAND_MISMATCH");
  if (approvedAt <= 0 || approvedAt > nowS + CLOCK_SKEW_S || expiresAt <= approvedAt || expiresAt - approvedAt > MAX_APPROVAL_LIFETIME_S) throw new ApprovalRefusal("HQ_APPROVAL_INVALID");
  if (nowS >= expiresAt) throw new ApprovalRefusal("HQ_APPROVAL_EXPIRED");
  if (!holdsEdit(delegation, section)) throw new ApprovalRefusal("HQ_APPROVAL_SECTION_NOT_GRANTED");
  if (!commandSections(source).includes(section)) throw new ApprovalRefusal("HQ_APPROVAL_SECTION_MISMATCH");
  return Object.freeze({
    id, requester, approver, section, commandDigest: digest, approvedAt, expiresAt,
    // Exact staff-assertion claim (plan C4).
    claim: Object.freeze({ approval_id: id, requester_ref: requester, approver_ref: approver, approved_at: rfc3339(approvedAt), expires_at: rfc3339(expiresAt), command_digest: digest }),
  });
}

// The purpose a command is sent and read back under. Verification decisions
// all come from the HQ verification inbox, and the owner's signed policy
// grants them only to review purposes; other owners keep the reason code.
function commandPurpose(capabilityId, fallback) {
  return /^verification\.command\./.test(capabilityId) ? "verification_inbox" : fallback;
}

function createOperations({ config, catalog, operations, bridgeClient, now = Date.now, logger = () => {}, signal = () => {} }) {
  // signal(kind, value): bounded command signals for metrics (dispatch outcome, readback state).
  const emit = (kind, value) => { try { signal(kind, value); } catch { /* metrics never break a command */ } };
  const findCapability = (id) => catalog.capabilities.find((c) => c.id === id) || null;

  async function checkPricingDraft(staff, scope, expected) {
    try {
      const read = await bridgeClient.call(PRICING_VERSION_READ, {
        staff, query: { ...scope, purpose: "operation_readback", start: new Date(now() - 3600000).toISOString(),
          end: new Date(now()).toISOString(), limit: 1 }, pathParams: { id: expected.id },
      });
      const observed = pricingDraftEvidence(read.result, expected.id);
      if (observed?.body_hash !== expected.body_hash || observed.version_no !== expected.version_no) return null;
      return { ...evidenceOf(read, "DRAFT"), source_version: observed.version_no, pricing_draft: observed };
    } catch {
      // The write may have persisted. An unavailable verification never causes another write.
      return null;
    }
  }
  function auditBase(ctx, cap, outcome, reasonCode, extra = {}) {
    return { correlation_id: ctx.correlationId, request_id: ctx.requestId, endpoint: "operationSubmit", method: "POST", service_id: ctx.service.serviceId,
      staff_ref: ctx.delegation.sub, action: "operation.submit", outcome, reason_code: reasonCode, metadata: { capability_id: cap.id, risk: cap.risk, ...extra } };
  }

  function view(op, extra = {}) {
    return {
      operation_id: op.operation_id, capability_id: op.capability_id, status: op.status, reason_code: op.reason_code, created_at: op.created_at, updated_at: op.updated_at,
      executed: op.status === "SUCCEEDED", outcome_known: ["SUCCEEDED", "FAILED", "REJECTED"].includes(op.status),
      source_status: op.source_status, source_version: op.source_version, evidence: op.outcome_evidence, approval_ref: op.approval_ref, ...extra,
    };
  }

  async function reject(ctx, cap, command, reasonCode, code = "DISABLED") {
    const outcome = await operations.recordRejection({
      id: command.command_id, serviceId: ctx.service.serviceId, idempotencyKey: command.idempotency_key, requestDigest: contracts.digestOf(command),
      capabilityId: cap.id, staffRef: ctx.delegation.sub, reasonCode,
    }, auditBase(ctx, cap, "OPERATION_REJECTED", reasonCode));
    if (outcome.kind === "KEY_CONFLICT") throw new P("CONFLICT", "IDEMPOTENCY_KEY_REUSED");
    if (outcome.kind === "COMMAND_CONFLICT") throw new P("CONFLICT", "COMMAND_ID_REUSED");
    const prior = outcome.operation;
    if (prior.status !== "REJECTED") return { body: contracts.okEnvelope({ productId: config.productId, correlationId: ctx.correlationId, result: view(prior, { replay: true }) }, now()) };
    const priorCode = prior.reason_code === "CAPABILITY_BLOCKED_POLICY" ? "BLOCKED_POLICY" : code;
    throw new P(priorCode, prior.reason_code, { operationId: prior.operation_id, retryable: false });
  }

  function single(scope, dim) {
    return Array.isArray(scope[dim]) && scope[dim].length === 1 ? scope[dim][0] : null;
  }

  // Server-bound body fields must equal the command's own values. The
  // source operation identity (operation_id, request_id, or the field the
  // readback route is keyed by) is always the command ID, so a readback of
  // the original operation is possible after an uncertain outcome.
  // approvalWindow: { approvedAtMs } when a verified HQ approval governs this
  // command (the owner then bounds requested_at by the approval too).
  function bindingErrors(body, command, nowMs, sourceId, approvalWindow = null) {
    const readback = READBACK.get(sourceId);
    const idField = ["operation_id", "request_id"].find((f) => Object.prototype.hasOwnProperty.call(body, f)) ||
      (readback && Object.prototype.hasOwnProperty.call(body, readback.field) ? readback.field : null);
    if (idField && body[idField] !== command.command_id) return "BODY_FIELD_NOT_BOUND:" + idField;
    const checks = {
      idempotency_key: command.idempotency_key,
      reason_code: command.reason_code,
      expected_version: command.target.expected_version,
      case_ref: command.case_reference || "",
    };
    for (const [field, expected] of Object.entries(checks)) {
      if (Object.prototype.hasOwnProperty.call(body, field) && body[field] !== expected) return "BODY_FIELD_NOT_BOUND:" + field;
    }
    if (Object.prototype.hasOwnProperty.call(body, "requested_at")) {
      const at = Date.parse(body.requested_at);
      if (Number.isNaN(at)) return "BODY_FIELD_NOT_BOUND:requested_at";
      if (approvalWindow) {
        const { approvedAtMs } = approvalWindow;
        if (at < approvedAtMs - APPROVAL_REQUEST_MAX_AGE_MS - REQUESTED_AT_SKEW_MS || at > approvedAtMs + APPROVAL_CLOCK_SKEW_MS || at > nowMs + APPROVAL_CLOCK_SKEW_MS) return "BODY_FIELD_NOT_BOUND:requested_at";
      } else if (Math.abs(at - nowMs) > REQUESTED_AT_SKEW_MS) return "BODY_FIELD_NOT_BOUND:requested_at";
    }
    return null;
  }

  async function submit(ctx) {
    if (!ctx.body || !validateCommand(ctx.body).valid) throw new P("INVALID_REQUEST", "COMMAND_INVALID");
    if (!ctx.delegation || ctx.delegation.action !== "operation.submit") throw new P("FORBIDDEN", "DELEGATION_ACTION_MISMATCH");
    const command = ctx.body;
    if (!withinScope(command.scope, ctx.delegation.scope)) throw new P("FORBIDDEN", "SCOPE_DENIED");
    const cap = findCapability(command.capability_id);
    if (!cap) throw new P("NOT_FOUND", "UNKNOWN_CAPABILITY");
    if (cap.kind !== "COMMAND") throw new P("INVALID_REQUEST", "CAPABILITY_NOT_COMMAND");
    if (cap.state !== "AVAILABLE") return reject(ctx, cap, command, cap.state === "BLOCKED_POLICY" ? "CAPABILITY_BLOCKED_POLICY" : "CAPABILITY_DISABLED", cap.state === "BLOCKED_POLICY" ? "BLOCKED_POLICY" : "DISABLED");

    // Re-check exposure against live configuration (defence in depth).
    const source = R.capability(cap.id.slice("karryam.".length));
    if (!source || commandExposure(source, config).state !== "AVAILABLE") return reject(ctx, cap, command, "CAPABILITY_DISABLED");
    if (!bridgeClient) return reject(ctx, cap, command, "BRIDGE_TRUST_NOT_ENROLLED", "UNAVAILABLE");
    const params = command.params || {};
    if (!params || typeof params.body !== "object" || params.body === null || Array.isArray(params.body) || Object.keys(params).some((k) => k !== "body")) throw new P("INVALID_REQUEST", "PARAMS_INVALID");
    const scope = { market: single(command.scope, "market"), organization: single(command.scope, "organization"), zone: single(command.scope, "zone"), tenant: single(command.scope, "tenant") };
    if (!scope.market || !scope.organization || (R.needsZoneTenant(source) && (!scope.zone || !scope.tenant))) throw new P("INVALID_REQUEST", "SINGLE_EXACT_SCOPE_REQUIRED");
    if (scope.market !== config.bridge.market || scope.organization !== config.bridge.organization) throw new P("FORBIDDEN", "SCOPE_NOT_ENROLLED");
    // HQ decides who may run the command: EDIT on a covering section.
    try { requireCommand(ctx.delegation, source); } catch (err) { throw new P("FORBIDDEN", err instanceof SectionError ? err.reason : "SECTION_NOT_GRANTED"); }
    const nowS = Math.floor(now() / 1000);
    let staff;
    try { staff = bridgeStaffContext(ctx.delegation, config.bridge, nowS, R.needsZoneTenant(source) ? { zone: scope.zone, tenant: scope.tenant } : {}); }
    catch (err) { throw new P("FORBIDDEN", err instanceof StaffContextError ? err.reason : "STAFF_CONTEXT_INVALID"); }
    // Owner-command approval follows the combined HQ and source action rules.
    // Other commands require approval at R3/R4. Check any presented approval.
    const dictionary = R.ownerDictionary(source.id);
    if (dictionary && !(typeof params.body.action === "string" && Object.prototype.hasOwnProperty.call(dictionary.actions, params.body.action))) {
      throw new P("INVALID_REQUEST", "OWNER_ACTION_UNKNOWN");
    }
    const claim = ctx.delegation.approval;
    const needsApproval = commandNeedsApproval(source, params.body);
    if (needsApproval && (claim === undefined || claim === null)) throw new P("FORBIDDEN", "HQ_APPROVAL_REQUIRED");
    let approval = null;
    if (claim !== undefined && claim !== null) {
      try { approval = verifyHqApproval(claim, { delegation: ctx.delegation, command, source, nowS }); } catch (err) {
        if (!(err instanceof ApprovalRefusal)) throw err;
        // A retry of an already recorded command still reports the original.
        if (err.reason === "HQ_APPROVAL_EXPIRED") {
          const prior = await operations.get(command.command_id);
          if (prior && prior.staff_ref === ctx.delegation.sub && prior.request_digest === contracts.digestOf(command) && prior.idempotency_key === command.idempotency_key) {
            return { body: contracts.okEnvelope({ productId: config.productId, correlationId: ctx.correlationId, result: view(prior, { replay: true }) }, now()) };
          }
        }
        throw new P("FORBIDDEN", err.reason, { retryable: false });
      }
    }
    // The source body's approval_id is HQ's approval ID (or "" without one);
    // HQ may send "" (the approval ID did not exist when the command was
    // drafted) or the ID itself. Validated against the source schema after.
    // For an owner action that requires approval only at HQ, the source
    // accepts the same approval as optional and records its receipt.
    let body = params.body;
    const bodyApproval = approval && (needsApproval || !dictionary) ? approval : null;
    if (Object.prototype.hasOwnProperty.call(body, "approval_id")) {
      if (body.approval_id !== "" && (!approval || body.approval_id !== approval.id)) throw new P("INVALID_REQUEST", "BODY_FIELD_NOT_BOUND");
      body = { ...body, approval_id: bodyApproval ? bodyApproval.id : "" };
    }
    if (source.request_body && !R.validateBody(source, body).valid) throw new P("INVALID_REQUEST", "BODY_DOES_NOT_MATCH_SOURCE_CONTRACT");
    const bound = bindingErrors(body, command, now(), source.id, bodyApproval ? { approvedAtMs: bodyApproval.approvedAt * 1000 } : null);
    if (bound) throw new P("INVALID_REQUEST", bound.split(":")[0]);
    const pathParams = {};
    if (source.path_params.length === 1) pathParams[source.path_params[0].name] = command.target.id;
    else if (source.path_params.length > 1) throw new P("INVALID_REQUEST", "UNSUPPORTED_COMMAND_SHAPE");

    const intentDigest = contracts.digestOf({ capability: cap.id, target: command.target, body, scope, staff: ctx.delegation.sub });

    // Intent + audit (and the HQ approval's single consumption) before any source call.
    const intent = await operations.recordIntent({
      id: command.command_id, serviceId: ctx.service.serviceId, idempotencyKey: command.idempotency_key, requestDigest: contracts.digestOf(command), capabilityId: cap.id,
      staffRef: ctx.delegation.sub, risk: cap.risk, bridgeCapabilityId: source.id, intentDigest, scope, requestReasonCode: command.reason_code,
      caseReference: command.case_reference, expectedVersion: command.target.expected_version, approvalRef: approval ? approval.id : null,
      hqApproval: approval,
    }, auditBase(ctx, cap, "OPERATION_RECORDED", null, { bridge_capability: source.id, ...(approval ? { hq_approval_id: approval.id, hq_approver: approval.approver, hq_section: approval.section } : {}) }));
    if (intent.kind === "APPROVAL_REUSED") throw new P("FORBIDDEN", "HQ_APPROVAL_ALREADY_CONSUMED", { retryable: false });
    if (intent.kind === "KEY_CONFLICT") throw new P("CONFLICT", "IDEMPOTENCY_KEY_REUSED");
    if (intent.kind === "COMMAND_CONFLICT") throw new P("CONFLICT", "COMMAND_ID_REUSED");
    if (intent.kind === "REPLAY") {
      // A retried submission never dispatches again; it reports the original.
      return { body: contracts.okEnvelope({ productId: config.productId, correlationId: ctx.correlationId, result: view(intent.operation, { replay: true }) }, now()) };
    }
    if (approval) staff = { ...staff, hqApproval: approval.claim };
    const dispatching = await operations.transition(command.command_id, "RECORDED", "DISPATCHING", {}, auditBase(ctx, cap, "OPERATION_DISPATCHED", null));
    if (!dispatching) throw new P("CONFLICT", "OPERATION_ALREADY_DISPATCHED", { operationId: command.command_id });

    // Exactly one dispatch.
    let next;
    try {
      const res = await bridgeClient.call(source.id, { staff, query: { market: scope.market, organization: scope.organization, purpose: commandPurpose(source.id, command.reason_code.toLowerCase()), ...(R.needsZoneTenant(source) ? { zone: scope.zone, tenant: scope.tenant } : {}), ...(R.SHAPE_PARAMS[source.query_shape].includes("start") ? { start: new Date(now() - 3600000).toISOString(), end: new Date(now()).toISOString(), limit: 1 } : {}) }, pathParams, body });
      if (source.id === PRICING_DRAFT_UPDATE) {
        const draft = pricingDraftEvidence(res.result, command.target.id);
        const evidence = draft && await checkPricingDraft(staff, scope, draft);
        next = evidence
          ? { status: "SUCCEEDED", fields: { sourceStatus: "DRAFT", sourceVersion: evidence.source_version, evidence, reasonCode: "SOURCE_CONFIRMED_BY_READBACK" } }
          : { status: "UNKNOWN_OUTCOME", fields: { evidence: draft ? { pending_pricing_draft: draft } : {}, reasonCode: "AWAITING_OWNER_EVIDENCE" } };
      } else {
        const s = settle(res.result);
        const evidence = evidenceOf(res, s.sourceStatus);
        next = { status: s.status, fields: { sourceStatus: s.sourceStatus, sourceVersion: evidence.source_version, evidence, reasonCode: s.status === "SUCCEEDED" ? "SOURCE_CONFIRMED" : s.status === "FAILED" ? "SOURCE_REJECTED" : "AWAITING_OWNER_EVIDENCE" } };
      }
    } catch (err) {
      const mapped = protocolMapping(err);
      next = err.unknownOutcome
        ? { status: "UNKNOWN_OUTCOME", fields: { reasonCode: "UNKNOWN_OUTCOME", evidence: { dispatch_error: err.category } } }
        : { status: "FAILED", fields: { reasonCode: mapped.reason, evidence: { dispatch_error: err.category, source_operation_id: err.operationId || null } } };
      logger({ event: "operation_dispatch_failed", capability: source.id, category: err.category || "UNKNOWN", correlation_id: ctx.correlationId });
    }
    emit("dispatch", next.status);
    const final = await operations.transition(command.command_id, "DISPATCHING", next.status, next.fields, auditBase(ctx, cap, "OPERATION_" + next.status, next.fields.reasonCode));
    return { body: contracts.okEnvelope({ productId: config.productId, correlationId: ctx.correlationId, result: view(final || dispatching) }, now()) };
  }

  // Authoritative readback of an unsettled operation. Never resubmits.
  async function readback(ctx, op) {
    const r = await readbackOnce(ctx, op);
    if (r.readback) emit("readback", r.readback.state);
    return r;
  }

  async function readbackOnce(ctx, op) {
    let current = op;
    if (current.status === "DISPATCHING" && now() - Date.parse(current.dispatched_at || current.updated_at) > STALE_DISPATCH_MS) {
      current = (await operations.transition(op.operation_id, "DISPATCHING", "UNKNOWN_OUTCOME", { reasonCode: "DISPATCH_INTERRUPTED" }, null)) || await operations.get(op.operation_id);
    }
    if (current.status !== "UNKNOWN_OUTCOME") return { operation: current, readback: null };
    const pricingDraft = current.bridge_capability_id === PRICING_DRAFT_UPDATE && current.outcome_evidence?.pending_pricing_draft;
    const rb = pricingDraft ? { capability: R.capability(PRICING_VERSION_READ) } : READBACK.get(current.bridge_capability_id);
    if (!rb || !bridgeClient) return { operation: current, readback: { state: "NO_READBACK_CONTRACT" } };
    const scope = current.scope || {};
    let staff;
    try { staff = bridgeStaffContext(ctx.delegation, config.bridge, Math.floor(now() / 1000), R.needsZoneTenant(rb.capability) ? { zone: scope.zone, tenant: scope.tenant } : {}); }
    catch (err) { return { operation: current, readback: { state: "READBACK_REQUIRES_STAFF_CONTEXT", reason: err.reason || "STAFF_CONTEXT_INVALID" } }; }
    if (pricingDraft) {
      const evidence = await checkPricingDraft(staff, scope, pricingDraft);
      if (!evidence) return { operation: current, readback: { state: "STILL_UNKNOWN" } };
      const settled = await operations.transition(current.operation_id, "UNKNOWN_OUTCOME", "SUCCEEDED", {
        sourceStatus: "DRAFT", sourceVersion: evidence.source_version, evidence, reasonCode: "SOURCE_CONFIRMED_BY_READBACK",
      }, { correlation_id: ctx.correlationId, request_id: ctx.requestId, endpoint: "operationGet", method: "GET",
        service_id: ctx.service.serviceId, staff_ref: ctx.delegation.sub, action: "operation.read", outcome: "OPERATION_SUCCEEDED",
        reason_code: "READBACK", metadata: { capability_id: current.capability_id } });
      return { operation: settled || await operations.get(current.operation_id), readback: { state: "SETTLED_BY_READBACK", source_status: "DRAFT" } };
    }
    const query = { market: scope.market, organization: scope.organization, purpose: commandPurpose(rb.capability.id, "operation_readback"), ...(R.needsZoneTenant(rb.capability) ? { zone: scope.zone, tenant: scope.tenant } : {}), ...(R.SHAPE_PARAMS[rb.capability.query_shape].includes("start") ? { start: new Date(now() - 30 * 86400000).toISOString(), end: new Date(now()).toISOString(), limit: 1 } : {}) };
    let res;
    try { res = await bridgeClient.call(rb.capability.id, { staff, query, pathParams: { [rb.field]: current.operation_id } }); }
    catch (err) { return { operation: current, readback: { state: "READBACK_UNAVAILABLE", reason: protocolMapping(err).reason } }; }
    const s = settle(res.result);
    const evidence = evidenceOf(res, s.sourceStatus);
    if (s.status === "UNKNOWN_OUTCOME") {
      await operations.noteReadback(current.operation_id, evidence);
      return { operation: await operations.get(current.operation_id), readback: { state: "STILL_UNKNOWN", source_status: s.sourceStatus } };
    }
    const settled = await operations.transition(current.operation_id, "UNKNOWN_OUTCOME", s.status, { sourceStatus: s.sourceStatus, sourceVersion: evidence.source_version, evidence, reasonCode: s.status === "SUCCEEDED" ? "SOURCE_CONFIRMED_BY_READBACK" : "SOURCE_REJECTED_BY_READBACK" },
      { correlation_id: ctx.correlationId, request_id: ctx.requestId, endpoint: "operationGet", method: "GET", service_id: ctx.service.serviceId, staff_ref: ctx.delegation.sub, action: "operation.read", outcome: "OPERATION_" + s.status, reason_code: "READBACK", metadata: { capability_id: current.capability_id } });
    return { operation: settled || await operations.get(current.operation_id), readback: { state: "SETTLED_BY_READBACK", source_status: s.sourceStatus } };
  }

  return { submit, readback, view };
}

module.exports = { commandPurpose, createOperations, withinScope, settle, verifyHqApproval, ApprovalRefusal, READBACK, MAX_APPROVAL_LIFETIME_S };
