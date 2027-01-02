"use strict";

// HQ verification inbox (Karryam admin-bridge build plan C6, Wave 2 HQ3):
// source normalization, the server-built verification command (checked
// against the protocol schema and the pinned Karryam owner schema), sync
// with unified/family fallback, section visibility, the decision flow
// (direct vs second reviewer through product action requests), outcome
// confirmation only by observation, the section gate and audit.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const grants = [];
const fakePrisma = {
  adminSectionGrant: {
    findMany: async ({ where }) => grants.filter((g) => g.adminUserId === where.adminUserId && !g.revokedAt && (!where.module || g.module === where.module)),
  },
};
const dbPath = require.resolve("../src/shared/config/database");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { prisma: fakePrisma, connectDatabase: async () => {} } };

const access = require("../src/shared/auth/effective-access");
const { governance, sectionsFor } = require("../src/shared/auth/product-sections");
const { digestOf } = require("../src/modules/product-gateway/command-digest");
const { createActionRequestService } = require("../src/modules/product-action-requests/action-requests.service");
const S = require("../src/modules/verification/inbox/sources");
const { buildDecisionCommand } = require("../src/modules/verification/inbox/command");
const { createInboxService } = require("../src/modules/verification/inbox/inbox.service");
const { sectionGate } = require("../src/modules/verification/inbox");
const C = require("../../../packages/admin-contracts");
const R = require("../../karryam-admin/src/bridge/contracts/registry");

const validateCommand = C.compile(C.schemas.SCHEMAS["operation-command.v1"]);
const KARRYAM = S.sourceFor("karryam");
const SCOPE = { market: "ng-lagos", organization: "karryam", zone: "lagos-island", tenant: "default" };
const staff = (id, extra = {}) => ({ id, tier: "EMPLOYEE", status: "ACTIVE", department: "VERIFICATION", isTeamLead: false, ...extra });
const ETAG = "a".repeat(64);

function item({ reference = randomUUID(), kind = "provider-cases", status = "PENDING_REVIEW", version = 3, product = "karryam", subjectType = "DISPATCH_RIDER", service = "driver-dispatch-delivery-service", unified = true, extraRefs = [], subject = "rider-1", organization = "org-9", createdAt = "2026-12-01T10:00:00Z", owner = null } = {}) {
  const dimensions = [{ name: "product", value: product, flag: null }, { name: "source_service", value: service, flag: null }, { name: "subject_type", value: subjectType, flag: null }];
  if (unified) dimensions.push({ name: "case_kind", value: kind, flag: null });
  return {
    reference, kind: unified ? "verification-cases" : kind, status, source_version: version, snapshot_etag: ETAG,
    created_at: createdAt, updated_at: "2026-12-02T10:00:00Z", dimensions,
    counters: [{ name: "document_count", value: 2 }],
    references: [{ kind: "case", reference }, { kind: "subject", reference: subject }, { kind: "organization", reference: organization }, ...(owner ? [{ kind: "owner", reference: owner }] : []), ...extraRefs],
    timeline: [],
  };
}

// ── normalization and command ────────────────────────────────────────────

test("normalizeItem labels the origin and keeps only opaque document references", () => {
  const f = S.normalizeItem("karryam", KARRYAM, item({ extraRefs: [{ kind: "media_object", reference: "m-1" }] }), null);
  assert.equal(f.caseKind, "provider-cases");
  assert.equal(f.sourceService, "driver-dispatch-delivery-service");
  assert.equal(f.subjectType, "DISPATCH_RIDER");
  assert.equal(f.subjectId, "rider-1");
  assert.equal(f.organizationId, "org-9");
  assert.equal(f.sourceVersion, 3);
  assert.deepEqual(f.documentRefs, [{ kind: "media_object", reference: "m-1" }, { kind: "count:document_count", count: 2 }]);
  assert.equal(S.normalizeItem("karryam", KARRYAM, item({ product: "cfmeet" }), null), null, "another product's record is skipped");
  assert.equal(S.normalizeItem("karryam", KARRYAM, { reference: "x" }, null), null, "no family, no status");
  // Family read: defaults fill a missing origin; organization submissions are companies.
  const org = S.normalizeItem("karryam", KARRYAM, { reference: "sub-1", status: "submitted", source_version: 1, references: [{ kind: "organization", reference: "org-1" }] }, "organization-submissions");
  assert.equal(org.subjectType, "COMPANY");

  // Vendor records are always vendors (BUSINESS is not a fleet company) and keep which check they are.
  const vendor = (subjectType, check) => S.normalizeItem("karryam", KARRYAM, { reference: "v-1", status: "PENDING_REVIEW", source_version: 1, dimensions: [{ name: "subject_type", value: subjectType }, { name: "dimension", value: check }] }, "vendor-cases");
  assert.equal(vendor("BUSINESS", "BANK").subjectType, "VENDOR");
  assert.equal(vendor("BUSINESS", "BANK").checkType, "BANK");
  assert.equal(vendor("REPRESENTATIVE", "IDENTITY").subjectType, "VENDOR");
  assert.equal(vendor("BRANCH_CAPABILITY", "FOOD_KITCHEN").subjectType, "VENDOR_BRANCH");
  assert.equal(org.checkType, null);
  assert.equal(org.sourceService, "fleet-partner-service");
  assert.equal(org.subjectId, "org-1");
  assert.equal(org.status, "SUBMITTED");
  assert.equal(S.normalizeSubjectType("rider"), "DISPATCH_RIDER");
  assert.equal(S.normalizeSubjectType("weird", "VEHICLE"), "VEHICLE");
});

const caseRow = (over = {}) => ({ id: randomUUID(), productId: "karryam", caseKind: "provider-cases", caseReference: "4b2c0b5e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", sourceVersion: 3, scopeMarket: SCOPE.market, scopeOrganization: SCOPE.organization, scopeZone: SCOPE.zone, scopeTenant: SCOPE.tenant, ...over });

test("buildDecisionCommand: protocol-valid, owner-schema-valid, bound to the observed case", () => {
  const now = Date.UTC(2026, 11, 5, 9);
  const cmd = buildDecisionCommand({ row: caseRow(), source: KARRYAM, action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", params: {}, now });
  assert.equal(validateCommand(cmd).valid, true, JSON.stringify(validateCommand(cmd).errors || []));
  assert.equal(cmd.capability_id, "karryam.verification.command.submit");
  assert.deepEqual(cmd.target, { type: "verification.case", id: "4b2c0b5e-1a2b-4c3d-8e9f-0a1b2c3d4e5f", expected_version: 3 });
  assert.deepEqual(cmd.scope, { market: [SCOPE.market], organization: [SCOPE.organization], zone: [SCOPE.zone], tenant: [SCOPE.tenant] });
  const body = cmd.params.body;
  assert.equal(body.operation_id, cmd.command_id);
  assert.equal(body.idempotency_key, cmd.idempotency_key);
  assert.equal(body.reason_code, cmd.reason_code);
  assert.equal(body.expected_version, cmd.target.expected_version);
  assert.equal(body.case_ref, cmd.case_reference);
  assert.equal(body.subject_kind, "provider-cases");
  assert.equal(body.approval_id, "", "the HQ approval id is bound by the Product Admin");
  assert.deepEqual(body.params, { reason: "DOCUMENT_EXPIRED" });
  const owner = R.capability("verification.command.submit");
  assert.equal(R.validateBody(owner, body).valid, true, "matches the pinned verification.admin-command.v1 schema");

  // Vendor approval needs an expiry date in the future; params are a closed list.
  const vendor = caseRow({ caseKind: "vendor-cases" });
  assert.throws(() => buildDecisionCommand({ row: vendor, source: KARRYAM, action: "APPROVE", reasonCode: "CHECKS_PASSED", params: {}, now }), (e) => e.code === "PARAMS_REQUIRED");
  assert.throws(() => buildDecisionCommand({ row: vendor, source: KARRYAM, action: "APPROVE", reasonCode: "CHECKS_PASSED", params: { expires_on: "2020-01-01" }, now }), (e) => e.code === "PARAMS_INVALID");
  assert.equal(buildDecisionCommand({ row: vendor, source: KARRYAM, action: "APPROVE", reasonCode: "CHECKS_PASSED", params: { expires_on: "2027-12-31" }, now }).params.body.params.expires_on, "2027-12-31");
  assert.throws(() => buildDecisionCommand({ row: caseRow(), source: KARRYAM, action: "REJECT", reasonCode: "X", params: { anything: "1" }, now }), (e) => e.code === "REASON_CODE_INVALID");
  assert.throws(() => buildDecisionCommand({ row: caseRow(), source: KARRYAM, action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", params: { anything: "1" }, now }), (e) => e.code === "PARAMS_INVALID");
  assert.throws(() => buildDecisionCommand({ row: caseRow(), source: KARRYAM, action: "SET_STATUS", reasonCode: "DOCUMENT_EXPIRED", now }), (e) => e.code === "ACTION_INVALID");
  assert.throws(() => buildDecisionCommand({ row: caseRow({ caseKind: "asset-capability-cases" }), source: KARRYAM, action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", now }), (e) => e.code === "CASE_NOT_DECIDABLE");
  assert.throws(() => buildDecisionCommand({ row: caseRow({ sourceVersion: null }), source: KARRYAM, action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", now }), (e) => e.code === "CASE_VERSION_UNKNOWN");
  assert.throws(() => buildDecisionCommand({ row: caseRow({ scopeZone: null }), source: KARRYAM, action: "REJECT", reasonCode: "DOCUMENT_EXPIRED", now }), (e) => e.code === "CASE_SCOPE_INCOMPLETE");
});

// ── service fixture ──────────────────────────────────────────────────────

const OPEN = ["AWAITING_APPROVAL", "SUBMITTING", "SUBMITTED"];
const { profileKeyOf } = require("../src/modules/verification/inbox/inbox.store");
function memoryInboxStore() {
  const cases = new Map();
  const decisions = new Map();
  const key = (p, k, r) => `${p}|${k}|${r}`;
  const byKey = new Map();
  return {
    cases, decisions, OPEN_DECISION_STATUSES: OPEN,
    async upsertObserved(productId, f, scope, observedVia, at) {
      const k = key(productId, f.caseKind, f.caseReference);
      const data = { ...f, scopeMarket: scope.market, scopeOrganization: scope.organization, scopeZone: scope.zone || null, scopeTenant: scope.tenant || null, observedVia };
      const existing = byKey.get(k);
      if (!existing) { const row = { id: randomUUID(), productId, ...data, firstObservedAt: at, lastObservedAt: at, rowVersion: 1 }; cases.set(row.id, row); byKey.set(k, row); return "INSERTED"; }
      if (Number.isInteger(existing.sourceVersion) && (!Number.isInteger(f.sourceVersion) || f.sourceVersion < existing.sourceVersion)) { existing.lastObservedAt = at; return "STALE"; }
      const changed = existing.status !== f.status || existing.sourceVersion !== f.sourceVersion || existing.ownerId !== f.ownerId;
      Object.assign(existing, changed ? { ...data, rowVersion: existing.rowVersion + 1 } : {}, { lastObservedAt: at });
      return changed ? "UPDATED" : "UNCHANGED";
    },
    findCase: async (id) => (cases.has(id) ? { ...cases.get(id) } : null),
    findCaseByKey: async (p, k, r) => (byKey.has(key(p, k, r)) ? { ...byKey.get(key(p, k, r)) } : null),
    listCases: async ({ products, sourceService, subjectType, status, caseKind, limit }) => [...cases.values()].filter((c) => products.includes(c.productId) && (!sourceService || c.sourceService === sourceService) && (!subjectType || c.subjectType === subjectType) && (!status || c.status === status) && (!caseKind || c.caseKind === caseKind)).slice(0, limit + 1),
    async listProfiles({ products, subjectType, caseKind, statuses, since, search, oldestFirst, offset, limit }) {
      const profileOf = profileKeyOf;
      const at = (c) => new Date(c.sourceCreatedAt ?? c.firstObservedAt).getTime();
      const all = [...cases.values()].filter((c) => products.includes(c.productId));
      const hits = all.filter((c) => (!subjectType || c.subjectType === subjectType) && (!caseKind || c.caseKind === caseKind) && (!statuses || statuses.includes(c.status)) &&
        (!since || at(c) >= Date.parse(since)) && (!search || [c.subjectId, c.organizationId, c.caseReference].some((v) => v && v.toLowerCase().includes(search.toLowerCase()))));
      const groups = new Map();
      for (const c of hits) groups.set(profileOf(c), [...(groups.get(profileOf(c)) ?? []), at(c)]);
      const keys = [...groups.entries()].sort(([ka, a], [kb, b]) => (oldestFirst ? Math.min(...a) - Math.min(...b) : Math.max(...b) - Math.max(...a)) || ka.localeCompare(kb)).map(([k]) => k);
      const page = keys.slice(offset, offset + limit);
      return { total: keys.length, keys: page, cases: all.filter((c) => page.includes(profileOf(c))) };
    },
    countByStatus: async () => [],
    createDecision: async (data) => {
      if ([...decisions.values()].some((d) => d.caseId === data.caseId && OPEN.includes(d.status))) { const e = new Error("unique"); e.code = "P2002"; throw e; }
      const row = { id: randomUUID(), actionRequestId: null, operationId: null, productHttpStatus: null, productStatus: null, failureReason: null, submittedAt: null, confirmedStatus: null, confirmedVersion: null, confirmedAt: null, createdAt: new Date(), ...data };
      decisions.set(row.id, row);
      return { ...row };
    },
    findDecision: async (id) => (decisions.has(id) ? { ...decisions.get(id) } : null),
    listDecisions: async (caseId) => [...decisions.values()].filter((d) => d.caseId === caseId).map((d) => ({ ...d })),
    openDecisions: async (caseId) => [...decisions.values()].filter((d) => d.caseId === caseId && OPEN.includes(d.status)).map((d) => ({ ...d })),
    transitionDecision: async (id, from, data) => { const d = decisions.get(id); if (!d || d.status !== from) return 0; Object.assign(d, data); return 1; },
  };
}

function memoryRequestStore(audits) {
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
    list: async () => [],
    transition: async (id, from, data, auditEntry) => {
      const row = rows.get(id);
      if (!row || row.status !== from) return 0;
      if (auditEntry) audits.push(auditEntry);
      Object.assign(row, data);
      return 1;
    },
  };
}

function fixture({ requirement = { hq_approval_required: false, risk: "R2" }, unified = "ok", families = {}, submit, opStatus = "SUCCEEDED", operationOverride, detailItem, detailScope = () => SCOPE } = {}) {
  let clock = Date.UTC(2026, 11, 5, 9, 0, 0);
  const audits = [];
  const reads = [];
  const submissions = [];
  const collections = { unified: [], families: { "provider-cases": [], "vendor-cases": [], "organization-submissions": [] }, outcomes: [] };
  const pic = {
    governanceFor: async (req, productId) => ({ sections: await sectionsFor(fakePrisma, req.adminUser, productId) }),
    commandRequirement: async (_req, _p, capabilityId) => ({ status: 200, json: { result: { capability_id: capabilityId, ...requirement } } }),
    submitOperation: async (req, productId, cmd, claims) => {
      submissions.push({ actor: req.adminUser.id, productId, cmd, claims });
      return submit ? submit(cmd, claims) : { status: 200, json: { success: true, result: {
        operation_id: cmd.command_id, capability_id: cmd.capability_id, status: "SUCCEEDED", executed: true, outcome_known: true,
        source_version: cmd.target.expected_version + 1,
      } } };
    },
    readOperation: async (_req, _p, operationId) => {
      const { cmd } = submissions.find(({ cmd }) => cmd.command_id === operationId);
      return { status: 200, json: { result: {
        operation_id: operationId, capability_id: cmd.capability_id, status: opStatus, executed: opStatus === "SUCCEEDED",
        outcome_known: true, source_version: cmd.target.expected_version + 1, ...operationOverride?.(),
      } } };
    },
    readResource: async (_req, productId, capability, collection, query, resourceId = null) => {
      reads.push({ productId, capability, collection, query, resourceId });
      if (resourceId) return detailItem ? { status: 200, json: { result: { data: { items: [detailItem()] }, scope: detailScope() } } } : { status: 404, json: { error: { reason: "NOT_FOUND" } } };
      if (collection === KARRYAM.unified) {
        if (unified !== "ok") return { status: unified === "missing" ? 404 : 403, json: { error: { code: unified === "missing" ? "NOT_FOUND" : "FORBIDDEN", reason: unified === "missing" ? "UNKNOWN_COLLECTION" : "SCOPE_DENIED" } } };
        return { status: 200, json: { result: { data: { items: collections.unified }, scope: SCOPE, continuation: null } } };
      }
      if (collection === KARRYAM.providerDocuments) return { status: 200, json: { result: { data: { items: [
        { reference: "doc-1", references: [{ kind: "case", reference: "case-1" }, { kind: "media_object", reference: "media-1" }] },
        { reference: "opaque-document-id", references: [{ kind: "case", reference: "case-1" }] },
        { reference: "doc-2", references: [{ kind: "case", reference: "case-2" }] },
      ] }, scope: SCOPE } } };
      if (collection === KARRYAM.outcomes) return { status: 200, json: { result: { data: { items: collections.outcomes } } } };
      const kind = Object.keys(KARRYAM.families).find((k) => KARRYAM.families[k] === collection);
      if (families[kind] === "fail") return { status: 503, json: { error: { reason: "BRIDGE_UNAVAILABLE" } } };
      return { status: 200, json: { result: { data: { items: collections.families[kind] }, scope: SCOPE } } };
    },
  };
  const requestStore = memoryRequestStore(audits);
  const accessDeps = {
    effectiveGrants: (user, module) => access.effectiveGrants(fakePrisma, user, { module }),
    grantsAllow: access.grantsAllow,
    departmentRole: async (user) => access.departmentRole(user, await access.explicitGrants(fakePrisma, user)),
  };
  const audit = async (entry) => audits.push(entry);
  const actionRequests = createActionRequestService({ store: requestStore, pic, governance, access: accessDeps, now: () => clock });
  const store = memoryInboxStore();
  const service = createInboxService({ store, pic, actionRequests, governance, access: accessDeps, audit, env: {}, now: () => clock });
  return { service, store, requestStore, actionRequests, audits, reads, submissions, collections, advance: (ms) => { clock += ms; } };
}

const req = (user) => ({ adminUser: user, headers: {} });
const lead = staff("ver-lead", { isTeamLead: true });
const lead2 = staff("ver-lead-2", { isTeamLead: true });
const viewer = staff("ver-staff");
const outsider = staff("fin-1", { department: "FINANCE" });

async function synced(f, items) {
  f.collections.unified.push(...items);
  return f.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "karryam", scope: SCOPE } });
}

test("sync: unified collection, exact scope and window, idempotent, never older; audited", async () => {
  const f = fixture();
  const a = item({ reference: "case-a", version: 3 });
  const b = item({ reference: "case-b", kind: "vendor-cases", subjectType: "VENDOR", service: "vendor-service", version: 1 });
  const s1 = await synced(f, [a, b, item({ product: "cfmeet" })]);
  assert.equal(s1.mode, "UNIFIED");
  assert.equal(s1.inserted, 2);
  assert.equal(s1.skipped, 1);
  const q = f.reads[0].query;
  assert.deepEqual([q.market, q.organization, q.zone, q.tenant, q.purpose, q.limit], [SCOPE.market, SCOPE.organization, SCOPE.zone, SCOPE.tenant, "verification_inbox", 100]);
  assert.equal(Date.parse(q.end) - Date.parse(q.start), 30 * 24 * 3600 * 1000);
  assert.equal(f.audits.at(-1).action, "VERIFICATION_INBOX_SYNCED");

  f.collections.unified.length = 0;
  const s2 = await synced(f, [a, item({ reference: "case-b", kind: "vendor-cases", subjectType: "VENDOR", version: 0 })]);
  assert.equal(s2.unchanged, 1);
  assert.equal(s2.stale, 1, "an older version never overwrites");
  // Scope is required; viewers without the section cannot sync.
  await assert.rejects(() => f.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "karryam", scope: { market: "ng" } } }), (e) => e.code === "SCOPE_REQUIRED");
  await assert.rejects(() => f.service.sync({ actor: outsider, req: req(outsider), body: { product_id: "karryam", scope: SCOPE } }), (e) => e.code === "SECTION_VIEW_REQUIRED");
  await assert.rejects(() => f.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "cfmeet", scope: SCOPE } }), (e) => e.code === "PRODUCT_NOT_GOVERNED");
});

test("sync: a 90-day span is read as windows the product accepts (at most 31 days each)", async () => {
  const f = fixture();
  f.collections.unified.push(item({ reference: "case-w", version: 1 }));
  await f.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "karryam", scope: SCOPE, window_days: 90 } });
  const windows = f.reads.filter((r) => r.collection === KARRYAM.unified).map((r) => r.query);
  assert.equal(windows.length, 3);
  for (const q of windows) assert.ok(Date.parse(q.end) - Date.parse(q.start) <= 31 * 24 * 3600 * 1000);
  // Newest first, back to back, covering the whole span.
  for (let i = 1; i < windows.length; i += 1) assert.equal(windows[i].end, windows[i - 1].start);
  assert.equal(Date.parse(windows[0].end) - Date.parse(windows.at(-1).start), 90 * 24 * 3600 * 1000);
});

test("sync: falls back to case families when the unified collection is not served; stops on a real refusal", async () => {
  const f = fixture({ unified: "missing", families: { "vendor-cases": "fail" } });
  f.collections.families["provider-cases"].push(item({ reference: "p1", unified: false }));
  f.collections.families["organization-submissions"].push({ reference: "o1", status: "SUBMITTED", source_version: 2, references: [{ kind: "organization", reference: "org-1" }] });
  const s = await f.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "karryam", scope: SCOPE } });
  assert.equal(s.mode, "FAMILIES");
  assert.equal(s.inserted, 2);
  assert.equal(s.collections.find((c) => c.collection === KARRYAM.families["vendor-cases"]).read, false);
  const list = await f.service.list({ actor: viewer, query: { subject_type: "COMPANY" } });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].source_service, "fleet-partner-service");

  const denied = fixture({ unified: "denied" });
  await assert.rejects(() => denied.service.sync({ actor: viewer, req: req(viewer), body: { product_id: "karryam", scope: SCOPE } }), (e) => e.code === "SCOPE_DENIED" && e.statusCode === 403);
});

test("list/get: one queue with filters; only staff with the verification section see it", async () => {
  const f = fixture();
  await synced(f, [item({ reference: "r1" }), item({ reference: "t1", subjectType: "TAXI_DRIVER", service: "driver-taxi-service" })]);
  assert.equal((await f.service.list({ actor: viewer, query: {} })).items.length, 2);
  assert.equal((await f.service.list({ actor: viewer, query: { source_service: "driver-taxi-service" } })).items[0].subject_type, "TAXI_DRIVER");
  assert.equal((await f.service.list({ actor: outsider, query: {} })).items.length, 0);
  await assert.rejects(() => f.service.list({ actor: outsider, query: { product_id: "karryam" } }), (e) => e.code === "SECTION_VIEW_REQUIRED");
  await assert.rejects(() => f.service.list({ actor: viewer, query: { subject_type: "ALIEN" } }), (e) => e.code === "VALIDATION_FAILED");
  const id = (await f.service.list({ actor: viewer, query: {} })).items[0].id;
  await assert.rejects(() => f.service.get({ actor: outsider, id }), (e) => e.statusCode === 404);
  const got = await f.service.get({ actor: viewer, id });
  assert.equal(got.case.decidable, false);
  assert.equal(got.case.scope.zone, SCOPE.zone);
});

test("profiles: one entry per vendor or person with every case, filtered, sorted and paged", async () => {
  const f = fixture();
  const day = (d) => `2026-11-${String(d).padStart(2, "0")}T10:00:00Z`;
  await synced(f, [
    item({ reference: "biz", kind: "vendor-cases", subjectType: "VENDOR", subject: "vb_1", organization: "vb_1", createdAt: day(20) }),
    item({ reference: "branch", kind: "vendor-cases", subjectType: "VENDOR_BRANCH", subject: "vbr_1", organization: "vb_1", createdAt: day(22) }),
    item({ reference: "drv", subjectType: "TAXI_DRIVER", service: "driver-taxi-service", subject: "d1", createdAt: day(10) }),
    item({ reference: "car", subjectType: "VEHICLE", service: "driver-taxi-service", subject: "v1", owner: "d1", createdAt: day(11) }),
    item({ reference: "done", subjectType: "TAXI_DRIVER", service: "driver-taxi-service", subject: "d2", status: "VERIFIED", createdAt: day(25) }),
  ]);
  const page = await f.service.profiles({ actor: viewer, query: { product_id: "karryam" } });
  assert.equal(page.total, 2, "Needs review by default: the vendor and the waiting driver");
  assert.deepEqual(page.items.map((p) => p.key), ["vendor:vb_1", "provider:driver-taxi-service:d1"], "newest first");
  assert.deepEqual(page.items[1].cases.map((c) => c.case_reference).sort(), ["car", "drv"], "a vehicle sits under its driver");
  assert.equal(page.items[1].cases.find((c) => c.case_reference === "car").owner_id, "d1");
  assert.deepEqual(page.items[0].cases.map((c) => c.case_reference).sort(), ["biz", "branch"], "a vendor's branch check sits under the vendor");
  const oldest = await f.service.profiles({ actor: viewer, query: { product_id: "karryam", sort: "oldest" } });
  assert.deepEqual(oldest.items.map((p) => p.key), ["provider:driver-taxi-service:d1", "vendor:vb_1"]);
  assert.deepEqual((await f.service.profiles({ actor: viewer, query: { product_id: "karryam", status: "verified" } })).items.map((p) => p.key), ["provider:driver-taxi-service:d2"]);
  // The Vehicles tab finds the driver through their vehicle.
  assert.deepEqual((await f.service.profiles({ actor: viewer, query: { product_id: "karryam", subject_type: "VEHICLE" } })).items.map((p) => p.key), ["provider:driver-taxi-service:d1"]);
  assert.equal((await f.service.profiles({ actor: viewer, query: { product_id: "karryam", status: "all" } })).total, 3, "the vehicle adds no profile of its own");
  assert.deepEqual((await f.service.profiles({ actor: viewer, query: { product_id: "karryam", case_kind: "vendor-cases" } })).items.map((p) => p.key), ["vendor:vb_1"]);
  assert.deepEqual((await f.service.profiles({ actor: viewer, query: { product_id: "karryam", submitted_since: day(15) } })).items.map((p) => p.key), ["vendor:vb_1"]);
  const second = await f.service.profiles({ actor: viewer, query: { product_id: "karryam", page: "2", page_size: "1" } });
  assert.deepEqual([second.total, second.page, second.items.map((p) => p.key)], [2, 2, ["provider:driver-taxi-service:d1"]]);
  for (const bad of [{ status: "maybe" }, { sort: "random" }, { page: "0" }, { page_size: "500" }, { submitted_since: "soon" }, { q: "x" }]) {
    await assert.rejects(() => f.service.profiles({ actor: viewer, query: { product_id: "karryam", ...bad } }), (e) => e.code === "VALIDATION_FAILED", JSON.stringify(bad));
  }
  await assert.rejects(() => f.service.profiles({ actor: outsider, query: { product_id: "karryam" } }), (e) => e.code === "SECTION_VIEW_REQUIRED");
});

test("decide REJECT directly: EDIT required and a later case version alone never confirms the command", async () => {
  const f = fixture();
  await synced(f, [item({ reference: "case-1", version: 3 })]);
  const id = (await f.service.list({ actor: viewer, query: {} })).items[0].id;
  const body = { action: "REJECT", reason_code: "DOCUMENT_EXPIRED", note: "Licence expired in 2025" };
  const detail = await f.service.get({ actor: lead, req: req(lead), id });
  assert.deepEqual(detail.case.document_refs, [{ kind: "DOCUMENT", reference: "media-1" }]);
  assert.equal(detail.case.documents_incomplete, true, "one of two expected media bindings is absent");
  await assert.rejects(f.service.decide({ actor: lead, req: req(lead), id, body: { ...body, expected_version: 2 } }), e => e.code === "CASE_VERSION_ADVANCED");
  await assert.rejects(() => f.service.decide({ actor: viewer, req: req(viewer), id, body }), (e) => e.code === "SECTION_EDIT_REQUIRED");
  await assert.rejects(() => f.service.decide({ actor: lead, req: req(lead), id, body: { ...body, note: "" } }), (e) => e.code === "VALIDATION_FAILED");
  const r = await f.service.decide({ actor: lead, req: req(lead), id, body });
  assert.equal(r.decision.mode, "DIRECT");
  assert.equal(r.decision.status, "SUBMITTED", "submitted, not assumed done");
  assert.equal(r.decision.outcome_known, false);
  const sent = f.submissions.at(-1);
  assert.equal(sent.cmd.params.body.action, "REJECT");
  assert.equal(sent.cmd.target.expected_version, 3);
  assert.deepEqual(sent.claims.sections.find((s) => s.s === "verification"), { s: "verification", m: "EDIT" });
  assert.ok(!("approval" in sent.claims));
  assert.equal(r.decision.command_digest, digestOf(sent.cmd));
  assert.equal((await f.service.get({ actor: viewer, id })).case.status, "PENDING_REVIEW", "a decision never writes the case");
  assert.deepEqual(f.audits.slice(-2).map((a) => a.action), ["VERIFICATION_CASE_DECISION_REQUESTED", "VERIFICATION_CASE_DECISION_SUBMITTED"]);
  // One open decision per case.
  await assert.rejects(() => f.service.decide({ actor: lead2, req: req(lead2), id, body }), (e) => e.code === "DECISION_ALREADY_OPEN");
  // Neither observation includes the receipt for the decision.
  f.collections.unified.length = 0;
  await synced(f, [item({ reference: "case-1", version: 3 })]);
  assert.equal((await f.service.get({ actor: viewer, id })).decisions[0].status, "SUBMITTED");
  f.collections.unified.length = 0;
  const s = await synced(f, [item({ reference: "case-1", version: 4, status: "REJECTED" })]);
  assert.equal(s.decisions_confirmed, 0);
  const d = (await f.service.get({ actor: viewer, id })).decisions[0];
  assert.deepEqual([d.status, d.confirmed_status, d.confirmed_version], ["SUBMITTED", null, null]);
});

test("a lost verification submission response leaves one pending command for readback", async () => {
  const f = fixture({ submit: () => { throw new Error("transport interrupted"); },
    detailItem: () => item({ reference: "case-interrupted", unified: false, version: 4, status: "REJECTED" }) });
  await synced(f, [item({ reference: "case-interrupted", version: 3 })]);
  const id = (await f.service.list({ actor: viewer, query: {} })).items[0].id;
  const input = { actor: lead, req: req(lead), id, body: { action: "REJECT", reason_code: "DOCUMENT_EXPIRED", note: "Document expired" } };
  const { decision } = await f.service.decide(input);
  assert.equal(decision.status, "SUBMITTED");
  assert.equal(decision.operation_id, decision.command_id);
  await assert.rejects(() => f.service.decide(input), (e) => e.code === "DECISION_ALREADY_OPEN");
  assert.equal((await f.service.readback({ actor: lead, req: req(lead), id: decision.id })).decision.status, "CONFIRMED");
  assert.equal(f.submissions.length, 1);
});

test("decide: a product refusal is recorded as FAILED and frees the case", async () => {
  const f = fixture({ submit: () => ({ status: 409, json: { error: { code: "CONFLICT", reason: "SOURCE_VERSION_CONFLICT" } } }) });
  await synced(f, [item({ reference: "case-2" })]);
  const id = (await f.service.list({ actor: viewer, query: {} })).items[0].id;
  const r = await f.service.decide({ actor: lead, req: req(lead), id, body: { action: "REQUEST_MORE_INFO", reason_code: "INSUFFICIENT_EVIDENCE", note: "Selfie is blurred", params: { remediation: "PROVIDE_ADDITIONAL_DOCUMENT" } } });
  assert.deepEqual([r.decision.status, r.decision.failure_reason, r.decision.product_http_status], ["FAILED", "SOURCE_VERSION_CONFLICT", 409]);
  assert.equal(f.audits.at(-1).action, "VERIFICATION_CASE_DECISION_FAILED");
  const again = await f.service.decide({ actor: lead, req: req(lead), id, body: { action: "REJECT", reason_code: "INSUFFICIENT_EVIDENCE", note: "Second attempt" } });
  assert.equal(again.decision.status, "FAILED");
});

test("an explicitly granted officer directly decides every supported subject without a leader or approval", async () => {
  const officer = staff("officer");
  grants.push({ adminUserId: officer.id, module: "karryam", section: "verification", mode: "EDIT" });
  try {
    for (const subjectType of S.SUBJECT_TYPES) {
      const kind = subjectType === "COMPANY" ? "organization-submissions" : ["VENDOR", "VENDOR_BRANCH", "BRAND"].includes(subjectType) ? "vendor-cases" : "provider-cases";
      for (const action of ["APPROVE", "SUSPEND", "REJECT", "REQUEST_MORE_INFO", ...(kind === "vendor-cases" ? ["REOPEN_CASE"] : [])]) {
        const f = fixture({ detailItem: () => observed, requirement: { hq_approval_required: false, approval_mode: "PER_ACTION", approval_actions: [] } });
        const status = action === "SUSPEND" ? "VERIFIED" : action === "REOPEN_CASE" ? "REJECTED" : "PENDING_REVIEW";
        const observed = item({ kind, subjectType, status, extraRefs: [{ kind: "business", reference: "biz-1" }] });
        await synced(f, [observed]);
        const id = (await f.service.list({ actor: officer, query: {} })).items[0].id;
        const params = action === "REOPEN_CASE" ? { appeal_ref: "appeal-1" } : action === "APPROVE" && kind === "vendor-cases" ? { expires_on: "2028-01-01" } : {};
        const body = { action, reason_code: "OTHER_REVIEWED", note: "Evidence checked", params };
        const r = await f.service.decide({ actor: officer, req: req(officer), id, body });
        assert.equal(r.decision.mode, "DIRECT");
        assert.equal(r.decision.requester_id, officer.id);
        assert.equal(f.audits.at(-1).adminUserId, officer.id);
        assert.equal(f.requestStore.rows.size, 0);
        assert.equal(f.submissions.length, 1);
        const sent = f.submissions[0];
        assert.equal(sent.claims.approval, undefined);
        assert.equal(R.validateBody(R.capability("verification.command.submit"), sent.cmd.params.body).valid, true, action);
      }
    }
  } finally { grants.pop(); }
});

test("own personal and business identifiers are refused, even for leaders", async () => {
  for (const id of ["rider-1", "org-9"]) {
    const actor = staff(id, { isTeamLead: true });
    const f = fixture();
    await synced(f, [item()]);
    const row = (await f.service.list({ actor, query: {} })).items[0];
    await assert.rejects(f.service.decide({ actor, req: req(actor), id: row.id, body: {} }), e => e.code === "SELF_VERIFICATION");
    assert.equal(f.submissions.length, 0);
  }
});

test("stale policy cannot open an approval or silently bypass an active contract", async () => {
  const f = fixture({ requirement: { hq_approval_required: true, approval_mode: "PER_ACTION", approval_actions: ["APPROVE"] } });
  await synced(f, [item()]);
  const id = (await f.service.list({ actor: lead, query: {} })).items[0].id;
  await assert.rejects(f.service.decide({ actor: lead, req: req(lead), id, body: { action: "APPROVE", reason_code: "CHECKS_PASSED", note: "Documents valid" } }), e => e.code === "VERIFICATION_CONTRACT_OUTDATED");
  assert.equal(f.requestStore.rows.size, 0);
  assert.equal(f.submissions.length, 0);
});

test("readback: product operation status and a fresh case observation; FAILED from the product is recorded", async () => {
  let version = 3;
  let override;
  let scope = SCOPE;
  const f = fixture({ operationOverride: () => override, detailScope: () => scope,
    detailItem: () => item({ reference: "case-6", unified: false, version, status: "APPROVED" }) });
  await synced(f, [item({ reference: "case-6", version: 3 })]);
  const id = (await f.service.list({ actor: viewer, query: {} })).items[0].id;
  const r = await f.service.decide({ actor: lead, req: req(lead), id, body: { action: "REQUEST_MORE_INFO", reason_code: "INSUFFICIENT_EVIDENCE", note: "Need a clearer photo" } });
  const rb1 = await f.service.readback({ actor: viewer, req: req(viewer), id: r.decision.id });
  assert.equal(rb1.operation.status, "SUCCEEDED");
  assert.equal(rb1.decision.status, "SUBMITTED", "product success is not a case outcome");
  version = 4;
  override = { operation_id: randomUUID() };
  const unbound = await f.service.readback({ actor: viewer, req: req(viewer), id: r.decision.id });
  assert.equal(unbound.operation.reason, "OPERATION_BINDING_MISMATCH");
  assert.equal(unbound.decision.status, "SUBMITTED");
  override = undefined;
  scope = { ...SCOPE, tenant: "another-tenant" };
  const wrongTenant = await f.service.readback({ actor: viewer, req: req(viewer), id: r.decision.id });
  assert.equal(wrongTenant.case_observation.reason, "CASE_SCOPE_MISMATCH");
  assert.equal(wrongTenant.decision.status, "SUBMITTED");
  scope = SCOPE;
  const rb2 = await f.service.readback({ actor: viewer, req: req(viewer), id: r.decision.id });
  assert.equal(rb2.case_observation.read, true);
  assert.equal(rb2.decision.status, "CONFIRMED");
  assert.equal(f.reads.at(-1).resourceId, "case-6");
  assert.equal(f.reads.at(-1).collection, "verification.resources.provider-cases.detail");
  assert.equal(f.audits.at(-1).action, "VERIFICATION_CASE_DECISION_READBACK");

  const g = fixture({ opStatus: "FAILED" });
  await synced(g, [item({ reference: "case-7" })]);
  const gid = (await g.service.list({ actor: viewer, query: {} })).items[0].id;
  const gr = await g.service.decide({ actor: lead, req: req(lead), id: gid, body: { action: "REJECT", reason_code: "DOCUMENT_EXPIRED", note: "Expired" } });
  assert.equal((await g.service.readback({ actor: viewer, req: req(viewer), id: gr.decision.id })).decision.status, "FAILED");
});

test("section gate: SUPER passes, verification staff pass VIEW, only leaders pass EDIT, others refused", async () => {
  const gate = sectionGate({ governance, hasSection: (user, module, section, mode) => access.hasEffectiveSection(fakePrisma, user, module, section, mode) });
  const run = (mw, user) => new Promise((resolve) => mw({ adminUser: user }, {}, (err) => resolve(err || null)));
  assert.equal(await run(gate("VIEW"), { id: "s", tier: "SUPER", status: "ACTIVE" }), null);
  assert.equal(await run(gate("VIEW"), viewer), null);
  assert.equal((await run(gate("EDIT"), viewer)).statusCode, 403);
  assert.equal(await run(gate("EDIT"), lead), null);
  assert.equal((await run(gate("VIEW"), outsider)).statusCode, 403);
  assert.equal((await run(gate("VIEW"), null)).statusCode, 401);
});

test("HTTP: session and readiness first; section gate per route; recent MFA on decisions; JSON envelope", async (t) => {
  const http = require("node:http");
  const express = require("express");
  const { requestContext } = require("../src/shared/middlewares/request-context.middleware");
  const { errorHandler } = require("../src/shared/middlewares/error.middleware");
  const { requireRecentMfa } = require("../src/shared/middlewares/auth.middleware");
  const { createInboxRouter } = require("../src/modules/verification/inbox/inbox.routes");
  const { closeServer } = require("./helpers/server-close");
  const f = fixture();
  await synced(f, [item({ reference: "case-http" })]);
  let ready = true;
  const users = { lead, viewer, outsider };
  const router = createInboxRouter({
    service: f.service,
    readiness: { isReady: async () => ready },
    authenticate: (req, _res, next) => {
      req.adminUser = users[req.get("x-user")];
      req.authSession = req.get("x-no-session") ? null : { id: "sess", tokenIssuedAt: Math.floor(Date.now() / 1000) - 60, mfaVerifiedAt: req.get("x-no-mfa") ? null : new Date(Date.now() - 1000) };
      next();
    },
    requireAuthSchema: (_req, _res, next) => next(),
    requireRecentMfa,
    requireSection: sectionGate({ governance, hasSection: (user, module, section, mode) => access.hasEffectiveSection(fakePrisma, user, module, section, mode) }),
  });
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use("/api/verification/inbox", router);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(server));
  const call = async (method, path, user, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/verification/inbox${path}`, { method, headers: { "content-type": "application/json", "x-user": user, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null), cache: res.headers.get("cache-control") };
  };
  const listed = await call("GET", "/cases", "viewer");
  assert.equal(listed.status, 200);
  assert.equal(listed.cache, "no-store");
  assert.equal(listed.json.data.items.length, 1);
  const id = listed.json.data.items[0].id;
  assert.equal((await call("GET", "/cases", "outsider")).status, 403);
  assert.equal((await call("GET", "/cases", "viewer", null, { "x-no-session": "1" })).status, 403);
  const body = { action: "REJECT", reason_code: "DOCUMENT_EXPIRED", note: "Expired licence" };
  assert.equal((await call("POST", `/cases/${id}/decisions`, "viewer", body)).status, 403, "VIEW is not enough to decide");
  assert.equal((await call("POST", `/cases/${id}/decisions`, "lead", body, { "x-no-mfa": "1" })).status, 403, "decisions need a recent MFA step-up");
  const decided = await call("POST", `/cases/${id}/decisions`, "lead", body);
  assert.equal(decided.status, 200);
  assert.equal(decided.json.data.decision.status, "SUBMITTED");
  assert.equal((await call("GET", "/meta", "viewer")).json.data.products[0].product_id, "karryam");
  ready = false;
  assert.equal((await call("GET", "/cases", "viewer")).status, 503);
});

test("PIC client: resource and operation readback paths are fixed, validated and carry the sections claim", async () => {
  const { createProductGateway } = require("../src/modules/product-gateway");
  const seen = [];
  const gw = createProductGateway({
    env: { PRODUCT_INTEGRATION_ENABLED: "true", PRODUCT_INTEGRATION_CORE_URL: "http://127.0.0.1:9", PRODUCT_INTEGRATION_HQ_DELEGATION_KEY_FILE: require("node:path").resolve("/k"), PRODUCT_INTEGRATION_HQ_DELEGATION_KID: "kid-1" },
    readKey: async () => Buffer.alloc(32, 7),
    authenticate: (_q, _s, n) => n(), requireAuthSchema: (_q, _s, n) => n(), requireRecentMfa: () => (_q, _s, n) => n(),
    call: async (_transport, opts) => { seen.push(opts); return { status: 200, json: { result: {} } }; },
  });
  const r = { adminUser: viewer, authSession: { id: "s", tokenIssuedAt: Math.floor(Date.now() / 1000) - 5, mfaVerifiedAt: null }, headers: {} };
  await gw.picClient.readResource(r, "karryam", "karryam.verification.read", KARRYAM.unified, { ...SCOPE, purpose: "verification_inbox", limit: 100 });
  assert.equal(seen[0].path, `/internal/pic/v1/products/karryam/resources/karryam.verification.read/${KARRYAM.unified}?market=ng-lagos&organization=karryam&zone=lagos-island&tenant=default&purpose=verification_inbox&limit=100`);
  const claims = JSON.parse(Buffer.from(seen[0].headers["X-CF-HQ-Delegation"].split(".")[1], "base64url").toString());
  assert.deepEqual(claims.sections.find((s) => s.s === "verification"), { s: "verification", m: "VIEW" });
  await gw.picClient.readResource(r, "karryam", "karryam.verification.read", "verification.resources.provider-cases.detail", { ...SCOPE, purpose: "x" }, "case-1");
  assert.match(seen[1].path, /provider-cases\.detail\/case-1\?/);
  await gw.picClient.readOperation(r, "karryam", "op-1");
  assert.equal(seen[2].path, "/internal/pic/v1/products/karryam/operations/op-1");
  await assert.rejects(() => gw.picClient.readResource(r, "karryam", "karryam.verification.read", KARRYAM.unified, { secret: "x" }), (e) => e.statusCode === 400);
  await assert.rejects(() => gw.picClient.readResource(r, "karryam", "../x", KARRYAM.unified, {}), (e) => e.statusCode === 400);
  await assert.rejects(() => gw.picClient.readOperation(r, "karryam", "a/b"), (e) => e.statusCode === 400);
  assert.equal(seen.length, 3);
});

test("linked personal accounts and vendor parents cannot be decided through aliases or a stale binding", async () => {
  const actor = { ...lead, mainAppUserId: "BIZ-1" };
  const vendor = item({ kind: "vendor-cases", subjectType: "VENDOR_BRANCH" });
  const bound = { ...vendor, references: [...vendor.references, { kind: "business", reference: "biz-1" }] };
  for (const [detail, code] of [[bound, "SELF_VERIFICATION"], [vendor, "CASE_OWNER_UNCONFIRMED"],
    [{ ...bound, source_version: 7 }, "CASE_OWNER_UNCONFIRMED"], [{ ...bound, reference: "other" }, "CASE_OWNER_UNCONFIRMED"]]) {
    const f = fixture({ detailItem: () => detail });
    await synced(f, [vendor]);
    const id = (await f.service.list({ actor, query: {} })).items[0].id;
    assert.equal((await f.service.get({ actor, req: req(actor), id })).case.decidable, false);
    await assert.rejects(f.service.decide({ actor, req: req(actor), id, body: { action: "REJECT", reason_code: "OTHER_REVIEWED", note: "Evidence checked" } }), e => e.code === code);
    assert.equal(f.submissions.length, 0);
  }
  const f = fixture();
  await synced(f, [item()]);
  const id = (await f.service.list({ actor, query: {} })).items[0].id;
  await assert.rejects(f.service.decide({ actor: { ...actor, mainAppUserId: "RIDER-1" }, req: req(actor), id, body: {} }), e => e.code === "SELF_VERIFICATION");
});

test("store: Needs review, search and oldest-first reach the query", async () => {
  const { createInboxStore } = require("../src/modules/verification/inbox/inbox.store");
  const calls = [];
  const store = createInboxStore({ $queryRaw: async () => [{ ready: true }], hqVerificationCase: { findMany: async (args) => { calls.push(args); return []; } } });
  await store.listCases({ products: ["karryam"], statusIn: ["PENDING_REVIEW"], search: "vb_98d0", oldestFirst: true });
  const q = calls[0];
  assert.deepEqual(q.where.status, { in: ["PENDING_REVIEW"] });
  assert.equal(q.where.OR.length, 3);
  assert.deepEqual(q.orderBy[0], { sourceCreatedAt: { sort: "asc", nulls: "last" } });
});

test("store: profile pages bind every filter value and group by vendor business", async () => {
  const { createInboxStore } = require("../src/modules/verification/inbox/inbox.store");
  const raw = [];
  const store = createInboxStore({
    $queryRaw: async () => [{ ready: true, owner: true }],
    $queryRawUnsafe: async (sql, ...params) => { raw.push({ sql, params }); return raw.length === 1 ? [{ total: 1 }] : raw.length === 2 ? [{ profile_key: "vendor:vb_1" }] : [{ id: "c1" }]; },
    hqVerificationCase: { findMany: async (args) => [{ id: args.where.id.in[0] }] },
  });
  const out = await store.listProfiles({ products: ["karryam"], caseKind: "vendor-cases", statuses: ["PENDING_REVIEW"], since: "2026-12-01T00:00:00.000Z", search: "vb_1%", oldestFirst: true, offset: 20, limit: 20 });
  assert.deepEqual(out, { total: 1, keys: ["vendor:vb_1"], cases: [{ id: "c1" }] });
  const [count, page, ids] = raw;
  assert.match(count.sql, /'vendor:' \|\| COALESCE\(organization_id, subject_id, case_reference\)/);
  assert.match(count.sql, /'provider:' \|\| source_service \|\| ':' \|\| COALESCE\(owner_id, subject_id, case_reference\)/);
  assert.match(count.sql, /OR owner_id ILIKE \$5/, "a driver's reference also finds their vehicles");
  assert.deepEqual(count.params, [["karryam"], "vendor-cases", ["PENDING_REVIEW"], "2026-12-01T00:00:00.000Z", "%vb\\_1\\%%"]);
  assert.match(page.sql, /ORDER BY min\(submitted\) ASC NULLS LAST, profile_key LIMIT \$6::int OFFSET \$7::int$/);
  assert.deepEqual(page.params.slice(-2), [20, 20]);
  assert.ok(!/vb_1|karryam|PENDING/.test(count.sql + page.sql), "values never reach the SQL text");
  assert.deepEqual(ids.params, [["karryam"], ["vendor:vb_1"]]);
});

test("rolling upgrade omits only optional check type until the display migration is present", async () => {
  const { createInboxStore } = require("../src/modules/verification/inbox/inbox.store");
  for (const [ready, owner] of [[false, false], [true, false], [true, true]]) {
    const calls = [];
    const capture = async args => { calls.push(args); return null; };
    const store = createInboxStore({ $queryRaw: async () => [{ ready, owner }], hqVerificationCase: { findUnique: capture, findMany: capture, create: capture } });
    await store.upsertObserved("karryam", { caseKind: "provider-cases", caseReference: "case", checkType: "BANK", ownerId: "d1" }, SCOPE, "test", new Date());
    await store.findCase("case");
    await store.findCaseByKey("karryam", "provider-cases", "case");
    await store.listCases({ products: ["karryam"], search: "d1" });
    const omit = { ...(ready ? {} : { checkType: true }), ...(owner ? {} : { ownerId: true }) };
    for (const args of calls) assert.deepEqual(args.omit, Object.keys(omit).length ? omit : undefined);
    assert.equal(Object.hasOwn(calls[1].data, "checkType"), ready);
    assert.equal(Object.hasOwn(calls[1].data, "ownerId"), owner);
    assert.equal(calls.at(-1).where.OR.some((c) => "ownerId" in c), owner);
  }
});
