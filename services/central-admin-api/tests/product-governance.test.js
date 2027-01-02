"use strict";

// HQ governance of Karryam (build plan C2/C3): command digest compatibility,
// the sections/approval delegation claims, the gateway's sections claim and
// direct-submission gate, and the product action request lifecycle
// (independent leader approval, recent MFA, 24 h expiry, digest binding,
// single use, audit).

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { randomBytes, randomUUID } = require("node:crypto");
const express = require("express");

const grants = []; // explicit AdminSectionGrant rows for effective access
const fakePrisma = {
  adminSectionGrant: {
    findMany: async ({ where }) => grants.filter((g) => g.adminUserId === where.adminUserId && !g.revokedAt && (!where.module || g.module === where.module)),
  },
};
const dbPath = require.resolve("../src/shared/config/database");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { prisma: fakePrisma, connectDatabase: async () => {} } };

const ApiError = require("../src/shared/utils/ApiError");
const { requestContext } = require("../src/shared/middlewares/request-context.middleware");
const { errorHandler } = require("../src/shared/middlewares/error.middleware");
const { requireRecentMfa } = require("../src/shared/middlewares/auth.middleware");
const access = require("../src/shared/auth/effective-access");
const { governance, compactSections, sectionsFor } = require("../src/shared/auth/product-sections");
const { createProductGateway } = require("../src/modules/product-gateway");
const { signHqDelegation, requestBinding } = require("../src/modules/product-gateway/delegation");
const { digestOf } = require("../src/modules/product-gateway/command-digest");
const { createActionRequestService, DAY_MS } = require("../src/modules/product-action-requests/action-requests.service");
const { createActionRequestRouter } = require("../src/modules/product-action-requests/action-requests.routes");
const { closeServer } = require("./helpers/server-close");
// Contract compatibility is proven against the shared packages (test-only imports).
const I = require("../../../packages/identity-and-permissions");
const C = require("../../../packages/admin-contracts");

const KID = "hq-gov-test-1";
const KEY = randomBytes(32);

const command = (capability_id = "karryam.wallet.refund", extra = {}) => ({
  command_id: randomUUID(), idempotency_key: "idem-" + randomUUID().replace(/-/g, ""), capability_id,
  target: { type: "refund", id: "r-1", expected_version: 2 }, params: { body: { amount_kobo: 5000, note: "ünïcode" } },
  reason_code: "CUSTOMER_REQUEST", case_reference: null, scope: { market: ["NG"], organization: ["karryam"] }, ...extra,
});

test("command digest is byte-compatible with packages/admin-contracts digestOf", () => {
  for (const value of [command(), { b: [1, 2, { z: null, a: true }], a: "x" }, {}, [], { n: 1.5, s: " " }]) {
    assert.equal(digestOf(value), C.digestOf(value));
  }
  assert.equal(digestOf({ a: 1, b: undefined }), C.digestOf({ a: 1 }));
});

test("sections and approval claims are signed by the gateway and verified by the shared package", () => {
  const now = Date.now();
  const nowS = Math.floor(now / 1000);
  const body = Buffer.from(JSON.stringify(command()));
  const binding = requestBinding("POST", "/internal/pic/v1/products/karryam/operations", body);
  const approval = { id: randomUUID(), requester: "staff-a", approver: "staff-b", approved_at: nowS - 10, expires_at: nowS - 10 + 86400, command_digest: digestOf(JSON.parse(body)), section: "finance" };
  const sections = [{ s: "finance", m: "EDIT" }];
  const token = signHqDelegation({ claims: { sub: "staff-a", sid: "sess", auth_time: nowS - 60, mfa_at: nowS - 5, bnd: binding, sections, approval }, key: KEY, kid: KID, now });
  const claims = I.verifyDelegation(token, { keys: { [KID]: { key: KEY } }, typ: I.TYPES.HQ, issuer: "central-admin-api", audience: "product-integration-core", binding, now });
  assert.deepEqual(claims.sections, sections);
  assert.deepEqual(claims.approval, approval);
  // Without them the token carries neither key (other products unchanged).
  const plain = signHqDelegation({ claims: { sub: "staff-a", sid: "sess", auth_time: nowS - 60, bnd: binding, sections: undefined }, key: KEY, kid: KID, now });
  const payload = JSON.parse(Buffer.from(plain.split(".")[1], "base64url").toString("utf8"));
  assert.ok(!("sections" in payload) && !("approval" in payload));
  assert.throws(() => signHqDelegation({ claims: { sub: "s", sid: "s", auth_time: 1, bnd: binding, role: "x" }, key: KEY, kid: KID, now }), /CLAIM_NOT_ALLOWED/);
});

test("compact sections: highest mode per registered section, '*' covers all, unknown sections dropped", async () => {
  const g = governance("karryam");
  assert.equal(governance("cfmeet"), null);
  assert.equal(governance("__proto__"), null);
  const compact = compactSections([
    { module: "karryam", section: "finance", mode: "VIEW" }, { module: "karryam", section: "finance", mode: "EDIT" },
    { module: "karryam", section: "unknown", mode: "EDIT" }, { module: "marketing", section: "referral", mode: "EDIT" },
    { module: "karryam", section: "support", mode: "VIEW" },
  ], g);
  assert.deepEqual(compact, [{ s: "support", m: "VIEW" }, { s: "finance", m: "EDIT" }].sort((a, b) => g.sections.indexOf(a.s) - g.sections.indexOf(b.s)));
  assert.deepEqual(compactSections([{ module: "karryam", section: "*", mode: "VIEW" }], g).length, g.sections.length);
  const sup = await sectionsFor(fakePrisma, { id: "sup", tier: "SUPER", status: "ACTIVE", department: null }, "karryam");
  assert.equal(sup.length, g.sections.length);
  assert.ok(sup.every((s) => s.m === "EDIT"));
  assert.equal(await sectionsFor(fakePrisma, { id: "sup", tier: "SUPER", status: "ACTIVE" }, "cfmeet"), undefined);
});

// ── Gateway ──────────────────────────────────────────────────────────────

function fakePic(respond) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      let claims = null;
      try { claims = I.verifyDelegation(req.headers["x-cf-hq-delegation"], { keys: { [KID]: { key: KEY } }, typ: I.TYPES.HQ, issuer: "central-admin-api", audience: "product-integration-core", binding: I.requestBinding(req.method, req.url, body) }); } catch (err) { claims = { error: err.reason }; }
      const record = { method: req.method, url: req.url, body: body.length ? JSON.parse(body) : null, claims };
      seen.push(record);
      const out = respond ? respond(record) : { status: 200, json: { success: true, result: { ok: true } } };
      res.writeHead(out.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out.json));
    });
  });
  return { seen, server };
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}

function userFromHeaders(req) {
  return JSON.parse(req.get("x-test-user"));
}

async function gatewayApp(picPort, deps = {}) {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-gov-"));
  const keyFile = path.join(dir, "k");
  fs.writeFileSync(keyFile, KEY.toString("base64url"));
  const audits = [];
  const gateway = createProductGateway({
    env: { PRODUCT_INTEGRATION_ENABLED: "true", PRODUCT_INTEGRATION_CORE_URL: "http://127.0.0.1:" + picPort, PRODUCT_INTEGRATION_HQ_DELEGATION_KEY_FILE: path.resolve("/k"), PRODUCT_INTEGRATION_HQ_DELEGATION_KID: KID },
    readKey: async () => KEY,
    authenticate: (req, _res, next) => {
      req.adminUser = userFromHeaders(req);
      const now = Date.now();
      req.authSession = { id: "sess-" + req.adminUser.id, tokenIssuedAt: Math.floor(now / 1000) - 120, mfaVerifiedAt: req.get("x-no-mfa") ? null : new Date(now - 10000) };
      next();
    },
    requireAuthSchema: (_req, _res, next) => next(),
    requireRecentMfa,
    audit: async (entry) => audits.push(entry),
    ...deps,
  });
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use("/api/products", gateway.productsRouter);
  app.use(errorHandler);
  const server = http.createServer(app);
  const port = await listen(server);
  return { gateway, server, port, audits };
}

async function call(port, method, p, user, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "x-test-user": JSON.stringify(user), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const staff = (id, extra = {}) => ({ id, tier: "EMPLOYEE", status: "ACTIVE", department: "FINANCE", isTeamLead: false, ...extra });

test("gateway: governed products carry the sections claim; others do not; direct submission needs EDIT", async (t) => {
  const pic = fakePic();
  const picPort = await listen(pic.server);
  t.after(() => closeServer(pic.server));
  const { server, port, audits } = await gatewayApp(picPort);
  t.after(() => closeServer(server));

  const finStaff = staff("fin-staff");
  const finLead = staff("fin-lead", { isTeamLead: true });
  // Reads: staff gets VIEW sections; no claim for an ungoverned product.
  assert.equal((await call(port, "GET", "/api/products/karryam/manifest", finStaff)).status, 200);
  assert.deepEqual(pic.seen.at(-1).claims.sections, [{ s: "finance", m: "VIEW" }, { s: "pricing", m: "VIEW" }]);
  assert.equal((await call(port, "GET", "/api/products/cfmeet/manifest", finStaff)).status, 200);
  assert.ok(!("sections" in pic.seen.at(-1).claims), "cfmeet tokens are unchanged");
  assert.ok(!("approval" in pic.seen.at(-1).claims));

  // Command requirements are a forwarded read.
  assert.equal((await call(port, "GET", "/api/products/karryam/command-requirements/karryam.wallet.refund", finStaff)).status, 200);
  assert.equal(pic.seen.at(-1).url, "/internal/pic/v1/products/karryam/command-requirements/karryam.wallet.refund");

  // Direct submission: VIEW-only staff refused before PIC; a leader is forwarded with sections and audited.
  const before = pic.seen.length;
  const refused = await call(port, "POST", "/api/products/karryam/operations", finStaff, command());
  assert.equal(refused.status, 403);
  assert.equal(pic.seen.length, before, "nothing forwarded");
  const ok = await call(port, "POST", "/api/products/karryam/operations", finLead, command());
  assert.equal(ok.status, 200);
  assert.deepEqual(pic.seen.at(-1).claims.sections.find((s) => s.s === "finance"), { s: "finance", m: "EDIT" });
  assert.ok(!("approval" in pic.seen.at(-1).claims), "no approval on direct submission");
  assert.equal(audits.at(-1).action, "PRODUCT_OPERATION_SUBMITTED");
  // Ungoverned products: unchanged behaviour (no section gate, no audit).
  const auditCount = audits.length;
  assert.equal((await call(port, "POST", "/api/products/cfmeet/operations", finStaff, command("cfmeet.x"))).status, 200);
  assert.equal(audits.length, auditCount);
});

// ── Product action requests ──────────────────────────────────────────────

function memoryStore(audits) {
  const rows = new Map();
  return {
    rows,
    create: async (data, auditFor) => {
      const row = { id: randomUUID(), approverId: null, decidedAt: null, approvalExpiresAt: null, executedAt: null, decisionNote: null, ...data };
      if (auditFor) audits.push(auditFor(row));
      rows.set(row.id, row);
      return { ...row };
    },
    findById: async (id) => (rows.has(id) ? { ...rows.get(id) } : null),
    list: async ({ productId, status, sections, requesterId }) => [...rows.values()].filter((r) => r.productId === productId && (!status || r.status === status) && (r.requesterId === requesterId || sections.includes(r.section))).map((r) => ({ ...r })),
    transition: async (id, from, data, auditEntry) => {
      const row = rows.get(id);
      if (!row || row.status !== from) return 0;
      if (auditEntry) audits.push(auditEntry);
      Object.assign(row, data);
      return 1;
    },
  };
}

function serviceFixture({ requirement = { hq_approval_required: true, risk: "R3", contract_revision: 4 }, submit, readOperation } = {}) {
  let clock = Date.UTC(2026, 11, 5, 9, 0, 0);
  const audits = [];
  const store = memoryStore(audits);
  const submissions = [];
  const pic = {
    governanceFor: async (req, productId) => ({ sections: await sectionsFor(fakePrisma, req.adminUser, productId) }),
    commandRequirement: async (_req, _p, capabilityId) => (capabilityId === "karryam.unknown" ? { status: 404, json: { success: false, error: { code: "NOT_FOUND", reason: "UNKNOWN_CAPABILITY" } } } : { status: 200, json: { result: { capability_id: capabilityId, ...requirement } } }),
    submitOperation: async (req, productId, cmd, claims) => {
      submissions.push({ actor: req.adminUser.id, productId, cmd, claims });
      return submit ? submit(cmd, claims) : { status: 200, json: { success: true, result: {
        operation_id: cmd.command_id, capability_id: cmd.capability_id, status: "SUCCEEDED", executed: true, outcome_known: true,
      } } };
    },
    readOperation: readOperation || (async () => ({ status: 404 })),
  };
  const service = createActionRequestService({
    store, pic, governance,
    access: {
      effectiveGrants: (user, module) => access.effectiveGrants(fakePrisma, user, { module }),
      grantsAllow: access.grantsAllow,
      departmentRole: async (user) => access.departmentRole(user, await access.explicitGrants(fakePrisma, user)),
    },
    now: () => clock,
  });
  return { service, store, audits, submissions, advance: (ms) => { clock += ms; } };
}

const req = (user) => ({ adminUser: user, headers: {} });
const create = (f, user, overrides = {}) => f.service.create({ actor: user, req: req(user), body: { product_id: "karryam", section: "finance", command: command(), reason: "Customer was double charged", ...overrides } });

test("create: EDIT on the section, known section and product, typed command, requirement from PIC", async () => {
  const f = serviceFixture();
  const lead = staff("lead-1", { isTeamLead: true });
  const viewer = staff("viewer-1");
  await assert.rejects(() => create(f, viewer), (e) => e.code === "SECTION_EDIT_REQUIRED");
  await assert.rejects(() => create(f, lead, { product_id: "cfmeet" }), (e) => e.code === "PRODUCT_NOT_GOVERNED");
  await assert.rejects(() => create(f, lead, { section: "nope" }), (e) => e.code === "SECTION_UNKNOWN");
  await assert.rejects(() => create(f, lead, { command: { capability_id: "x" } }), (e) => e.code === "COMMAND_INVALID");
  await assert.rejects(() => create(f, lead, { capability_id: "other", command: command() }), (e) => e.code === "COMMAND_INVALID");
  await assert.rejects(() => create(f, lead, { reason: "" }), (e) => e.code === "VALIDATION_FAILED");
  await assert.rejects(() => create(f, lead, { command: command("karryam.unknown") }), (e) => e.code === "UNKNOWN_CAPABILITY" && e.statusCode === 404);
  // Marketing staff hold EDIT (draft) on referral by department default.
  const marketer = staff("mkt-1", { department: "MARKETING" });
  const referral = await create(f, marketer, { section: "referral", command: command("karryam.referral.campaign.activate") });
  assert.equal(referral.status, "PENDING");
  const created = await create(f, lead);
  assert.equal(created.command_digest, C.digestOf(created.command));
  assert.equal(created.approval_required, true);
  assert.equal(created.risk, "R3");
  assert.equal(new Date(created.expires_at).getTime() - new Date(created.created_at).getTime(), DAY_MS);
  assert.equal(f.audits.at(-1).action, "PRODUCT_ACTION_REQUEST_CREATED");
});

test("create: a PER_ACTION product rule decides approval_required from command.params.body.action", async () => {
  const { approvalRequiredFor } = require("../src/modules/product-action-requests/action-requests.service");
  const rule = { approval_mode: "PER_ACTION", approval_actions: ["ACTIVATE_CAMPAIGN", "END_CAMPAIGN"], hq_approval_required: true, risk: "R3", contract_revision: 5 };
  const withAction = (action) => ({ ...command("karryam.referral.command.submit"), params: action === undefined ? { body: {} } : { body: { action } } });
  assert.equal(approvalRequiredFor(rule, withAction("ACTIVATE_CAMPAIGN")), true);
  assert.equal(approvalRequiredFor(rule, withAction("PAUSE_CAMPAIGN")), false);
  assert.equal(approvalRequiredFor(rule, withAction(undefined)), true, "missing action fails closed");
  assert.equal(approvalRequiredFor({ ...rule, approval_actions: null }, withAction("PAUSE_CAMPAIGN")), true, "malformed rule fails closed");
  assert.equal(approvalRequiredFor({ hq_approval_required: false }, withAction("ACTIVATE_CAMPAIGN")), false, "capability rule unchanged");
  assert.equal(approvalRequiredFor({ approval_mode: "CAPABILITY", hq_approval_required: true }, withAction("PAUSE_CAMPAIGN")), true);
  const f = serviceFixture({ requirement: rule });
  const marketer = staff("mkt-2", { department: "MARKETING" });
  const pause = await create(f, marketer, { section: "referral", command: withAction("PAUSE_CAMPAIGN") });
  assert.equal(pause.approval_required, false);
  const activate = await create(f, marketer, { section: "referral", command: withAction("ACTIVATE_CAMPAIGN") });
  assert.equal(activate.approval_required, true);
});

test("decide: independent leader of an owning department or SUPER/EXECUTIVE tier, EDIT on the section", async () => {
  const f = serviceFixture();
  const requester = staff("req-1", { isTeamLead: true });
  const r = await create(f, requester);
  const decide = (user, decision = "APPROVE") => f.service.decide({ actor: user, req: req(user), id: r.id, decision });
  await assert.rejects(() => decide(requester), (e) => e.code === "APPROVER_MUST_BE_INDEPENDENT");
  await assert.rejects(() => decide(staff("fin-staff-2")), (e) => e.code === "APPROVER_NOT_ELIGIBLE", "ordinary staff cannot approve");
  await assert.rejects(() => decide(staff("ops-lead", { department: "OPERATIONS", isTeamLead: true })), (e) => e.code === "APPROVER_NOT_ELIGIBLE", "leader of a non-owning department");
  await assert.rejects(() => decide({ id: "admin-tier", tier: "ADMIN", status: "ACTIVE", department: null }), (e) => e.code === "APPROVER_NOT_ELIGIBLE", "Platform Admin tier is not enough");
  // Explicit EDIT without leadership is still not enough.
  grants.push({ adminUserId: "explicit-1", module: "karryam", section: "finance", mode: "EDIT" });
  await assert.rejects(() => decide(staff("explicit-1", { department: "HR" })), (e) => e.code === "APPROVER_NOT_ELIGIBLE");
  const approved = await decide(staff("fin-lead-2", { isTeamLead: true }));
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.approver_id, "fin-lead-2");
  assert.equal(new Date(approved.approval_expires_at).getTime() - new Date(approved.decided_at).getTime(), DAY_MS);
  await assert.rejects(() => decide({ id: "sup", tier: "SUPER", status: "ACTIVE", department: null }), (e) => e.code === "REQUEST_NOT_PENDING");
  assert.equal(f.audits.at(-1).action, "PRODUCT_ACTION_REQUEST_APPROVED");

  // EXECUTIVE / MANAGEMENT leaders and the EXECUTIVE tier can approve any section.
  for (const approver of [staff("mgmt-lead", { department: "MANAGEMENT", isTeamLead: true }), staff("exec-lead", { department: "EXECUTIVE", isTeamLead: true }), { id: "exec-tier", tier: "EXECUTIVE", status: "ACTIVE", department: null }]) {
    const other = await create(f, requester);
    assert.equal((await f.service.decide({ actor: approver, req: req(approver), id: other.id, decision: "APPROVE" })).status, "APPROVED", approver.id);
  }
  // Rejection and pending expiry.
  const rejected = await create(f, requester);
  assert.equal((await f.service.decide({ actor: staff("fin-lead-3", { isTeamLead: true }), req: req({}), id: rejected.id, decision: "REJECT", note: "Not justified" })).status, "REJECTED");
  const stale = await create(f, requester);
  f.advance(DAY_MS + 1);
  await assert.rejects(() => f.service.decide({ actor: staff("fin-lead-3", { isTeamLead: true }), req: req({}), id: stale.id, decision: "APPROVE" }), (e) => e.code === "REQUEST_EXPIRED");
  assert.equal((await f.service.get({ actor: requester, id: stale.id })).status, "EXPIRED");
});

test("execute: requester only, approval claim bound to the digest, single use, 24 h expiry, audited", async () => {
  const f = serviceFixture();
  const requester = staff("req-2", { isTeamLead: true });
  const approver = staff("fin-lead-4", { isTeamLead: true });
  const r = await create(f, requester);
  await assert.rejects(() => f.service.execute({ actor: requester, req: req(requester), id: r.id }), (e) => e.code === "APPROVAL_REQUIRED");
  await f.service.decide({ actor: approver, req: req(approver), id: r.id, decision: "APPROVE" });
  await assert.rejects(() => f.service.execute({ actor: approver, req: req(approver), id: r.id }), (e) => e.code === "REQUESTER_ONLY");
  const out = await f.service.execute({ actor: requester, req: req(requester), id: r.id });
  assert.equal(out.request.status, "EXECUTED");
  assert.equal(out.product_status, 200);
  const sent = f.submissions.at(-1);
  assert.deepEqual(sent.cmd, r.command, "the exact approved command is submitted");
  const a = sent.claims.approval;
  assert.deepEqual(Object.keys(a).sort(), ["approved_at", "approver", "command_digest", "expires_at", "id", "requester", "section"]);
  assert.equal(a.id, r.id);
  assert.equal(a.requester, "req-2");
  assert.equal(a.approver, "fin-lead-4");
  assert.equal(a.command_digest, C.digestOf(sent.cmd));
  assert.equal(a.section, "finance");
  assert.ok(a.expires_at - a.approved_at <= 86400 && Number.isInteger(a.approved_at));
  assert.ok(I.validApproval(a), "accepted by the shared claim validator");
  assert.ok(sent.claims.sections.some((s) => s.s === "finance" && s.m === "EDIT"));
  await assert.rejects(() => f.service.execute({ actor: requester, req: req(requester), id: r.id }), (e) => e.code === "APPROVAL_ALREADY_USED");
  assert.equal(f.audits.at(-1).action, "PRODUCT_ACTION_REQUEST_EXECUTED");

  // Concurrent executes: exactly one submission.
  const r2 = await create(f, requester);
  await f.service.decide({ actor: approver, req: req(approver), id: r2.id, decision: "APPROVE" });
  const results = await Promise.allSettled([1, 2, 3].map(() => f.service.execute({ actor: requester, req: req(requester), id: r2.id })));
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(f.submissions.filter((s) => s.cmd.command_id === r2.command.command_id).length, 1);

  // Tampered stored command: refused (digest binding).
  const r3 = await create(f, requester);
  await f.service.decide({ actor: approver, req: req(approver), id: r3.id, decision: "APPROVE" });
  f.store.rows.get(r3.id).command = { ...f.store.rows.get(r3.id).command, reason_code: "OTHER" };
  await assert.rejects(() => f.service.execute({ actor: requester, req: req(requester), id: r3.id }), (e) => e.code === "COMMAND_DIGEST_MISMATCH");

  // Expired approval.
  const r4 = await create(f, requester);
  await f.service.decide({ actor: approver, req: req(approver), id: r4.id, decision: "APPROVE" });
  f.advance(DAY_MS);
  await assert.rejects(() => f.service.execute({ actor: requester, req: req(requester), id: r4.id }), (e) => e.code === "APPROVAL_EXPIRED");

  // Requester who lost EDIT cannot execute.
  const r5 = await create(f, requester);
  await f.service.decide({ actor: approver, req: req(approver), id: r5.id, decision: "APPROVE" });
  await assert.rejects(() => f.service.execute({ actor: { ...requester, isTeamLead: false }, req: req({ ...requester, isTeamLead: false }), id: r5.id }), (e) => e.code === "SECTION_EDIT_REQUIRED");
});

test("execute: a product refusal or transport failure still consumes the approval and is recorded", async () => {
  let mode = "refuse";
  const f = serviceFixture({ submit: () => {
    if (mode === "throw") throw new ApiError(503, "down", [{ code: "PRODUCT_INTEGRATION_UNAVAILABLE" }]);
    return { status: 403, json: { success: false, error: { code: "FORBIDDEN", reason: "HQ_APPROVAL_REQUIRED" } } };
  } });
  const requester = staff("req-3", { isTeamLead: true });
  const approver = { id: "sup-2", tier: "SUPER", status: "ACTIVE", department: null };
  for (const m of ["refuse", "throw"]) {
    mode = m;
    const r = await create(f, requester);
    await f.service.decide({ actor: approver, req: req(approver), id: r.id, decision: "APPROVE" });
    const out = await f.service.execute({ actor: requester, req: req(requester), id: r.id });
    assert.equal(out.request.status, m === "refuse" ? "EXECUTION_FAILED" : "EXECUTING");
    assert.equal(out.request.execution_reason, m === "refuse" ? "HQ_APPROVAL_REQUIRED" : "PRODUCT_INTEGRATION_UNAVAILABLE");
    assert.equal(f.audits.at(-1).action, m === "refuse" ? "PRODUCT_ACTION_REQUEST_EXECUTION_FAILED" : "PRODUCT_ACTION_REQUEST_APPROVED");
    await assert.rejects(() => f.service.execute({ actor: requester, req: req(requester), id: r.id }), (e) => e.code === "APPROVAL_ALREADY_USED");
  }
});

test("HTTP success without an authoritative outcome waits for the requester's original operation", async () => {
  let commandSent;
  let observed = null;
  let reads = 0;
  const f = serviceFixture({
    submit: (cmd) => {
      commandSent = cmd;
      return { status: 200, json: { result: { operation_id: cmd.command_id, capability_id: cmd.capability_id, status: "UNKNOWN_OUTCOME", outcome_known: false } } };
    },
    readOperation: async (_req, product, id) => {
      assert.equal(product, "karryam");
      assert.equal(id, commandSent.command_id);
      reads++;
      return observed ? { status: 200, json: { result: observed } } : { status: 404 };
    },
  });
  const requester = staff("req-readback", { isTeamLead: true });
  const approver = { id: "sup-readback", tier: "SUPER", status: "ACTIVE", department: null };
  const r = await create(f, requester);
  await f.service.decide({ actor: approver, req: req(approver), id: r.id, decision: "APPROVE" });
  assert.equal((await f.service.execute({ actor: requester, req: req(requester), id: r.id })).request.status, "EXECUTING");
  await f.service.get({ actor: approver, req: req(approver), id: r.id });
  assert.equal(reads, 0);
  assert.equal((await f.service.get({ actor: requester, req: req(requester), id: r.id })).status, "EXECUTING");
  observed = { operation_id: randomUUID(), capability_id: commandSent.capability_id, status: "SUCCEEDED", outcome_known: true, executed: true };
  assert.equal((await f.service.get({ actor: requester, req: req(requester), id: r.id })).status, "EXECUTING");
  observed.operation_id = commandSent.command_id;
  assert.equal((await f.service.get({ actor: requester, req: req(requester), id: r.id })).status, "EXECUTED");
  assert.equal(f.submissions.length, 1);
  assert.equal(f.audits.filter((entry) => entry.action === "PRODUCT_ACTION_REQUEST_EXECUTED").length, 1);
});

test("list, get and cancel respect section visibility and the requester", async () => {
  const f = serviceFixture();
  const requester = staff("req-4", { isTeamLead: true });
  const r = await create(f, requester);
  assert.equal((await f.service.list({ actor: staff("fin-viewer"), query: { product_id: "karryam" } })).length, 1, "finance staff can view");
  assert.equal((await f.service.list({ actor: staff("hr-1", { department: "HR" }), query: { product_id: "karryam" } })).length, 0);
  await assert.rejects(() => f.service.get({ actor: staff("hr-1", { department: "HR" }), id: r.id }), (e) => e.statusCode === 404);
  await assert.rejects(() => f.service.cancel({ actor: staff("fin-viewer"), req: req({}), id: r.id }), (e) => e.code === "REQUESTER_ONLY");
  assert.equal((await f.service.cancel({ actor: requester, req: req(requester), id: r.id })).status, "CANCELLED");
  assert.equal(f.audits.at(-1).action, "PRODUCT_ACTION_REQUEST_CANCELLED");
});

test("routes: decisions and execution need a recent MFA step-up; the feature answers 503 before its migration", async (t) => {
  const calls = [];
  const service = new Proxy({}, { get: (_t, name) => async (args) => {
    calls.push(name === "get" && args.req ? "refresh" : name);
    return { name, id: args.id || null };
  } });
  let ready = true;
  const router = createActionRequestRouter({
    service, readiness: { isReady: async () => ready },
    authenticate: (req, _res, next) => { req.adminUser = { id: "u" }; req.authSession = { id: "s", mfaVerifiedAt: req.get("x-mfa") ? new Date() : null }; next(); },
    requireAuthSchema: (_req, _res, next) => next(),
    requireRecentMfa,
  });
  const app = express();
  app.use(express.json());
  app.use("/r", router);
  app.use(errorHandler);
  const server = http.createServer(app);
  const port = await listen(server);
  t.after(() => closeServer(server));
  const id = randomUUID();
  const hit = (method, p, mfa) => fetch(`http://127.0.0.1:${port}/r${p}`, { method, headers: { "content-type": "application/json", ...(mfa ? { "x-mfa": "1" } : {}) }, body: method === "POST" ? "{}" : undefined }).then((r) => r.status);
  assert.equal(await hit("POST", `/${id}/approve`, false), 403);
  assert.equal(await hit("POST", `/${id}/reject`, false), 403);
  assert.equal(await hit("POST", `/${id}/execute`, false), 403);
  assert.equal(await hit("GET", `/${id}?refresh=1`, false), 403);
  assert.deepEqual(calls, [], "nothing reaches the service without MFA");
  assert.equal(await hit("POST", `/${id}/approve`, true), 200);
  assert.equal(await hit("POST", `/${id}/execute`, true), 200);
  assert.equal(await hit("POST", "/", false), 200);
  assert.equal(await hit("GET", `/${id}`, false), 200);
  assert.equal(calls.at(-1), "get");
  assert.equal(await hit("GET", `/${id}?refresh=1`, true), 200);
  assert.equal(calls.at(-1), "refresh");
  ready = false;
  assert.equal(await hit("GET", "/", false), 503);
});

test("gateway PIC client: execution sends the approval and sections claims bound to the exact command", async (t) => {
  const pic = fakePic();
  const picPort = await listen(pic.server);
  t.after(() => closeServer(pic.server));
  const { gateway, server } = await gatewayApp(picPort);
  t.after(() => closeServer(server));
  const lead = staff("fin-lead-x", { isTeamLead: true });
  const fakeReq = { adminUser: lead, authSession: { id: "sess-x", tokenIssuedAt: Math.floor(Date.now() / 1000) - 60, mfaVerifiedAt: new Date() } };
  const req = await gateway.picClient.commandRequirement(fakeReq, "karryam", "karryam.wallet.refund");
  assert.equal(req.status, 200);
  assert.ok(pic.seen.at(-1).claims.sections.some((s) => s.s === "finance" && s.m === "EDIT"));
  const cmd = command();
  const nowS = Math.floor(Date.now() / 1000);
  const approval = { id: randomUUID(), requester: "fin-lead-x", approver: "fin-lead-y", approved_at: nowS - 5, expires_at: nowS - 5 + 86400, command_digest: digestOf(cmd), section: "finance" };
  const { sections } = await gateway.picClient.governanceFor(fakeReq, "karryam");
  const out = await gateway.picClient.submitOperation(fakeReq, "karryam", cmd, { sections, approval });
  assert.equal(out.status, 200);
  const seen = pic.seen.at(-1);
  assert.equal(seen.url, "/internal/pic/v1/products/karryam/operations");
  assert.deepEqual(seen.claims.approval, approval);
  assert.equal(C.digestOf(seen.body), approval.command_digest, "PIC recomputes the same digest from the bytes");
});
