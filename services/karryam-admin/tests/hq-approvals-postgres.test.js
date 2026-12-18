"use strict";

// HQ approvals on disposable PostgreSQL (migration 005, plan C2/C4): an HQ
// approval is consumed exactly once, durably, in the same transaction as the
// operation intent, even under concurrency; the consumption record is
// append-only and enforces approver independence and a 24-hour lifetime; the
// retired certification and local approval tables are read-only.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { migrate } = require("../scripts/migrate");
const { pgOperations } = require("../src/db/operations");
const { ADMIN_URL, createDisposable } = require("./helpers/pgdb");

const rejects = (p, re) => assert.rejects(p, (e) => (re instanceof RegExp ? re.test(e.code + " " + e.message) : e.code === re) || assert.fail(`${e.code} ${e.message}`));
const CAP = "karryam.hq.exports.create";
const audit = { correlation_id: randomUUID(), request_id: randomUUID(), endpoint: "operationSubmit", method: "POST", service_id: "hq-product-integration-core", staff_ref: "staff-17", action: "operation.submit", outcome: "OPERATION_RECORDED", reason_code: null, metadata: {} };

test("HQ approvals: single durable consumption with the intent on PostgreSQL", { timeout: 120000 }, async (t) => {
  if (!ADMIN_URL) { t.skip("KARRYAM_ADMIN_TEST_DATABASE_URL not set"); return; }
  const d = await createDisposable("ka_thq");
  t.after(() => d.drop());
  await migrate({ connectionString: d.migrationUrl, runtimeRole: d.runtime });
  const owner = await d.owner();
  const runtime = d.pool();
  const ops = pgOperations(runtime);
  const nowS = Math.floor(Date.now() / 1000);
  const approval = (over = {}) => ({ id: randomUUID(), requester: "staff-17", approver: "staff-99", section: "platform", commandDigest: "sha256:" + "c".repeat(64), approvedAt: nowS - 30, expiresAt: nowS + 3600, ...over });
  const intent = (a, over = {}) => ({ id: randomUUID(), serviceId: "hq-product-integration-core", idempotencyKey: "idem-" + randomUUID(), requestDigest: "sha256:" + "d".repeat(64), capabilityId: CAP, staffRef: "staff-17", risk: "R3", approvalRef: a ? a.id : null, hqApproval: a, ...over });

  await t.test("one approval, many concurrent commands: exactly one is recorded", async () => {
    const a = approval();
    const results = await Promise.all([1, 2, 3, 4].map(() => ops.recordIntent(intent(a), audit)));
    assert.equal(results.filter((r) => r.kind === "CREATED").length, 1, JSON.stringify(results.map((r) => r.kind)));
    assert.ok(results.filter((r) => r.kind !== "CREATED").every((r) => r.kind === "APPROVAL_REUSED"));
    const { rows } = await owner.query(`SELECT * FROM karryam_admin.hq_approval_consumptions WHERE approval_id = $1`, [a.id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].approver_ref, "staff-99");
    assert.equal(rows[0].section, "platform");
    const winner = results.find((r) => r.kind === "CREATED").operation;
    assert.equal(rows[0].operation_id, winner.operation_id);
    assert.equal(winner.approval_ref, a.id);
    // A replay of the recorded command is a replay, not a second consumption.
    const { rows: [op] } = await owner.query(`SELECT * FROM karryam_admin.operation_requests WHERE id = $1`, [winner.operation_id]);
    const replay = await ops.recordIntent(intent(a, { id: op.id, idempotencyKey: op.idempotency_key, requestDigest: op.request_digest }), audit);
    assert.equal(replay.kind, "REPLAY");
  });

  await t.test("a failed consumption leaves no operation behind", async () => {
    const a = approval();
    await ops.recordIntent(intent(a), audit);
    const loser = intent({ ...a }, { approvalRef: null });
    assert.equal((await ops.recordIntent(loser, audit)).kind, "APPROVAL_REUSED");
    assert.equal(await ops.get(loser.id), null, "the intent and its audit row were rolled back");
  });

  await t.test("consumption rows: independent approver, bounded lifetime, append-only, runtime insert/select only", async () => {
    await rejects(ops.recordIntent(intent(approval({ approver: "staff-17" })), audit), /hq_approval_independent/);
    await rejects(ops.recordIntent(intent(approval({ approvedAt: nowS - 60, expiresAt: nowS - 60 + 25 * 3600 })), audit), /hq_approval_lifetime/);
    await rejects(ops.recordIntent(intent(approval({ approvedAt: nowS - 7200, expiresAt: nowS - 3600 })), audit), /hq_approval_consumed_in_force/);
    await rejects(ops.recordIntent(intent(approval({ section: "everything" })), audit), /section_check/);
    await rejects(runtime.query(`UPDATE karryam_admin.hq_approval_consumptions SET approver_ref = 'staff-1'`), "42501");
    await rejects(runtime.query(`DELETE FROM karryam_admin.hq_approval_consumptions`), "42501");
    await rejects(owner.query(`UPDATE karryam_admin.hq_approval_consumptions SET approver_ref = 'staff-1'`), /not permitted/);
    await rejects(owner.query(`DELETE FROM karryam_admin.hq_approval_consumptions`), /not permitted/);
  });

  await t.test("retired certification and local approval tables are read-only for the runtime role", async () => {
    await runtime.query(`SELECT count(*) FROM karryam_admin.high_risk_certifications`);
    await runtime.query(`SELECT count(*) FROM karryam_admin.approval_references`);
    await rejects(runtime.query(`INSERT INTO karryam_admin.approval_references (id, capability_id, intent_digest, scope, requested_by, status, expires_at) VALUES ($1,'karryam.x',$2,'{}','staff-1','PROPOSED',now() + interval '1 hour')`, [randomUUID(), "sha256:" + "e".repeat(64)]), "42501");
  });
});
