"use strict";

// Restricted workflows come from createOnboarding with a live signed permit.
// Every step re-authorizes it (including revocation) and rechecks the row.
// This orchestrator has no operation, grant, resume or rejection methods.
const { equalScope } = require("../src/onboarding/operator");

async function reconcileInstallation({ workflow, registration, permit, subject, ctx, existingId, inspect }) {
  const d = permit.decision;
  if (!d.allow_scoped_readonly_subscriptions || !workflow.createSubscription ||
      d.readonly_catalog_activation || d.product_id !== registration.product_id ||
      !equalScope(registration.allowed_scope, d.allowed_scope)) throw new Error("INSTALLATION_NOT_DELEGATED");
  const ids = d.readonly_subscription_datasets;
  const id = existingId || (await workflow.request(subject, registration, ctx)).id;
  for (let step = 0; step < 10 + 2 * ids.length; step++) {
    const { registration: row, contracts, datasets, subscriptions, history } = await workflow.get(subject, id, ctx);
    if (row.requested_by !== subject.staffId || row.operations_enabled ||
        Object.entries(registration).some(([k,v]) => k !== "allowed_scope" && row[k] !== v) ||
        !equalScope(row.allowed_scope, d.allowed_scope) ||
        history.some(h => h.actor_id !== subject.staffId || h.to_status === "SUSPENDED"))
      throw new Error("INSTALLATION_STATE_CONFLICT");
    const state = row.lifecycle_status;
    const input = { expected_revision: row.revision };
    if (state === "REQUESTED") {
      await workflow.verifyIdentity(subject, id, input, ctx);
      continue;
    }
    if (state === "IDENTITY_VERIFIED") {
      await workflow.validateContract(subject, id, input, ctx);
      continue;
    }
    if (!["CONTRACT_VALIDATED","POLICY_REVIEWED","CERTIFIED_STAGING","ENABLED"].includes(state) ||
        contracts.length !== 1 || row.drift_status !== "NONE") throw new Error("INSTALLATION_HELD");
    const verified = await inspect(row);
    if (verified.catalogDigest !== contracts[0].catalog_digest) throw new Error("INSTALLATION_DRIFT");
    input.evidence_ref = "signed-setup:" + permit.digest + ":" + verified.manifestDigest;
    const desired = ids.map(dataset => datasets.find(ds => ds.dataset_id === dataset && ds.version === "1.0.0"));
    if (desired.some(ds => !ds || !ds.authorized_departments.includes(d.readonly_subscription_department) ||
      !["PROPOSED","APPROVED"].includes(ds.approval_status))) throw new Error("INSTALLATION_DATASET_DENIED");
    const pending = desired.find(ds => ds.approval_status === "PROPOSED");
    if (state === "CONTRACT_VALIDATED") await workflow.reviewPolicy(subject, id, input, ctx);
    else if (pending && state === "POLICY_REVIEWED")
      await workflow.approveDataset(subject, id, pending.dataset_id, { version: pending.version, decision: "APPROVE" }, ctx);
    else if (pending) throw new Error("INSTALLATION_DATASET_DENIED");
    else if (state === "POLICY_REVIEWED") await workflow.certifyStaging(subject, id, input, ctx);
    else if (state === "CERTIFIED_STAGING") await workflow.approve(subject, id, input, ctx);
    else {
      if (subscriptions.some(s => !s.enabled || s.status !== "ACTIVE" ||
          s.consumer_department !== d.readonly_subscription_department ||
          !desired.some(ds => ds.id === s.dataset_row_id))) throw new Error("INSTALLATION_SUBSCRIPTION_HELD");
      const missing = desired.find(ds => !subscriptions.some(s => s.dataset_row_id === ds.id));
      if (!missing) return row;
      await workflow.createSubscription(subject, id, { dataset_id: missing.dataset_id, version: missing.version,
        consumer_department: d.readonly_subscription_department, allowed_scope: d.allowed_scope, enabled: true }, ctx);
    }
  }
  throw new Error("INSTALLATION_PROGRESS_LIMIT");
}

module.exports = { reconcileInstallation };
