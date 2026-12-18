"use strict";

const { isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const verification = require("./direct-staff.json");

// Deployment-controlled policy. No manifest, HTTP request or database row
// can enroll a product or add an allowed delta.
const policies = [{
  environment: "staging", product: verification.product, revision: 3,
  capability: verification.capability, from: verification.legacy, to: [],
  id: "direct-verification-v1",
}];

function policyFor(environment, product) {
  return policies.find(p => p.environment === environment && p.product === product);
}

function evidenceFor(environment, product, active, next, digest) {
  if (environment !== "staging" || !active || active.catalog.product_id !== product) return null;
  const display = structuredClone(active.catalog);
  for (const [i, cap] of display.capabilities.entries()) {
    const description = next.capabilities[i]?.description;
    if (cap.kind === "READ" && typeof description === "string") cap.description = description;
  }
  if (isDeepStrictEqual(display, next) && !isDeepStrictEqual(display, active.catalog))
    return "read-description-v1:" + active.id + ":" + digest;
  const policy = policyFor(environment, product);
  if (!policy || active.revision !== policy.revision) return null;
  const expected = structuredClone(active.catalog);
  const matches = expected.capabilities.filter(c => c.id === policy.capability);
  const cap = matches[0];
  if (matches.length !== 1 || cap.requires_recent_mfa !== true || cap.requires_independent_approval !== false ||
      !isDeepStrictEqual(cap.approval_actions, policy.from)) return null;
  cap.approval_actions = policy.to;
  if (!isDeepStrictEqual(expected, next)) return null;
  return policy.id + ":" + createHash("sha256").update(JSON.stringify(policy)).digest("hex") + ":" + digest;
}

module.exports = { evidenceFor };
