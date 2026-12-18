"use strict";

// Product action requests on real PostgreSQL: the Prisma store, the
// compare-and-set single use and the table's integrity constraints.
// Needs PRODUCT_ACTION_REQUESTS_TEST_DATABASE_URL pointing at a disposable
// database that already has the manual migrations applied (for example the
// database kept by `node scripts/social-operations/db-replay-verify.js --keep`).
// The test never creates or drops databases.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const URL_ = process.env.PRODUCT_ACTION_REQUESTS_TEST_DATABASE_URL || "";
const skip = !URL_ && "PRODUCT_ACTION_REQUESTS_TEST_DATABASE_URL not set (migrated disposable PostgreSQL required)";

test("store, single use and constraints on PostgreSQL", { skip, timeout: 60000 }, async (t) => {
  const { PrismaClient } = require("../src/generated/admin-client");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const { createActionRequestStore } = require("../src/modules/product-action-requests/action-requests.store");
  const { digestOf } = require("../src/modules/product-gateway/command-digest");
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL_ }) });
  await client.$connect();
  t.after(() => client.$disconnect());
  const store = createActionRequestStore(client);
  const now = new Date();
  const command = { command_id: randomUUID(), capability_id: "karryam.wallet.refund", params: {} };
  const base = { productId: "karryam", module: "karryam", section: "finance", capabilityId: command.capability_id, command, commandDigest: digestOf(command), reason: "test", approvalRequired: true, risk: "R3", status: "PENDING", requesterId: "req-pg", createdAt: now, expiresAt: new Date(now.getTime() + 3600_000) };
  const row = await store.create(base, ({ id }) => ({
    action: "PRODUCT_ACTION_REQUEST_CREATED", targetId: id, targetType: "product_action_request",
  }));
  assert.deepEqual((await store.findById(row.id)).command, command);
  assert.equal((await store.list({ productId: "karryam", sections: [], requesterId: "req-pg" })).some((r) => r.id === row.id), true);
  assert.equal((await store.list({ productId: "karryam", sections: [], requesterId: "someone-else" })).some((r) => r.id === row.id), false);

  const approval = { status: "APPROVED", approverId: "app-pg", decidedAt: now, approvalExpiresAt: new Date(now.getTime() + 86400_000) };
  assert.equal(await store.transition(row.id, "PENDING", approval), 1);
  assert.equal(await store.transition(row.id, "PENDING", approval), 0, "decided once");
  const claims = await Promise.all([1, 2, 3, 4].map(() => store.transition(row.id, "APPROVED", { status: "EXECUTING", executedAt: new Date() })));
  assert.equal(claims.filter((n) => n === 1).length, 1, "single use under concurrency");

  const refused = async (data, name) => assert.rejects(() => client.productActionRequest.create({ data: { ...base, ...data } }), new RegExp(name));
  await refused({ status: "WHATEVER" }, "CHK_product_action_requests_status");
  await refused({ commandDigest: "abc" }, "CHK_product_action_requests_digest");
  await refused({ expiresAt: new Date(now.getTime() + 25 * 3600_000) }, "CHK_product_action_requests_expiry");
  await refused({ status: "APPROVED", approverId: "req-pg", decidedAt: now, approvalExpiresAt: new Date(now.getTime() + 1000) }, "CHK_product_action_requests_independent");
  await refused({ status: "APPROVED", approverId: "x", decidedAt: now, approvalExpiresAt: new Date(now.getTime() + 25 * 3600_000) }, "CHK_product_action_requests_approval_window");
  await refused({ status: "APPROVED" }, "CHK_product_action_requests_decided");
  assert.equal(await client.auditLog.count({ where: { action: "PRODUCT_ACTION_REQUEST_CREATED", targetId: row.id } }), 1);
  const terminal = { status: "EXECUTED", operationId: command.command_id };
  const event = { action: "PRODUCT_ACTION_REQUEST_EXECUTED", targetId: row.id, targetType: "product_action_request" };
  await assert.rejects(() => store.transition(row.id, "EXECUTING", terminal, { ...event, adminUserId: randomUUID() }));
  assert.equal((await store.findById(row.id)).status, "EXECUTING", "failed audit rolls back terminal status");
  assert.equal(await store.transition(row.id, "EXECUTING", terminal, event), 1);
  assert.equal(await store.transition(row.id, "EXECUTING", terminal, event), 0);
  assert.equal(await client.auditLog.count({ where: { action: event.action, targetId: row.id } }), 1);
});
