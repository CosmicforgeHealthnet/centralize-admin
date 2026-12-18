"use strict";

// Builds the typed product command for one HQ verification decision,
// server-side, from the observed case. Staff choose only the action, a
// reason code, a note and the few owner parameters an action needs; they
// never write the command. Shape (product-admin operation-command.v1):
//
//   capability_id  the product's verification owner command
//   target         { type: "verification.case", id: <case>, expected_version: <observed version> }
//   params.body    the owner submission (e.g. verification.admin-command.v1):
//                  subject_kind = case family, subject_id = case reference,
//                  action, expected_version, reason_code, params.reason,
//                  approval_id "" (the HQ approval travels on the delegation;
//                  the Product Admin binds its ID), operation_id = command_id
//   scope          the exact market / organization / zone / tenant the case
//                  was observed in

const { randomUUID } = require("node:crypto");
const { ACTIONS, CODE, PATH_PARAM } = require("./sources");

const PARAM_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const OWNER_REASONS = new Set(["DOCUMENT_MISMATCH", "DOCUMENT_EXPIRED", "DOCUMENT_REVOKED", "IDENTITY_MISMATCH", "ADDRESS_CONFLICT", "INSUFFICIENT_EVIDENCE", "COMPLIANCE_LAPSE", "FRAUD_SIGNAL", "OTHER_REVIEWED"]);
const TARGET_TYPE = "verification.case";

class CommandError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Owner parameters staff may supply, validated per name.
const PARAM_RULES = Object.freeze({
  expires_on: (v, now) => DAY.test(v) && Date.parse(v + "T00:00:00Z") > now,
  appeal_ref: (v) => /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(v),
  remediation: (v) => ["RESUBMIT_DOCUMENT", "PROVIDE_ADDITIONAL_DOCUMENT", "CORRECT_DETAILS"].includes(v),
});

function ownerParams({ action, reasonCode, caseKind, source, input = {}, now }) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new CommandError("PARAMS_INVALID", "params must be an object");
  const out = {};
  if (action !== "APPROVE" && action !== "REOPEN_CASE") {
    if (!OWNER_REASONS.has(reasonCode)) throw new CommandError("REASON_CODE_INVALID", "Select an owner-supported verification reason");
    out.reason = reasonCode;
  }
  if (action === "REOPEN_CASE" && caseKind !== "vendor-cases") throw new CommandError("ACTION_INVALID", "This case has no appeal command");
  if (input.appeal_ref && action !== "REOPEN_CASE") throw new CommandError("PARAMS_INVALID", "Only reopening uses an appeal reference");
  for (const [name, value] of Object.entries(input)) {
    if (!PARAM_NAME.test(name) || !Object.prototype.hasOwnProperty.call(PARAM_RULES, name)) throw new CommandError("PARAMS_INVALID", `Unknown parameter ${name}`);
    if (typeof value !== "string" || !PARAM_RULES[name](value, now)) throw new CommandError("PARAMS_INVALID", `Invalid ${name}`);
    out[name] = value;
  }
  const required = ((source.actionParams || {})[caseKind] || {})[action] || [];
  for (const name of required) if (!out[name]) throw new CommandError("PARAMS_REQUIRED", `${name} is required for ${action} on ${caseKind}`);
  if (input.remediation && action !== "REQUEST_MORE_INFO") throw new CommandError("PARAMS_INVALID", "remediation applies to REQUEST_MORE_INFO only");
  if (input.expires_on && action !== "APPROVE") throw new CommandError("PARAMS_INVALID", "expires_on applies to APPROVE only");
  return out;
}

/**
 * row: an hq_verification_cases row (camelCase). Returns the command.
 */
function buildDecisionCommand({ row, source, action, reasonCode, params, now = Date.now(), commandId = randomUUID() }) {
  if (!ACTIONS.includes(action)) throw new CommandError("ACTION_INVALID", "Unknown verification action");
  if (typeof reasonCode !== "string" || !CODE.test(reasonCode) || reasonCode.length < 3) throw new CommandError("REASON_CODE_INVALID", "reason_code must be an upper-case code such as DOCUMENT_EXPIRED");
  if (!source.decidableKinds.includes(row.caseKind)) throw new CommandError("CASE_NOT_DECIDABLE", "This case family has no HQ decision command");
  if (!PATH_PARAM.test(row.caseReference)) throw new CommandError("CASE_NOT_DECIDABLE", "The case reference cannot be addressed by a command");
  if (!Number.isSafeInteger(row.sourceVersion) || row.sourceVersion < 0) throw new CommandError("CASE_VERSION_UNKNOWN", "The case has no observed version; sync it first");
  if (source.zoneTenantRequired && (!row.scopeZone || !row.scopeTenant)) throw new CommandError("CASE_SCOPE_INCOMPLETE", "The case was observed without zone and tenant; sync it with a full scope");
  const idempotencyKey = "hq-verification:" + commandId;
  const body = {
    contract_version: source.commandContract,
    operation_id: commandId,
    subject_kind: row.caseKind,
    subject_id: row.caseReference,
    case_ref: row.caseReference,
    action,
    expected_version: row.sourceVersion,
    idempotency_key: idempotencyKey,
    reason_code: reasonCode,
    params: ownerParams({ action, reasonCode, caseKind: row.caseKind, source, input: params, now }),
    approval_id: "",
    requested_at: new Date(now).toISOString(),
  };
  const scope = { market: [row.scopeMarket], organization: [row.scopeOrganization] };
  if (row.scopeZone) scope.zone = [row.scopeZone];
  if (row.scopeTenant) scope.tenant = [row.scopeTenant];
  return {
    command_id: commandId,
    idempotency_key: idempotencyKey,
    capability_id: source.commandCapability,
    target: { type: TARGET_TYPE, id: row.caseReference, expected_version: row.sourceVersion },
    params: { body },
    reason_code: reasonCode,
    case_reference: row.caseReference,
    scope,
  };
}

module.exports = { buildDecisionCommand, CommandError, TARGET_TYPE, PARAM_RULES };
