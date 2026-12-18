"use strict";

const policy = require("./direct-staff.json");

// Staff lifecycle policy. Never use for delegated operator permits.
function allowsDirectEnable(environment, productId) {
  return environment === "staging" && productId === policy.product;
}

// Evaluate only the known policy delta against a fresh comparison. Never
// change either signed catalog, or accept a reduction of any other control.
function compareVerificationMigration(compare, before, after) {
  const id = policy.capability;
  const old = before.capabilities.find((c) => c.id === id);
  const next = after.capabilities.find((c) => c.id === id);
  const legacy = policy.legacy;
  if (before.product_id !== policy.product || after.product_id !== policy.product ||
      JSON.stringify(old?.approval_actions) !== JSON.stringify(legacy) ||
      !Array.isArray(next?.approval_actions) || next.approval_actions.length ||
      next.requires_recent_mfa !== true || next.requires_independent_approval !== false) return compare(before, after);
  const result = compare({ ...before, capabilities: before.capabilities.map((c) => c === old ? { ...c, approval_actions: [] } : c) }, after);
  if (result.decision === "BREAKING") return result;
  return { decision: "COMPATIBLE_ADDITIVE", changes: [...result.changes,
    { severity: "ADDITIVE", kind: "STAGING_DIRECT_VERIFICATION", path: "capabilities." + id }] };
}

module.exports = { allowsDirectEnable, compareVerificationMigration };
