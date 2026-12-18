"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { allowsDirectEnable } = require("../src/config/operations");

test("direct operations enable is limited to the designated staging product", () => {
  assert.equal(allowsDirectEnable("staging", "karryam"), true);
  for (const environment of ["production", "test", "development", undefined]) {
    assert.equal(allowsDirectEnable(environment, "karryam"), false);
  }
  for (const product of ["other", "karryam-demo", undefined]) {
    assert.equal(allowsDirectEnable("staging", product), false);
  }
});

const DB = require("./helpers/db");
const { randomUUID } = require("node:crypto");
const { createOnboarding } = require("../src/onboarding/service");

test("staging staff can review, certify, activate and switch their own registration with exact grants", { skip: !DB.available() }, async (t) => {
  const db = await DB.createDisposableDatabase();
  t.after(() => db.drop());
  const actor = randomUUID(), id = randomUUID(), now = Date.now();
  const subject = { staffId: actor, sessionId: randomUUID(), authTime: Math.floor(now / 1000) - 5, mfaAt: Math.floor(now / 1000) - 1 };
  const ctx = { correlationId: randomUUID() };
  const workflow = createOnboarding({ pool: db.pool, endpoints: new Map(), trustStore: {}, environment: "staging", now: () => now });
  const scope = { market: ["NG-LAG"], organization: ["karryam-staging"], zone: ["NG-LAG-MAIN"], tenant: ["karryam-staging-operations"] };
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admins(id,product_id,display_name,service_instance_id,environment,endpoint_ref,workload_identity,approved_signer_kid,allowed_scope,lifecycle_status,requested_by) VALUES($1,'karryam','Test Karryam','operator-test-1','staging','test','cf://staging/product-admin/karryam','test-key',$2,'CONTRACT_VALIDATED',$3)`, [id, JSON.stringify(scope), actor]);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_grants(id,grant_kind,staff_id,effect,actions,granted_by) VALUES($1,'PLATFORM',$2,'ALLOW',ARRAY['integration.review','integration.certify','integration.approve','integration.suspend'],'test-fixture')`, [randomUUID(), actor]);
  await workflow.reviewPolicy(subject, id, { expected_revision: 1 }, ctx);
  const contractId = randomUUID(), datasetId = randomUUID(), digest = "sha256:" + "a".repeat(64);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_contracts
    (id,product_admin_id,revision,protocol_major,protocol_minor,manifest_revision,manifest_digest,catalog_digest,build_sha,catalog,status,validated_by)
    VALUES($1,$2,1,1,0,1,$3,$3,'abcdef1',$5,'VALIDATED',$4)`, [contractId,id,digest,actor,JSON.stringify({datasets:[{dataset_id:'karryam.support_operations',version:'1.0.0',schema_digest:digest}]})]);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_datasets
    (id,product_admin_id,contract_id,dataset_id,version,schema_id,schema_digest,privacy_class,scope_dimensions,authorized_departments,semantic_grain,units,freshness_target_seconds,lineage,allowed_fields,metrics,retention_days,approval_status,approved_by,approved_at)
    VALUES($1,$2,$3,'karryam.support_operations','1.0.0','support',$4,'INTERNAL',ARRAY['market','organization','zone','tenant'],ARRAY['support','operations'],'DAY',ARRAY['count'],3600,'{}','[]','[]',90,'APPROVED',$5,now())`, [datasetId,id,contractId,digest,actor]);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_onboarding_approvals(product_admin_id,decision,actor_id,contract_id) VALUES($1,'CONTRACT_VALIDATED',$2,$3)`,[id,actor,contractId]);
  await db.migClient.query(`UPDATE hq_integration.hq_product_admins SET identity_verified_at=now(),manifest_expires_at=now()+interval '10 minutes' WHERE id=$1`,[id]);
  await workflow.certifyStaging(subject, id, { expected_revision: 2, evidence_ref: "test:cert" }, ctx);
  await workflow.approve(subject, id, { expected_revision: 3 }, ctx);
  const enable = { expected_revision: 4, enabled: true, evidence_ref: "test:enable" };
  await assert.rejects(workflow.setOperations({ ...subject, staffId: randomUUID() }, id, enable, ctx), e => e.status === 403);
  await assert.rejects(workflow.setOperations(subject, id, { ...enable, evidence_ref: "" }, ctx), /EVIDENCE_REQUIRED/);
  const on = await workflow.setOperations(subject, id, enable, ctx);
  assert.equal(on.operations_enabled, true);
  await assert.rejects(workflow.setOperations(subject, id, enable, ctx), /STALE_REVISION/);
  const off = await workflow.setOperations(subject, id, { expected_revision: on.revision, enabled: false, reason_code: "TEST_STOP" }, ctx);
  assert.equal(off.operations_enabled, false);
  const audit = await db.pool.query("SELECT actor_id FROM hq_integration.hq_product_admin_security_audit WHERE action IN ('integration.operations.enable','integration.operations.disable')");
  assert.deepEqual(audit.rows.map(r => r.actor_id), [actor, actor]);
});

test("only the exact legacy list can migrate, still requiring review and MFA", () => {
  const C = require("../../../packages/admin-contracts");
  const { sampleManifest } = require("../../../packages/admin-contracts/src/testing");
  const policy = require("../src/config/direct-staff.json");
  const { compareVerificationMigration } = require("../src/config/operations");
  const before = sampleManifest();
  before.product_id = policy.product;
  Object.assign(before.capabilities[1], { id: policy.capability, requires_recent_mfa: true, requires_independent_approval: false, approval_actions: [...policy.legacy] });
  const after = structuredClone(before);
  after.capabilities[1].approval_actions = [];
  const compare = () => compareVerificationMigration(C.compareCatalogs, before, after);
  assert.equal(C.activationDecision(compare()).allowed, false);
  assert.equal(C.activationDecision(compare(), { reviewed: true }).allowed, true);
  after.capabilities[1].requires_recent_mfa = false;
  assert.equal(compare().decision, "BREAKING");
  after.capabilities[1].requires_recent_mfa = true;
  // An unrelated removal must still block activation in the same revision.
  const removed = after.capabilities.shift();
  assert.equal(compare().decision, "BREAKING");
  after.capabilities.unshift(removed);
  before.capabilities[1].approval_actions.push("OTHER");
  assert.equal(compare().decision, "BREAKING");
});
