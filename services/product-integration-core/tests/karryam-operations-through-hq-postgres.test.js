"use strict";

// Sections 10.1.4, 11.3 and 15 acceptance (simulated/CI, not a live Bridge):
//
//   authenticated HQ staff -> HQ RBAC/MFA/scope (PIC) -> request-bound
//   product delegation (HQ sections and HQ approval claims) -> Karryam Admin
//   (sections, capability, risk, runtime availability, HQ approval) ->
//   pinned Bridge adapter (hq_approval staff-assertion claim) -> disposable
//   secure Bridge (mTLS, HMAC v2, Ed25519) -> owner result -> Karryam Admin
//   durable receipt and readback -> authorized HQ response.
//
// Covers an R2 command and an R3 command approved in HQ (build plan C2-C5:
// HQ issues the approval, PIC and Karryam Admin verify it, it is consumed
// once), the HQ product-level operations switch (independent approver),
// operation and audit reads by the original requester only, and fail-closed
// refusals.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const C = require("../../../packages/admin-contracts");
const { available } = require("./helpers/harness");
const { startKarryamThroughHq, SCOPE, ALLOWED } = require("./helpers/karryam-e2e");
const { pgOperations } = require("../../karryam-admin/src/db/operations");
const { pgAudit } = require("../../karryam-admin/src/audit");
const { pgNonceStore } = require("../../karryam-admin/src/security/nonce-store");
const { createGovernanceStore } = require("../../karryam-admin/src/db/governance");
const { contractRevision } = require("../../karryam-admin/src/sync/bridge-consumer");
const R = require("../../karryam-admin/src/bridge/contracts/registry");
const { generatePki } = require("../../../packages/service-clients/tests/helpers/pki");

let opensslOk = true;
try { generatePki({ serverName: "probe.internal" }).cleanup(); } catch { opensslOk = false; }
const skip = (!available() && "PIC_TEST_DATABASE_URL not set (disposable PostgreSQL required)") || (!opensslOk && "openssl unavailable");

const R2 = "karryam.customer.review.submit";
const R3 = "karryam.hq.exports.create";

// HQ sections the requester and the approver hold (customer review is
// "customers", HQ exports are "platform"), as central-admin-api sends them.
const SECTIONS = Object.freeze([{ s: "customers", m: "EDIT" }, { s: "platform", m: "EDIT" }]);

test("governed commands through HQ: R2 and HQ-approved R3, original identity, independent switches, fail closed", { skip, timeout: 240000 }, async (t) => {
  const env = await startKarryamThroughHq(t, {
    configOverrides: { enabledCommands: Object.freeze([R2, R3]) },
    karryamDeps: (pool) => ({ audit: pgAudit(pool), operations: pgOperations(pool), governance: createGovernanceStore(pool), nonceStore: pgNonceStore(pool), dbReady: async () => true }),
  });
  const { h, fake, ka, id } = env;
  const hqRows = (sql, params) => h.pool.query(sql, params).then((r) => r.rows);
  const kaRows = (sql, params) => ka.pool.query(sql, params).then((r) => r.rows);

  // The Bridge's runtime observation that both commands are available.
  await createGovernanceStore(ka.pool).recordCapabilityDiscovery({ registry: R, contractRevision: contractRevision(), staff: { sub: "staff-ops", role: "hq.karryam.read", market: SCOPE.market, organization: SCOPE.organization },
    discovery: { contract_version: "1.0", openapi_sha256: R.summary().source_artifacts.openapi_sha256, capabilities: [{ id: "hq.exports.create", state: "AVAILABLE" }, { id: "customer.review.submit", state: "AVAILABLE" }] } });

  // Staff grants: the requester and an independent approver, both in scope.
  await h.bootstrapPlatformGrant("staff-ops-approver", ["integration.read", "integration.approve", "integration.suspend"]);
  for (const staff of ["staff-ops", "staff-ops-2"]) {
    const g = await h.call("staff-requester", "POST", "/admin/product-integration-grants", { grant_kind: "PRODUCT", product_id: "karryam", staff_id: staff, role: "karryam.ops.viewer", actions: ["product.view", "operation.submit", "operation.read"], scope: ALLOWED });
    assert.equal(g.status, 201, JSON.stringify(g.json));
  }

  const reviewCommand = () => {
    const cid = randomUUID();
    const idem = "idem-" + randomUUID();
    return { command_id: cid, idempotency_key: idem, capability_id: R2, target: { type: "customer", id: "7a1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7", expected_version: 1 },
      params: { body: { contract_version: "customer.admin-review-request.v1", request_id: cid, customer_id: "7a1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7", expected_review_revision: 1, idempotency_key: idem, reason_code: "CUSTOMER_REQUEST", requested_at: new Date().toISOString() } },
      reason_code: "CUSTOMER_REQUEST", case_reference: "case-9", scope: ALLOWED };
  };
  fake.state.handlers["customer.review.submit"] = ({ body }) => {
    const scope = { product: "karryam", ...SCOPE };
    return { result: { operation_id: body.request_id, customer_id: body.customer_id, scope, status: "CONFIRMED", created_at: new Date().toISOString(), as_of: new Date().toISOString(),
      receipt: { contract_version: "customer.admin-review-request.v1", status: "REVIEW_REQUEST_RECORDED", review_request_id: randomUUID(), request_id: body.request_id, customer_id: body.customer_id, idempotency_key: body.idempotency_key, intent_digest: "c".repeat(64), recorded_review_revision: 2, scope, recorded_at: new Date().toISOString() } } };
  };
  fake.state.handlers["hq.exports.create"] = () => ({ result: { export_id: randomUUID(), row_count: 12, download_token: "Z".repeat(43), expires_at: new Date(Date.now() + 600000).toISOString(), plaintext_sha256: "d".repeat(64) } });
  const sent = (cap) => fake.state.requests.filter((r) => r.capability === cap);
  // central-admin-api sends the staff member's HQ sections on every call to a
  // governed product; an HQ approval travels only with the approved command.
  const submit = (who, cmd, opts = {}) => h.call(who, "POST", "/products/karryam/operations", cmd, { ...opts, claims: { sections: SECTIONS, ...(opts.claims || {}) } });
  const nowS = () => Math.floor(h.now() / 1000);
  // What central-admin-api's product action request execution signs once an
  // independent HQ leader approved the exact command (plan C2/C3).
  const hqApproval = (cmd, overrides = {}) => ({ id: randomUUID(), requester: "staff-ops", approver: "staff-ops-2", approved_at: nowS() - 30, expires_at: nowS() - 30 + 86400, command_digest: C.digestOf(cmd), section: "platform", ...overrides });

  await t.test("operations stay off until an independent approver switches them on", async () => {
    const off = await submit("staff-ops", reviewCommand());
    assert.equal(off.status, 403);
    assert.equal(off.json.error.reason, "OPERATIONS_NOT_ENABLED_FOR_PRODUCT");
    assert.equal(sent("customer.review.submit").length, 0);
    assert.equal((await env.step("staff-requester", "/operations/enable", { evidence_ref: "cab:ops-1" })).status, 403, "the registration requester cannot enable operations");
    const byActivator = await env.step("staff-approver", "/operations/enable", { evidence_ref: "cab:ops-1" });
    assert.equal(byActivator.json.error.reason, "INDEPENDENT_APPROVER_REQUIRED");
    assert.equal((await env.step("staff-ops-approver", "/operations/enable", {})).json.error.reason, "EVIDENCE_REQUIRED");
    const on = await env.step("staff-ops-approver", "/operations/enable", { evidence_ref: "cab:ops-1" });
    assert.equal(on.status, 200, JSON.stringify(on.json));
    assert.equal(on.json.data.operations_enabled, true);
    const [decision] = await hqRows(`SELECT decision, actor_id, evidence_ref FROM hq_integration.hq_product_admin_onboarding_approvals WHERE product_admin_id = $1 AND decision = 'OPERATIONS_ENABLED'`, [id]);
    assert.deepEqual(decision, { decision: "OPERATIONS_ENABLED", actor_id: "staff-ops-approver", evidence_ref: "cab:ops-1" });
  });

  let r2;
  await t.test("R2 through HQ: executed once by the owner with the original staff identity; receipt, readback and audit for the requester only", async () => {
    r2 = reviewCommand();
    const res = await submit("staff-ops", r2);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.result.status, "SUCCEEDED");
    assert.equal(sent("customer.review.submit").length, 1);
    assert.equal(sent("customer.review.submit")[0].claims.sub, "staff-ops", "HQ staff identity reaches the Bridge assertion");
    const [op] = await kaRows(`SELECT status, staff_ref, dispatch_count, reason_code FROM karryam_admin.operation_requests WHERE id = $1`, [r2.command_id]);
    assert.deepEqual(op, { status: "SUCCEEDED", staff_ref: "staff-ops", dispatch_count: 1, reason_code: "SOURCE_CONFIRMED" });
    const [fwd] = await hqRows(`SELECT outcome, metadata FROM hq_integration.hq_product_admin_security_audit WHERE action = 'operation.submit.forward' ORDER BY id DESC LIMIT 1`);
    assert.equal(fwd.outcome, "RECORDED");
    assert.equal(fwd.metadata.command_digest, C.digestOf(r2));
    // Retrying through HQ replays; never a second dispatch.
    assert.equal((await submit("staff-ops", r2)).json.result.replay, true);
    assert.equal(sent("customer.review.submit").length, 1);
    // Readback and audit: requester yes, anyone else "not found".
    const read = await h.call("staff-ops", "GET", "/products/karryam/operations/" + r2.command_id);
    assert.equal(read.json.result.status, "SUCCEEDED");
    const audit = await h.call("staff-ops", "GET", "/products/karryam/operations/" + r2.command_id + "/audit");
    assert.deepEqual(audit.json.result.records.map((x) => x.outcome), ["OPERATION_RECORDED", "OPERATION_DISPATCHED", "OPERATION_SUCCEEDED"]);
    assert.equal((await h.call("staff-ops-2", "GET", "/products/karryam/operations/" + r2.command_id)).status, 404);
    assert.equal((await h.call("staff-ops-2", "GET", "/products/karryam/operations/" + r2.command_id + "/audit")).status, 404);
  });

  await t.test("R3 through HQ: refused without an HQ approval, executed once with it, never reused", async () => {
    const cmd = { command_id: randomUUID(), idempotency_key: "idem-" + randomUUID(), capability_id: R3, target: { type: "export", id: "export-request", expected_version: 3 },
      params: { body: { approval_id: "", row_limit: 200 } }, reason_code: "REGULATOR_REQUEST", case_reference: "case-77", scope: ALLOWED };
    // Without an approval: PIC refuses (HQ_APPROVAL_REQUIRED); nothing reaches Karryam Admin or the Bridge.
    const bare = await submit("staff-ops", cmd);
    assert.equal(bare.status, 403);
    assert.equal(bare.json.error.reason, "HQ_APPROVAL_REQUIRED");
    // Approvals that do not fit this staff member and command are refused.
    assert.equal((await submit("staff-ops", cmd, { claims: { approval: hqApproval(cmd, { requester: "staff-ops-2", approver: "staff-ops-3" }) } })).json.error.reason, "APPROVAL_REQUESTER_MISMATCH");
    assert.equal((await submit("staff-ops", cmd, { claims: { approval: hqApproval({ ...cmd, case_reference: "case-78" }) } })).json.error.reason, "APPROVAL_DIGEST_MISMATCH");
    assert.equal((await submit("staff-ops", cmd, { claims: { sections: [{ s: "platform", m: "VIEW" }], approval: hqApproval(cmd) } })).json.error.reason, "APPROVAL_SECTION_NOT_HELD");
    assert.equal(sent("hq.exports.create").length, 0);
    const [{ count: none }] = await kaRows(`SELECT count(*)::int AS count FROM karryam_admin.operation_requests WHERE id = $1`, [cmd.command_id]);
    assert.equal(none, 0, "no intent recorded for refused commands");

    // HQ issues the approval (an independent leader); the requester executes once.
    const approval = hqApproval(cmd);
    const res = await submit("staff-ops", cmd, { claims: { approval } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.result.status, "SUCCEEDED", JSON.stringify(res.json));
    assert.equal(sent("hq.exports.create").length, 1);
    const dispatched = sent("hq.exports.create")[0];
    assert.equal(dispatched.claims.sub, "staff-ops");
    assert.equal(dispatched.claims.hq_approval.approval_id, approval.id, "the HQ approval reaches the Bridge staff assertion");
    assert.equal(dispatched.claims.hq_approval.requester_ref, "staff-ops");
    assert.equal(dispatched.claims.hq_approval.approver_ref, "staff-ops-2");
    assert.equal(dispatched.claims.hq_approval.command_digest, C.digestOf(cmd));
    assert.equal(JSON.stringify(res.json).includes("Z".repeat(43)), false, "single-use download token never returned through HQ");
    const [consumed] = await kaRows(`SELECT operation_id, requester_ref, approver_ref, section, command_digest FROM karryam_admin.hq_approval_consumptions WHERE approval_id = $1`, [approval.id]);
    assert.deepEqual(consumed, { operation_id: cmd.command_id, requester_ref: "staff-ops", approver_ref: "staff-ops-2", section: "platform", command_digest: C.digestOf(cmd) });
    const [fwd] = await hqRows(`SELECT outcome, metadata FROM hq_integration.hq_product_admin_security_audit WHERE action = 'operation.submit.forward' ORDER BY id DESC LIMIT 1`);
    assert.equal(fwd.outcome, "RECORDED");
    assert.equal(fwd.metadata.command_digest, approval.command_digest);

    // Single use: the same approval never runs again, for this or any other command.
    const again = await submit("staff-ops", cmd, { claims: { approval } });
    assert.equal(again.status, 403);
    assert.equal(again.json.error.reason, "APPROVAL_ALREADY_USED");
    const other = { ...cmd, command_id: randomUUID(), idempotency_key: "idem-" + randomUUID() };
    assert.equal((await submit("staff-ops", other, { claims: { approval } })).json.error.reason, "APPROVAL_DIGEST_MISMATCH");
    assert.equal((await submit("staff-ops", other, { claims: { approval: { ...approval, command_digest: C.digestOf(other) } } })).json.error.reason, "APPROVAL_ALREADY_USED");
    // The local approval path is gone: an approval_ref in the command is refused by Karryam Admin.
    const legacy = { ...cmd, command_id: randomUUID(), idempotency_key: "idem-" + randomUUID(), params: { ...cmd.params, approval_ref: randomUUID() } };
    const refused = await submit("staff-ops", legacy, { claims: { approval: hqApproval(legacy) } });
    assert.equal(refused.json.error && refused.json.error.reason, "PARAMS_INVALID", JSON.stringify(refused.json));
    assert.equal(sent("hq.exports.create").length, 1);
  });

  await t.test("fail closed: missing MFA, scope outside the grant, and operations switched off again", async () => {
    assert.equal((await submit("staff-ops", reviewCommand(), { mfa: false })).json.error.reason, "RECENT_MFA_REQUIRED");
    const outside = reviewCommand();
    outside.scope = { ...ALLOWED, tenant: ["tenant-b"] };
    assert.equal((await submit("staff-ops", outside)).json.error.reason, "SCOPE_DENIED");
    assert.equal((await env.step("staff-ops-approver", "/operations/disable", {})).json.error.reason, "REASON_CODE_REQUIRED");
    const off = await env.step("staff-ops-approver", "/operations/disable", { reason_code: "INCIDENT_FREEZE" });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    const after = await submit("staff-ops", reviewCommand());
    assert.equal(after.json.error.reason, "OPERATIONS_NOT_ENABLED_FOR_PRODUCT");
    assert.equal(sent("customer.review.submit").length, 1);
    // A direct database switch-on without a reviewed revision is refused.
    await assert.rejects(h.pool.query(`UPDATE hq_integration.hq_product_admins SET operations_enabled = true WHERE id = $1`, [id]), /reviewed revision/);
  });
});
