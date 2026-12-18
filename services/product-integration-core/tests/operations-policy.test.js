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

for (const automated of [true, false]) test(automated
  ? "signed maintenance serializes competing workers and respects disabled operations"
  : "staging staff can review, certify, activate and switch their own registration with exact grants", { skip: !DB.available() }, async (t) => {
  const db = await DB.createDisposableDatabase();
  t.after(() => db.drop());
  const actor = randomUUID(), id = randomUUID(), now = Date.now();
  const subject = { staffId: actor, sessionId: randomUUID(), authTime: Math.floor(now / 1000) - 5, mfaAt: Math.floor(now / 1000) - 1 };
  const ctx = { correlationId: randomUUID() };
  const C = require("../../../packages/admin-contracts");
  const T = require("../../../packages/admin-contracts/src/testing");
  const policy = require("../src/config/direct-staff.json");
  const signer = T.generateSigner("test-key");
  const target = { productId: "karryam", environment: "staging" };
  const manifest = T.sampleManifest({ ...target, serviceInstanceId: "operator-test-1", revision: 2,
    datasets: [T.sampleDataset({ dataset_id: "karryam.support_operations" })] });
  Object.assign(manifest.capabilities[1], { id: policy.capability, requires_recent_mfa: true, requires_independent_approval: false, approval_actions: [] });
  let signed = C.signManifest(manifest, { privateKey: signer.privateKey, kid: signer.kid });
  const { product_id, protocol, capabilities, datasets, event_families } = structuredClone(manifest);
  capabilities[1].approval_actions = [...policy.legacy];
  const previous = { product_id, protocol, capabilities, datasets, event_families };
  t.mock.method(require("../../../packages/service-clients"), "createProductAdminClient", () => ({
    getManifest: async () => ({ status: 200, json: { result: signed } }),
    getHealthReady: async () => ({ status: 200 }),
  }));
  const config = { pool: db.pool, endpoints: new Map([["test", target]]), trustStore: T.trustEntry(signer, target), environment: "staging", now: () => now };
  const workflow = createOnboarding(config);
  const scope = { market: ["NG-LAG"], organization: ["karryam-staging"], zone: ["NG-LAG-MAIN"], tenant: ["karryam-staging-operations"] };
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admins(id,product_id,display_name,service_instance_id,environment,endpoint_ref,workload_identity,approved_signer_kid,allowed_scope,lifecycle_status,requested_by) VALUES($1,'karryam','Test Karryam','operator-test-1','staging','test','cf://staging/product-admin/karryam','test-key',$2,'CONTRACT_VALIDATED',$3)`, [id, JSON.stringify(scope), actor]);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_grants(id,grant_kind,staff_id,effect,actions,granted_by) VALUES($1,'PLATFORM',$2,'ALLOW',ARRAY['integration.verify','integration.review','integration.certify','integration.approve','integration.suspend'],'test-fixture')`, [randomUUID(), actor]);
  await workflow.reviewPolicy(subject, id, { expected_revision: 1 }, ctx);
  const contractId = randomUUID(), datasetId = randomUUID(), digest = "sha256:" + "a".repeat(64);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_contracts
    (id,product_admin_id,revision,protocol_major,protocol_minor,manifest_revision,manifest_digest,catalog_digest,build_sha,catalog,status,validated_by)
    VALUES($1,$2,3,1,0,1,$3,$3,'abcdef1',$5,'VALIDATED',$4)`, [contractId,id,digest,actor,JSON.stringify(previous)]);
  await db.migClient.query(`INSERT INTO hq_integration.hq_product_admin_datasets
    (id,product_admin_id,contract_id,dataset_id,version,schema_id,schema_digest,privacy_class,scope_dimensions,authorized_departments,semantic_grain,units,freshness_target_seconds,lineage,allowed_fields,metrics,retention_days,approval_status,approved_by,approved_at)
    VALUES($1,$2,$3,'karryam.support_operations','1.0.0','support',$4,'INTERNAL',ARRAY['market','organization','zone','tenant'],ARRAY['support','operations'],'DAY',ARRAY['count'],3600,'{}','[]','[]',90,'APPROVED',$5,now())`, [datasetId,id,contractId,datasets[0].schema_digest,actor]);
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
  const health = require("../src/registry/health").createHealthChecker(config);
  assert.equal((await health.checkAll())[0].drift_status, "ADDITIVE_PENDING_REVIEW");
  const { integrationStatus } = require("../src/monitoring");
  const observation = (await integrationStatus(db.pool, id)).signed_build;
  assert.equal(observation.build_sha, manifest.build_sha);
  assert.deepEqual(observation.changes, ["STAGING_DIRECT_VERIFICATION"]);
  if (automated) {
    const { createMaintenance } = require("../src/onboarding/service");
    const maintain = createMaintenance(config);
    assert.equal(await maintain("unknown"), false);
    await assert.rejects(workflow.proposeContractRevision({ ...subject, staffId: "service:pic-contract-maintenance" }, id, ctx), e => e.status === 403);
    const results = await Promise.all([maintain("karryam"), maintain("karryam")]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(await createMaintenance(config)("karryam"), false);
    const { rows } = await db.pool.query("SELECT actor_type, metadata FROM hq_integration.hq_product_admin_security_audit WHERE action='integration.contract.activate'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_type, "SERVICE");
    assert.match(rows[0].metadata.evidence_ref, /^direct-verification-v1:/);
    assert.equal((await db.pool.query("SELECT operations_enabled FROM hq_integration.hq_product_admins")).rows[0].operations_enabled, false);
    const revised = structuredClone(manifest);
    revised.manifest_revision++;
    revised.capabilities[0].description = "Inspect already approved metrics";
    signed = C.signManifest(revised, { privateKey: signer.privateKey, kid: signer.kid });
    assert.equal((await health.checkAll())[0].drift_status, "ADDITIVE_PENDING_REVIEW");
    assert.equal(await maintain("karryam"), true);
    assert.equal((await db.pool.query("SELECT revision FROM hq_integration.hq_product_admin_contracts WHERE status='ACTIVE'")).rows[0].revision,5);
  } else {
    const proposal = await workflow.proposeContractRevision(subject, id, ctx);
    assert.equal(proposal.activation.allowed, false);
    await assert.rejects(workflow.activateContract(subject, id, proposal.contract_id, { expected_revision: off.revision }, ctx), /CONTRACT_NOT_CERTIFIED/);
    await workflow.certifyContract(subject, id, proposal.contract_id, { evidence_ref: "test:direct-review" }, ctx);
    await workflow.activateContract(subject, id, proposal.contract_id, { expected_revision: off.revision }, ctx);
  }
  assert.equal((await health.checkAll())[0].drift_status, "NONE");
  assert.deepEqual((await integrationStatus(db.pool, id)).signed_build.changes, []);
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

test("deployment policy denies scope, MFA, permission, product and parent revision changes", () => {
  const { evidenceFor } = require("../src/config/maintenance");
  const { product, capability, legacy } = require("../src/config/direct-staff.json");
  const catalog = { product_id: product, capabilities: [{ id: capability, approval_actions: legacy, requires_recent_mfa: true, requires_independent_approval: false }], datasets: [] };
  const next = structuredClone(catalog);
  next.capabilities[0].approval_actions = [];
  const proof = (candidate, revision = 3, env = "staging", id = product) => evidenceFor(env, id, { revision, catalog }, candidate, "digest");
  assert.ok(proof(next));
  assert.equal(evidenceFor("staging", product, null, next, "digest"), null);
  for (const change of [{ product_id: "alien" }, { capabilities: [] }, ...[
    { requires_recent_mfa: false }, { requires_independent_approval: true }, { approval_actions: [] },
  ].map(change => ({ capabilities: [{ ...catalog.capabilities[0], ...change }] }))]) {
    assert.equal(evidenceFor("staging", product, { revision: 3, catalog: { ...catalog, ...change } }, next, "digest"), null);
  }
  assert.equal(proof(next, 4), null);
  assert.equal(proof(next, 3, "production"), null);
  assert.equal(proof(next, 3, "staging", "other"), null);
  assert.equal(proof({ ...next, datasets: ["extra"] }), null);
  for (const change of [{ requires_recent_mfa: false }, { scope: "*" }, { permission: "extra" }])
    assert.equal(proof({ ...next, capabilities: [{ ...next.capabilities[0], ...change }] }), null);
});

test("every staging product may refresh read descriptions only", () => {
  const { evidenceFor } = require("../src/config/maintenance");
  const catalog = { product_id:"demo", capabilities:[{kind:"READ",description:"before"},{kind:"COMMAND",description:"before"}] };
  const proof = next => evidenceFor("staging","demo",{id:"parent",catalog},next,"digest");
  const next=structuredClone(catalog);
  assert.equal(proof(next),null);
  next.capabilities[0].description="after";
  assert.equal(proof(next),"read-description-v1:parent:digest");
  next.capabilities[1].description="after";
  assert.equal(proof(next),null);
  assert.equal(proof({...catalog,capabilities:[]}),null);
});
