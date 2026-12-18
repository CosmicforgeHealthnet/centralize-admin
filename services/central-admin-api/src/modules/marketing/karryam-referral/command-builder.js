"use strict";

// Builds the operation-command.v1 that carries one Referral owner command
// (referral.admin-command.v1) to Karryam. Staff never write commands: HQ
// builds every byte server-side from its own draft records.
//
//   operation-command.v1 (HQ -> PIC -> Karryam Admin)
//     capability_id   karryam.referral.command.submit
//     target          referral.programmes / <programme id> / expected_version
//     case_reference  the campaign code
//     params.body     the Bridge ReferralOwnerCommandSubmission, whose
//                     server-bound fields (operation_id, idempotency_key,
//                     reason_code, expected_version, case_ref) equal the
//                     command's own values (Karryam Admin checks this)
//     scope           one market/organization/zone/tenant (Karryam Admin's
//                     enrolled Bridge scope)

const { randomUUID } = require("node:crypto");

const COMMAND_CAPABILITY = "karryam.referral.command.submit";
const CONTRACT = "referral.admin-command.v1";
const SUBJECT_KIND = "programmes";
const TARGET_TYPE = "referral.programmes";
const REASON_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

// Referral campaign actions (shared/go/admincommand ReferralSpec).
// approval: needs an independent HQ approval (product action request).
const ACTIONS = Object.freeze({
  CREATE_CAMPAIGN_DRAFT: { approval: false, source: "revision", reason: "MARKETING_CAMPAIGN_DRAFT" },
  UPDATE_CAMPAIGN_DRAFT: { approval: false, source: "revision", reason: "MARKETING_CAMPAIGN_DRAFT" },
  PUBLISH_CAMPAIGN_TERMS: { approval: false, source: "terms", reason: "MARKETING_CAMPAIGN_TERMS" },
  SCHEDULE_CAMPAIGN: { approval: true, reason: "MARKETING_CAMPAIGN_SCHEDULE" },
  ACTIVATE_CAMPAIGN: { approval: true, reason: "MARKETING_CAMPAIGN_ACTIVATE" },
  PAUSE_CAMPAIGN: { approval: false, reason: "MARKETING_CAMPAIGN_PAUSE" },
  RESUME_CAMPAIGN: { approval: false, reason: "MARKETING_CAMPAIGN_RESUME" },
  END_CAMPAIGN: { approval: true, reason: "MARKETING_CAMPAIGN_END" },
  CANCEL_CAMPAIGN: { approval: false, reason: "MARKETING_CAMPAIGN_CANCEL" },
  INCREASE_CAMPAIGN_BUDGET: { approval: true, source: "amount", reason: "MARKETING_CAMPAIGN_BUDGET" },
});

/**
 * build({ action, code, expectedVersion, params, scope, programmeId, now, ids })
 * scope: { market, organization, zone, tenant } (single values)
 * Returns the operation-command.v1 object.
 */
function buildCommand({ action, code, expectedVersion, params = {}, scope, programmeId, now = Date.now(), reasonCode, ids = {} }) {
  const spec = ACTIONS[action];
  if (!spec) throw new TypeError("unknown_referral_campaign_action");
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TypeError("expected_version_invalid");
  const reason = reasonCode || spec.reason;
  if (!REASON_CODE.test(reason)) throw new TypeError("reason_code_invalid");
  for (const [key, value] of Object.entries(params)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || typeof value !== "string" || value.length === 0) throw new TypeError("param_invalid:" + key);
  }
  if (Object.keys(params).length > 16) throw new TypeError("too_many_params");
  const commandId = ids.commandId || randomUUID();
  const idempotencyKey = ids.idempotencyKey || `hq-referral-${commandId}`;
  return {
    command_id: commandId,
    idempotency_key: idempotencyKey,
    capability_id: COMMAND_CAPABILITY,
    target: { type: TARGET_TYPE, id: programmeId, expected_version: expectedVersion },
    params: {
      body: {
        contract_version: CONTRACT,
        operation_id: commandId,
        subject_kind: SUBJECT_KIND,
        subject_id: programmeId,
        case_ref: code,
        action,
        expected_version: expectedVersion,
        idempotency_key: idempotencyKey,
        reason_code: reason,
        params,
        approval_id: "",
        requested_at: new Date(now).toISOString(),
      },
    },
    reason_code: reason,
    case_reference: code,
    scope: { market: [scope.market], organization: [scope.organization], zone: [scope.zone], tenant: [scope.tenant] },
  };
}

module.exports = { buildCommand, ACTIONS, COMMAND_CAPABILITY, CONTRACT, SUBJECT_KIND, TARGET_TYPE };
