"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { reconcileInstallation } = require("../scripts/reconcile-installation");

function setup() {
  const scope = { market:["NG"], organization:["test"], zone:["z"], tenant:["tenant"] };
  const registration = { product_id:"demo", environment:"staging", allowed_scope:scope };
  const subject = { staffId:"operator:root@unit" };
  const permit = { digest:"signed-doc", decision:{ ...registration, allow_scoped_readonly_subscriptions:true,
    readonly_subscription_datasets:["demo.stats"], readonly_subscription_department:"operations" } };
  const row = { ...registration, requested_by:subject.staffId, id:"id", revision:2, lifecycle_status:"REQUESTED", drift_status:"NONE" };
  const dataset = { id:"d", dataset_id:"demo.stats", version:"1.0.0", approval_status:"PROPOSED", authorized_departments:["operations"] };
  const detail = { registration:row, contracts:[{catalog_digest:"signed"}], history:[], datasets:[dataset], subscriptions:[] };
  const move = state => async (actor,id,input) => {
    assert.equal(input.expected_revision,row.revision++);
    if (state === "CERTIFIED_STAGING") assert.equal(input.evidence_ref,"signed-setup:signed-doc:manifest");
    row.lifecycle_status=state;
  };
  const workflow = {
    request:async()=>row, get:async()=>detail, verifyIdentity:move("IDENTITY_VERIFIED"),
    validateContract:move("CONTRACT_VALIDATED"), reviewPolicy:move("POLICY_REVIEWED"),
    approveDataset:async()=>{ dataset.approval_status="APPROVED"; },
    certifyStaging:move("CERTIFIED_STAGING"), approve:move("ENABLED"),
    createSubscription:async(actor,id,input)=>detail.subscriptions.push({ ...input, status:"ACTIVE", dataset_row_id:"d" }),
  };
  return { workflow, row, detail, registration, permit, subject, inspect:async()=>({catalogDigest:"signed",manifestDigest:"manifest"}) };
}

test("delegated installation resumes after network loss and never duplicates a subscription", async () => {
  const f=setup();
  await assert.rejects(reconcileInstallation({ ...f, inspect:async()=>{throw new Error("offline");} }),/offline/);
  assert.equal(f.row.lifecycle_status,"CONTRACT_VALIDATED");
  for (let i=0;i<2;i++) assert.equal((await reconcileInstallation({...f,existingId:"id"})).lifecycle_status,"ENABLED");
  assert.equal(f.detail.subscriptions.length,1);
  f.detail.subscriptions[0].enabled=false;
  await assert.rejects(reconcileInstallation({...f,existingId:"id"}), /SUBSCRIPTION_HELD/);
});

test("delegated installation refuses changed catalog, revoked scope and suspension", async () => {
  const f=setup();
  await assert.rejects(reconcileInstallation({...f,inspect:async()=>({catalogDigest:"other"})}),/DRIFT/);
  f.row.lifecycle_status="SUSPENDED";
  await assert.rejects(reconcileInstallation({...f,existingId:"id"}),/HELD/);
  f.permit.decision.allow_scoped_readonly_subscriptions=false;
  await assert.rejects(reconcileInstallation(f),/NOT_DELEGATED/);
});

test("monitoring discards stale, cross-product or invalid maintenance reports", () => {
  const { parseReport } = require("../src/monitoring/maintenance");
  const row = { product_id:"demo", environment:"staging" };
  const report = { product:"demo", environment:"staging", renewal:"PENDING", worker:"held", observed:2, private:"secret" };
  assert.deepEqual(parseReport(report,row,3000),{ renewal:"PENDING", worker:"held", observed_at:new Date(2000).toISOString(), certificate_expires_at:null });
  for (const change of [{product:"other"},{environment:"production"},{observed:4},{worker:"random"}])
    assert.equal(parseReport({...report,...change},row,3000),null);
  assert.equal(parseReport(report,row,903000),null);
});
