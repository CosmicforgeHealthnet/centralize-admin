"use strict";

// HQ verification inbox on real PostgreSQL: the Prisma store (observed
// upserts that never move backwards, concurrent syncs), the one-open-decision
// index, compare-and-set transitions, the integrity constraints and the new
// audit actions. Needs VERIFICATION_INBOX_TEST_DATABASE_URL pointing at a
// disposable database that already has the manual migrations applied (for
// example the database kept by
// `node scripts/social-operations/db-replay-verify.js --keep`).
// The test never creates or drops databases.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const URL_ = process.env.VERIFICATION_INBOX_TEST_DATABASE_URL || "";
const skip = !URL_ && "VERIFICATION_INBOX_TEST_DATABASE_URL not set (migrated disposable PostgreSQL required)";

test("inbox store, open-decision index and constraints on PostgreSQL", { skip, timeout: 60000 }, async (t) => {
  const { PrismaClient } = require("../src/generated/admin-client");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const { createInboxStore } = require("../src/modules/verification/inbox/inbox.store");
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL_ }) });
  await client.$connect();
  t.after(() => client.$disconnect());
  const store = createInboxStore(client);
  const scope = { market: "ng-lagos", organization: "karryam", zone: "lagos-island", tenant: "default" };
  const ref = "case-" + randomUUID();
  const fields = (over = {}) => ({ caseKind: "provider-cases", caseReference: ref, sourceService: "driver-dispatch-delivery-service", subjectType: "DISPATCH_RIDER", subjectId: "rider-1",
    organizationId: null, status: "PENDING_REVIEW", sourceVersion: 2, reasonCode: null, documentRefs: [{ kind: "media_object", reference: "m-1" }], snapshotEtag: null,
    sourceCreatedAt: new Date("2026-12-01T00:00:00Z"), sourceUpdatedAt: new Date("2026-12-02T00:00:00Z"), ...over });
  const at = (s) => new Date(Date.UTC(2026, 11, 5, 9, 0, s));

  // Concurrent first observations of one case: exactly one row.
  const first = await Promise.all([1, 2, 3, 4].map((i) => store.upsertObserved("karryam", fields(), scope, "resource:test", at(i))));
  assert.equal(first.filter((r) => r === "INSERTED").length, 1);
  const row = await store.findCaseByKey("karryam", "provider-cases", ref);
  assert.equal(row.rowVersion, 1);
  assert.equal(row.lastObservedAt.toISOString(), at(4).toISOString());
  await store.upsertObserved("karryam", fields(), scope, "resource:test", at(0));
  await store.upsertObserved("karryam", fields({ sourceVersion: 1 }), scope, "resource:test", at(1));
  assert.equal((await store.findCase(row.id)).lastObservedAt.toISOString(), at(4).toISOString());
  assert.deepEqual(row.documentRefs, [{ kind: "media_object", reference: "m-1" }]);
  assert.equal(await store.upsertObserved("karryam", fields(), scope, "resource:test", at(10)), "UNCHANGED");
  assert.equal(await store.upsertObserved("karryam", fields({ sourceVersion: 1, status: "SUBMITTED" }), scope, "resource:test", at(11)), "STALE");
  assert.equal((await store.findCase(row.id)).status, "PENDING_REVIEW", "never moves backwards");
  assert.equal(await store.upsertObserved("karryam", fields({ sourceVersion: 3, status: "REJECTED" }), scope, "resource:test", at(12)), "UPDATED");
  const updated = await store.findCase(row.id);
  assert.deepEqual([updated.status, updated.sourceVersion, updated.rowVersion], ["REJECTED", 3, 2]);
  assert.equal(updated.lastObservedAt.toISOString(), at(12).toISOString());
  assert.ok((await store.listCases({ products: ["karryam"], subjectType: "DISPATCH_RIDER", status: "REJECTED", limit: 50 })).some((c) => c.id === row.id));
  assert.ok(!(await store.listCases({ products: ["cfmeet"], limit: 50 })).some((c) => c.id === row.id));

  // Decisions: one open per case; compare-and-set; constraints.
  const digest = "sha256:" + "b".repeat(64);
  const base = { caseId: row.id, productId: "karryam", action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", note: "Expired", mode: "DIRECT", status: "SUBMITTING", expectedVersion: 3, capabilityId: "karryam.verification.command.submit", commandDigest: digest, requesterId: "lead-pg" };
  const d1 = await store.createDecision({ ...base, commandId: randomUUID() });
  await assert.rejects(() => store.createDecision({ ...base, commandId: randomUUID() }), (e) => e.code === "P2002", "a second open decision is refused");
  assert.equal(await store.transitionDecision(d1.id, "SUBMITTING", { status: "SUBMITTED", operationId: d1.commandId }), 1);
  assert.equal(await store.transitionDecision(d1.id, "SUBMITTING", { status: "FAILED" }), 0);
  assert.equal((await store.openDecisions(row.id)).length, 1);
  await assert.rejects(() => store.transitionDecision(d1.id, "SUBMITTED", { status: "CONFIRMED" }), /CHK_hq_verification_decisions_confirmed/);
  assert.equal(await store.transitionDecision(d1.id, "SUBMITTED", { status: "CONFIRMED", confirmedAt: new Date(), confirmedStatus: "REJECTED", confirmedVersion: 4 }), 1);
  const d2 = await store.createDecision({ ...base, commandId: randomUUID(), status: "FAILED" });
  assert.equal((await store.listDecisions(row.id)).length, 2);

  const refused = async (data, name) => assert.rejects(() => client.hqVerificationDecision.create({ data: { ...base, commandId: randomUUID(), status: "FAILED", ...data } }), new RegExp(name));
  await refused({ action: "SET_STATUS" }, "CHK_hq_verification_decisions_action");
  await refused({ mode: "MAGIC" }, "CHK_hq_verification_decisions_mode");
  await refused({ status: "DONE" }, "CHK_hq_verification_decisions_status");
  await refused({ commandDigest: "abc" }, "CHK_hq_verification_decisions_digest");
  await refused({ mode: "APPROVAL" }, "CHK_hq_verification_decisions_approval");
  await refused({ actionRequestId: randomUUID() }, "CHK_hq_verification_decisions_approval");
  await refused({ expectedVersion: -1 }, "CHK_hq_verification_decisions_version");
  await refused({ commandId: d2.commandId }, "UQ_hq_verification_decisions_command|Unique constraint");
  await assert.rejects(() => client.hqVerificationCase.create({ data: { productId: "karryam", caseKind: "x", caseReference: randomUUID(), sourceService: "s", subjectType: "OTHER", status: "S", scopeMarket: "m", scopeOrganization: "o", observedVia: "v", firstObservedAt: at(5), lastObservedAt: at(1) } }), /CHK_hq_verification_cases_observed/);
  await assert.rejects(() => client.hqVerificationCase.delete({ where: { id: row.id } }), /FK_hq_verification_decisions_case|Foreign key|violates/i, "a case with decisions cannot be deleted");

  for (const action of ["VERIFICATION_INBOX_SYNCED", "VERIFICATION_CASE_DECISION_REQUESTED", "VERIFICATION_CASE_DECISION_SUBMITTED", "VERIFICATION_CASE_DECISION_FAILED", "VERIFICATION_CASE_DECISION_READBACK"]) {
    const audit = await client.auditLog.create({ data: { action, targetId: row.id, targetType: "hq_verification_decision" } });
    assert.equal(audit.action, action);
  }
});
