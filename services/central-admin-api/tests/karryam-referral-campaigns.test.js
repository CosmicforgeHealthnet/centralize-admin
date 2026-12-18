"use strict";

// HQ Marketing referral campaigns for Karryam (build plan C7, Wave 2 HQ4):
// content validation, Karryam digest compatibility (vectors produced by the
// Referral owner's own Go code), server-built commands that satisfy the
// operation-command.v1 and Bridge ReferralOwnerCommandSubmission contracts,
// the push paths (direct, and through a product action request approved by
// an independent Marketing leader), live reads joined by digest, the
// leaderboard view, section gating, recent MFA on push and audit.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const express = require("express");

const grants = [];
const fakePrisma = {
  adminSectionGrant: {
    findMany: async ({ where }) => grants.filter((g) => g.adminUserId === where.adminUserId && !g.revokedAt && (!where.module || g.module === where.module)),
  },
};
const dbPath = require.resolve("../src/shared/config/database");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { prisma: fakePrisma, connectDatabase: async () => {} } };

const ApiError = require("../src/shared/utils/ApiError");
const { errorHandler } = require("../src/shared/middlewares/error.middleware");
const access = require("../src/shared/auth/effective-access");
const { governance, sectionsFor } = require("../src/shared/auth/product-sections");
const { digestOf } = require("../src/modules/product-gateway/command-digest");
const { createProductGateway } = require("../src/modules/product-gateway");
const { createActionRequestService } = require("../src/modules/product-action-requests/action-requests.service");
const Content = require("../src/modules/marketing/karryam-referral/campaign-content");
const { buildCommand, ACTIONS, COMMAND_CAPABILITY } = require("../src/modules/marketing/karryam-referral/command-builder");
const L = require("../src/modules/marketing/karryam-referral/live-reads");
const { createReferralCampaignService } = require("../src/modules/marketing/karryam-referral/referral-campaigns.service");
const { createReferralCampaignRouter } = require("../src/modules/marketing/karryam-referral/referral-campaigns.routes");
const { loadReferralCampaignConfig } = require("../src/modules/marketing/karryam-referral/config");
const { closeServer } = require("./helpers/server-close");
const C = require("../../../packages/admin-contracts");
const BRIDGE_SCHEMAS = require("../../karryam-admin/src/bridge/contracts/karrygo-bridge-schemas.v1.json");

const SCOPE = { market: "NG", organization: "karryam", zone: "lagos", tenant: "karryam" };
const staff = (id, extra = {}) => ({ id, tier: "EMPLOYEE", status: "ACTIVE", department: "MARKETING", isTeamLead: false, ...extra });

const FULL = {
  name: "December Double <Rewards> & More", audience: "BOTH", markets: ["Lagos", "cross river", "abuja"],
  starts_at: "2026-12-20T00:00:00Z", ends_at: "2027-01-20T12:30:00+01:00", budget_kobo: 500000000,
  rules: { referrer_bonus: 100000, driver_commission_bps: 1500, driver_window_days: 120 },
  headline: "Earn \u20a6 double \u2014 \u00e9t\u00e9", body: "Invite friends & earn",
  images: { assets: ["media-1", "media:2"], url: "https://cdn.example.com/a.png?x=1&y=2" },
  share_message: "Join me on Karryam: {code}", leaderboard: { metric: "REWARD_KOBO", size: 25, visibility: "PUBLIC" },
  prizes: "1st: N100,000 > 2nd", requires_terms: true,
};
const MINIMAL = { name: "Min", audience: "CUSTOMER", starts_at: "2026-12-01T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", budget_kobo: 0 };

// -- content -------------------------------------------------------------

test("content is normalized like the Referral owner (markets, times, rules, defaults)", () => {
  const c = Content.normalizeContent(FULL);
  assert.deepEqual(c.markets, ["abuja", "cross-river", "lagos"]);
  assert.equal(c.ends_at, "2027-01-20T11:30:00Z");
  assert.equal(c.rules.referrer_bonus, 100000);
  assert.equal(c.rules.customer_welcome, null);
  const m = Content.normalizeContent(MINIMAL);
  assert.deepEqual(m.markets, []);
  assert.deepEqual(m.leaderboard, { metric: "QUALIFIED_REFERRALS", size: 10, visibility: "HQ_ONLY" });
  assert.deepEqual(m.images, { assets: [], url: null });
  assert.equal(m.description, "");
  const bad = (patch, field) => assert.throws(() => Content.normalizeContent({ ...MINIMAL, ...patch }), (e) => e instanceof Content.ContentError && e.field === field);
  bad({ name: "" }, "name");
  bad({ name: " padded" }, "name");
  bad({ name: "line\nbreak" }, "name");
  bad({ audience: "EVERYONE" }, "audience");
  bad({ ends_at: "2026-11-30T00:00:00Z" }, "ends_at");
  bad({ ends_at: "2028-01-01T00:00:00Z" }, "ends_at");
  bad({ starts_at: "tomorrow" }, "starts_at");
  bad({ budget_kobo: -1 }, "budget_kobo");
  bad({ budget_kobo: 1e13 }, "budget_kobo");
  bad({ rules: { driver_commission_bps: 10001 } }, "rules");
  bad({ rules: { driver_activation_jobs: 0 } }, "rules");
  bad({ rules: { unknown: 1 } }, "rules");
  bad({ markets: ["Lagos!"] }, "markets");
  bad({ images: { url: "http://x.example/a.png" } }, "images");
  bad({ images: { url: "https://" + "user" + ":" + "pw" + "@x.example/a.png" } }, "images");
  bad({ images: { url: "https://x.example" } }, "images"); // not normalized (Go keeps it, URL adds "/")
  bad({ images: { assets: Array.from({ length: 9 }, (_, i) => `a${i}`) } }, "images");
  bad({ leaderboard: { size: 51 } }, "leaderboard");
  bad({ headline: "x".repeat(121) }, "headline");
  bad({ extra: 1 }, "extra");
  assert.throws(() => Content.normalizeCode("ab"), Content.ContentError);
  assert.equal(Content.normalizeCode("dec_double"), "DEC_DOUBLE");
});

// Produced by the Referral owner's own code (services/referral-service
// models/campaigns.go: ApplyConfigParams of these exact command parameters,
// Validate, ContentDigest) at KarryGo c6184fca.
const GO_VECTORS = {
  full: "7c146df767ee1cc6c82e419198cc0c5a44b422a66b8209945513b40a1baaa1fc",
  fullTermsV2NoAcceptance: "dd369ddf19d959274dd0294df03c6884c29f7d37aad58ccc954df8389c3b570b",
  minimal: "86373736047392407793e2ca1a3fb47c63f174dc0ef35cbba970f5a7c6dea0de",
  rulesReset: "0732f4d598dcf5f407be07c34244973d9059450bb9ca7a22a5a15b1f11ca052a",
};

test("Karryam content digests match the Referral owner's Go implementation", () => {
  const full = Content.normalizeContent(FULL);
  assert.equal(Content.karryamContentDigest("DEC_DOUBLE", full), GO_VECTORS.full);
  assert.equal(Content.karryamContentDigest("DEC_DOUBLE", full, { termsVersion: 2, requiresTerms: false }), GO_VECTORS.fullTermsV2NoAcceptance);
  assert.equal(Content.karryamContentDigest("DEC_DOUBLE", Content.normalizeContent(MINIMAL)), GO_VECTORS.minimal);
  assert.equal(Content.karryamContentDigest("DEC_DOUBLE", Content.normalizeContent({ ...FULL, rules: {} })), GO_VECTORS.rulesReset);
  assert.equal(Content.goJson({ s: "<a>&\u2028\u2029" }), '{"s":"\\u003ca\\u003e\\u0026\\u2028\\u2029"}');
});

test("command parameters obey the Referral owner's parameter grammar", () => {
  const full = Content.normalizeContent(FULL);
  const create = Content.configParams(full, { create: true });
  assert.equal(create.markets, "abuja,cross-river,lagos");
  assert.equal(create.rules, "referrer_bonus=100000;customer_welcome=default;first_booking=default;driver_welcome=default;driver_commission_bps=1500;driver_activation_jobs=default;driver_window_days=120;milestone5=default;milestone10=default");
  assert.equal(create.images, "asset:media-1,asset:media:2,url:https://cdn.example.com/a.png?x=1&y=2");
  assert.equal(create.leaderboard, "metric=REWARD_KOBO;size=25;visibility=PUBLIC");
  assert.equal(create.budget_kobo, "500000000");
  assert.ok(Object.keys(create).length <= 16);
  const limits = { name: 120, description: 512, markets: 400, starts_at: 25, ends_at: 25, rules: 512, headline: 120, body: 512, images: 512, share_message: 280, leaderboard: 96, prizes: 512 };
  for (const [key, value] of Object.entries(create)) {
    assert.ok(value.length > 0 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value), key);
    if (limits[key]) assert.ok(Buffer.byteLength(value) <= limits[key], key);
  }
  const update = Content.configParams(Content.normalizeContent(MINIMAL), { create: false });
  assert.ok(!("budget_kobo" in update) && !("description" in update));
  assert.equal(update.images, "none");
  assert.equal(update.markets, "ALL");
  assert.deepEqual(Content.clearedFields({ description: "x", body: "" }, { description: "", body: "" }), ["description"]);
});

test("terms: SHA-256 of the body, Karryam TEXT_BLOCK rules", () => {
  const t = Content.normalizeTerms({ title: "Terms", body: "1. Be nice.\r\n2.\tShare.", requires_acceptance: true });
  assert.equal(t.body, "1. Be nice.\n2.\tShare.");
  assert.equal(t.content_sha256, require("node:crypto").createHash("sha256").update(t.body).digest("hex"));
  assert.throws(() => Content.normalizeTerms({ title: "T", body: " lead" }), Content.ContentError);
  assert.throws(() => Content.normalizeTerms({ title: "T", body: "x".repeat(6001) }), Content.ContentError);
  assert.throws(() => Content.normalizeTerms({ title: "T", body: "a\u0001b" }), Content.ContentError);
  assert.throws(() => Content.normalizeTerms({ title: "T", body: "ok", content_sha256: "0".repeat(64) }), (e) => e.field === "content_sha256");
  assert.ok(Content.normalizeTerms({ title: "T", body: "\u00e9".repeat(3000) }));
  assert.throws(() => Content.normalizeTerms({ title: "T", body: "\u00e9".repeat(3001) }), Content.ContentError);
});

// -- command contract ----------------------------------------------------

function checkAgainstSchema(schema, value) {
  assert.deepEqual(Object.keys(value).sort(), [...schema.required].sort());
  for (const [key, prop] of Object.entries(schema.properties)) {
    const v = value[key];
    const options = prop.anyOf || [prop];
    const ok = options.some((o) => {
      if (o.const !== undefined) return v === o.const;
      if (o.enum) return o.enum.includes(v);
      if (o.type === "string") return typeof v === "string" && (!o.pattern || new RegExp(o.pattern).test(v)) && (!o.maxLength || v.length <= o.maxLength);
      if (o.type === "integer") return Number.isInteger(v) && v >= (o.minimum ?? -Infinity);
      if (o.type === "object") return v && typeof v === "object" && Object.keys(v).length <= (o.maxProperties ?? Infinity) && Object.entries(v).every(([k, x]) => new RegExp(o.propertyNames.pattern).test(k) && typeof x === "string" && x.length >= 1);
      return true;
    });
    assert.ok(ok, `bridge field ${key}`);
  }
}

test("server-built commands satisfy operation-command.v1 and the Bridge submission contract", () => {
  const validate = C.compile(C.schemas.SCHEMAS["operation-command.v1"]);
  const schemas = (BRIDGE_SCHEMAS.components || BRIDGE_SCHEMAS).schemas || BRIDGE_SCHEMAS;
  const now = Date.UTC(2026, 11, 5, 10, 0, 0);
  for (const action of Object.keys(ACTIONS)) {
    const params = action === "INCREASE_CAMPAIGN_BUDGET" ? { amount_kobo: "1000" } : action === "UPDATE_CAMPAIGN_DRAFT" ? Content.configParams(Content.normalizeContent(MINIMAL), { create: false }) : action === "CREATE_CAMPAIGN_DRAFT" ? Content.configParams(Content.normalizeContent(MINIMAL), { create: true }) : {};
    const cmd = buildCommand({ action, code: "DEC_DOUBLE", expectedVersion: action === "CREATE_CAMPAIGN_DRAFT" ? 0 : 3, params, scope: SCOPE, programmeId: "karryam", now });
    assert.ok(validate(cmd).valid, `${action} is a valid operation-command.v1`);
    assert.equal(cmd.capability_id, COMMAND_CAPABILITY);
    const body = cmd.params.body;
    checkAgainstSchema(schemas.ReferralOwnerCommandSubmission, body);
    // Server-bound fields equal the command's own values (Karryam Admin binding check).
    assert.equal(body.operation_id, cmd.command_id);
    assert.equal(body.idempotency_key, cmd.idempotency_key);
    assert.equal(body.reason_code, cmd.reason_code);
    assert.equal(body.expected_version, cmd.target.expected_version);
    assert.equal(body.case_ref, cmd.case_reference);
    assert.equal(body.approval_id, "");
    assert.equal(body.requested_at, new Date(now).toISOString());
    assert.equal(body.subject_kind, "programmes");
    assert.equal(body.subject_id, "karryam");
  }
  assert.throws(() => buildCommand({ action: "NOPE", code: "X", expectedVersion: 0, scope: SCOPE, programmeId: "karryam" }));
  assert.throws(() => buildCommand({ action: "PAUSE_CAMPAIGN", code: "DEC", expectedVersion: -1, scope: SCOPE, programmeId: "karryam" }));
  assert.deepEqual(Object.entries(ACTIONS).filter(([, s]) => s.approval).map(([a]) => a).sort(), ["ACTIVATE_CAMPAIGN", "END_CAMPAIGN", "INCREASE_CAMPAIGN_BUDGET", "SCHEDULE_CAMPAIGN"]);
});

// -- live reads ----------------------------------------------------------

const envelope = (items) => ({ success: true, result: { kind: "DETAIL", data: { contract_version: "karryam.owner-resources.v1", items } } });
function liveCampaignItem(code, content, { termsVersion = null, termsSha = null, draft } = {}) {
  const digest = Content.karryamContentDigest(code, content, { termsVersion });
  return {
    reference: code, kind: "campaigns", status: "ACTIVE", source_version: 7, label: content.name,
    dimensions: [
      { name: "audience", value: content.audience, flag: null }, { name: "markets", value: content.markets.length ? content.markets.join("/") : "ALL", flag: null }, { name: "starts_at", value: content.starts_at, flag: null },
      { name: "requires_terms_acceptance", value: null, flag: content.requires_terms },
      { name: "content_sha256", value: digest, flag: null }, { name: "draft_content_sha256", value: draft || digest, flag: null },
      { name: "terms_sha256", value: termsSha, flag: null }, { name: "leaderboard_metric", value: content.leaderboard.metric, flag: null },
    ],
    counters: [{ name: "budget_minor", value: 500000000 }, { name: "spent_minor", value: 1200 }, { name: "terms_version", value: termsVersion }, { name: "referrals_qualified", value: 4 }, { name: "referrer_bonus_minor", value: 100000 }],
    timeline: [{ reference: "e1", type: "ACTIVATED", at: "2026-12-20T00:00:00Z" }],
  };
}

test("live campaign joins HQ revisions and terms by digest; unknown digests are flagged", () => {
  const v1 = Content.normalizeContent(MINIMAL);
  const v2 = Content.normalizeContent({ ...FULL, requires_terms: true });
  const terms = [{ revision: 1, contentSha256: "a".repeat(64), title: "T" }];
  const revisions = [{ revision: 2, content: v2 }, { revision: 1, content: v1 }];
  const live = L.campaignView(L.snapshotItems(envelope([liveCampaignItem("DEC_DOUBLE", v2, { termsVersion: 1, termsSha: "a".repeat(64) })]))[0]);
  assert.equal(live.performance.spent_minor, 1200);
  assert.deepEqual(live.markets, ["abuja", "cross-river", "lagos"]);
  assert.equal(live.rules.referrer_bonus_minor, 100000);
  assert.deepEqual(L.joinCampaign(live, { revisions, terms }), { live_revision: 2, draft_revision: 2, terms_revision: 1, verified: true, unverified: [] });
  // A configuration HQ never authored (or edited outside HQ) is flagged.
  const foreign = L.campaignView(liveCampaignItem("DEC_DOUBLE", Content.normalizeContent({ ...MINIMAL, name: "Edited elsewhere" }), { termsSha: "b".repeat(64) }));
  const j = L.joinCampaign(foreign, { revisions, terms });
  assert.equal(j.verified, false);
  assert.deepEqual(j.unverified, ["LIVE_CONTENT_NOT_AUTHORED_BY_HQ", "DRAFT_CONTENT_NOT_AUTHORED_BY_HQ", "TERMS_NOT_AUTHORED_BY_HQ"]);
});

test("leaderboard resolves rank entries", () => {
  const item = { reference: "DEC_DOUBLE", status: "ACTIVE", source_version: 7,
    dimensions: [{ name: "metric", value: "QUALIFIED_REFERRALS", flag: null }, { name: "visibility", value: "PUBLIC", flag: null },
      { name: "rank_01", value: "person-9:12", flag: null }, { name: "rank_02", value: "person:x:7", flag: null }, { name: "rank_03", value: null, flag: null }],
    counters: [{ name: "entries", value: 2 }, { name: "leaderboard_size", value: 10 }] };
  const board = L.leaderboardView(item);
  assert.equal(board.metric, "QUALIFIED_REFERRALS");
  assert.deepEqual(board.entries.map((e) => [e.rank, e.person_id, e.value]), [[1, "person-9", 12], [2, "person:x", 7]]);
  assert.equal(board.entries_total, 2);
});

// -- service -------------------------------------------------------------

function memoryCampaignStore() {
  const campaigns = new Map();
  const revisions = [];
  const termsRows = [];
  const pushes = [];
  const at = () => new Date();
  return {
    campaigns, revisions, termsRows, pushes,
    async createCampaign({ code, content, contentSha256, note, actorId }) {
      if ([...campaigns.values()].some((c) => c.code === code)) return null;
      const campaign = { id: randomUUID(), code, currentRevision: 1, currentTermsRevision: null, createdBy: actorId, updatedBy: actorId, createdAt: at(), updatedAt: at() };
      campaigns.set(campaign.id, campaign);
      const revision = { id: randomUUID(), campaignId: campaign.id, revision: 1, content, contentSha256, note, createdBy: actorId, createdAt: at() };
      revisions.push(revision);
      return { campaign: { ...campaign }, revision };
    },
    async appendRevision({ campaignId, baseRevision, content, contentSha256, note, actorId }) {
      const c = campaigns.get(campaignId);
      if (!c || c.currentRevision !== baseRevision) return null;
      c.currentRevision += 1;
      const row = { id: randomUUID(), campaignId, revision: c.currentRevision, content, contentSha256, note, createdBy: actorId, createdAt: at() };
      revisions.push(row);
      return row;
    },
    async appendTerms({ campaignId, baseTermsRevision, title, body, contentSha256, requiresAcceptance, actorId }) {
      const c = campaigns.get(campaignId);
      if (!c || c.currentTermsRevision !== baseTermsRevision) return null;
      c.currentTermsRevision = (baseTermsRevision || 0) + 1;
      const row = { id: randomUUID(), campaignId, revision: c.currentTermsRevision, title, body, contentSha256, requiresAcceptance, createdBy: actorId, createdAt: at() };
      termsRows.push(row);
      return row;
    },
    findById: async (id) => (campaigns.has(id) ? { ...campaigns.get(id) } : null),
    list: async () => [...campaigns.values()],
    listByCodes: async (codes) => [...campaigns.values()].filter((c) => codes.includes(c.code)),
    revision: async (campaignId, revision) => revisions.find((r) => r.campaignId === campaignId && r.revision === revision) || null,
    revisions: async (campaignId) => revisions.filter((r) => r.campaignId === campaignId).sort((a, b) => b.revision - a.revision),
    terms: async (campaignId, revision) => termsRows.find((r) => r.campaignId === campaignId && r.revision === revision) || null,
    termsList: async (campaignId) => termsRows.filter((r) => r.campaignId === campaignId).sort((a, b) => b.revision - a.revision),
    pushes: async (campaignId) => pushes.filter((p) => p.campaignId === campaignId).slice().reverse(),
    recordPush: async (data) => { const row = { id: randomUUID(), createdAt: at(), ...data }; pushes.push(row); return row; },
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
    list: async () => [...rows.values()],
    transition: async (id, from, data, auditEntry) => {
      const row = rows.get(id);
      if (!row || row.status !== from) return 0;
      if (auditEntry) audits.push(auditEntry);
      Object.assign(row, data);
      return 1;
    },
  };
}

function fixture({ submit, read, readOperation, scope = SCOPE } = {}) {
  let clock = Date.UTC(2026, 11, 5, 9, 0, 0);
  const audits = [];
  const submissions = [];
  const reads = [];
  const pic = {
    governanceFor: async (req, productId) => ({ sections: await sectionsFor(fakePrisma, req.adminUser, productId) }),
    commandRequirement: async (_req, _p, capabilityId) => ({ status: 200, json: { result: { capability_id: capabilityId, hq_approval_required: true, risk: "R3", contract_revision: 9 } } }),
    submitOperation: async (req, productId, cmd, claims) => {
      submissions.push({ actor: req.adminUser.id, productId, cmd, claims });
      return submit ? submit(cmd, claims) : { status: 200, json: { success: true, result: {
        operation_id: cmd.command_id, capability_id: cmd.capability_id, status: "EXECUTING", executed: false, outcome_known: false,
      } } };
    },
    readOperation,
    readResource: async (req, productId, capabilityId, collectionId, query, id) => {
      reads.push({ productId, capabilityId, collectionId, id, query });
      return read ? read(collectionId, id) : { status: 404, json: { success: false, error: { code: "NOT_FOUND", reason: "NOT_FOUND" } } };
    },
  };
  const actionRequests = createActionRequestService({
    store: memoryRequestStore(audits), pic, governance,
    access: {
      effectiveGrants: (user, module) => access.effectiveGrants(fakePrisma, user, { module }),
      grantsAllow: access.grantsAllow,
      departmentRole: async (user) => access.departmentRole(user, await access.explicitGrants(fakePrisma, user)),
    },
    now: () => clock,
  });
  const store = memoryCampaignStore();
  const service = createReferralCampaignService({
    store, pic, actionRequests, config: { scope, programmeId: "karryam", purpose: "marketing_referral" }, audit: async (entry) => audits.push(entry), now: () => clock,
  });
  return { service, store, actionRequests, audits, submissions, reads, advance: (ms) => { clock += ms; } };
}

const reqOf = (user) => ({ adminUser: user, headers: {} });
const as = (user, extra = {}) => ({ actor: user, req: reqOf(user), ...extra });

test("drafts: immutable revisions with conflict detection, terms with local SHA-256, audited", async () => {
  const f = fixture();
  const marketer = staff("mkt-1");
  const created = await f.service.create(as(marketer, { body: { code: "dec_double", content: MINIMAL, note: "first cut" } }));
  assert.equal(created.campaign.code, "DEC_DOUBLE");
  assert.equal(created.revision.revision, 1);
  assert.equal(created.revision.content_sha256, Content.contentFingerprint(Content.normalizeContent(MINIMAL)));
  await assert.rejects(() => f.service.create(as(marketer, { body: { code: "DEC_DOUBLE", content: MINIMAL } })), (e) => e.code === "CAMPAIGN_CODE_TAKEN");
  await assert.rejects(() => f.service.create(as(marketer, { body: { code: "X1", content: MINIMAL } })), (e) => e.code === "VALIDATION_FAILED");
  const id = created.campaign.id;
  const r2 = await f.service.revise(as(marketer, { id, body: { base_revision: 1, content: FULL } }));
  assert.equal(r2.revision, 2);
  await assert.rejects(() => f.service.revise(as(marketer, { id, body: { base_revision: 1, content: FULL } })), (e) => e.code === "REVISION_CONFLICT");
  await assert.rejects(() => f.service.revise(as(marketer, { id, body: { base_revision: 2, content: { ...FULL, audience: "X" } } })), (e) => e.code === "VALIDATION_FAILED" && e.errors[0].field === "audience");
  const t1 = await f.service.draftTerms(as(marketer, { id, body: { title: "Campaign terms", body: "1. Rules apply.", requires_acceptance: true } }));
  assert.equal(t1.revision, 1);
  assert.equal(t1.content_sha256, Content.termsDigest("1. Rules apply."));
  await assert.rejects(() => f.service.draftTerms(as(marketer, { id, body: { title: "T", body: "x" } })), (e) => e.code === "TERMS_CONFLICT");
  const detail = await f.service.get({ id });
  assert.equal(detail.current_revision.revision, 2);
  assert.deepEqual(detail.revisions.map((r) => r.revision), [2, 1]);
  assert.ok(!("content" in detail.revisions[0]), "history lists metadata; the full text is per revision");
  assert.equal((await f.service.getRevision({ id, revision: 1 })).content.name, "Min");
  assert.deepEqual(f.audits.map((a) => a.action), ["KARRYAM_REFERRAL_CAMPAIGN_CREATED", "KARRYAM_REFERRAL_CAMPAIGN_REVISED", "KARRYAM_REFERRAL_CAMPAIGN_TERMS_DRAFTED"]);
  assert.ok(f.audits.every((a) => a.targetType === "karryam_referral_campaign" && a.metadata.section === "referral"));
});

test("push (direct): server-built command with the sections claim; refusals recorded; no EDIT, no push", async () => {
  const f = fixture({ submit: (cmd) => (cmd.params.body.action === "PAUSE_CAMPAIGN" ? { status: 409, json: { success: false, error: { code: "CONFLICT", reason: "OWNER_VERSION_CONFLICT" } } } : { status: 200, json: { success: true, result: { operation_id: cmd.command_id } } }) });
  const marketer = staff("mkt-1");
  const { campaign } = await f.service.create(as(marketer, { body: { code: "DEC_DOUBLE", content: FULL } }));
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "CREATE_CAMPAIGN_DRAFT", reason: "x" } })), (e) => e.code === "VALIDATION_FAILED");
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "CREATE_CAMPAIGN_DRAFT", expected_version: 2, reason: "Launch draft" } })), (e) => e.code === "VALIDATION_FAILED");
  const out = await f.service.push(as(marketer, { id: campaign.id, body: { action: "CREATE_CAMPAIGN_DRAFT", reason: "Launch draft" } }));
  assert.equal(out.push.outcome, "SUBMITTED");
  assert.equal(out.push.mode, "DIRECT");
  const sent = f.submissions.at(-1);
  assert.equal(sent.productId, "karryam");
  assert.deepEqual(sent.claims.sections.find((s) => s.s === "referral"), { s: "referral", m: "EDIT" });
  assert.ok(!("approval" in sent.claims));
  assert.equal(sent.cmd.params.body.action, "CREATE_CAMPAIGN_DRAFT");
  assert.equal(sent.cmd.params.body.params.budget_kobo, "500000000");
  assert.equal(out.push.command_digest, digestOf(sent.cmd));
  assert.equal(f.audits.at(-1).action, "KARRYAM_REFERRAL_CAMPAIGN_PUSHED");
  // Owner refusal is recorded as REFUSED with the product's reason.
  const refused = await f.service.push(as(marketer, { id: campaign.id, body: { action: "PAUSE_CAMPAIGN", expected_version: 3, reason: "Pause for review" } }));
  assert.equal(refused.push.outcome, "REFUSED");
  assert.equal(refused.push.reason, "OWNER_VERSION_CONFLICT");
  assert.equal(f.audits.at(-1).action, "KARRYAM_REFERRAL_CAMPAIGN_PUSH_FAILED");
  // A department without the section is refused before anything is sent.
  const finance = staff("fin-1", { department: "FINANCE", isTeamLead: true });
  const count = f.submissions.length;
  await assert.rejects(() => f.service.push(as(finance, { id: campaign.id, body: { action: "PAUSE_CAMPAIGN", expected_version: 3, reason: "x".repeat(5) } })), (e) => e.code === "SECTION_EDIT_REQUIRED");
  assert.equal(f.submissions.length, count);
});

test("push: Karryam cannot clear text once set; terms verified locally; scope must be configured", async () => {
  const f = fixture();
  const marketer = staff("mkt-1");
  const { campaign } = await f.service.create(as(marketer, { body: { code: "DEC_DOUBLE", content: FULL } }));
  await f.service.push(as(marketer, { id: campaign.id, body: { action: "CREATE_CAMPAIGN_DRAFT", reason: "Launch draft" } }));
  await f.service.revise(as(marketer, { id: campaign.id, body: { base_revision: 1, content: { ...FULL, description: "" , headline: "" } } }));
  await f.service.revise(as(marketer, { id: campaign.id, body: { base_revision: 2, content: { ...FULL, description: "now set" } } }));
  // Revision 2 would clear the headline Karryam holds.
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "UPDATE_CAMPAIGN_DRAFT", revision: 2, expected_version: 1, reason: "Update copy" } })), (e) => e.code === "CANNOT_CLEAR_FIELD" && e.errors[0].fields.includes("headline"));
  const update = await f.service.push(as(marketer, { id: campaign.id, body: { action: "UPDATE_CAMPAIGN_DRAFT", expected_version: 1, reason: "Update copy" } }));
  assert.equal(update.push.revision, 3);
  assert.equal(f.submissions.at(-1).cmd.params.body.params.description, "now set");
  assert.ok(!("budget_kobo" in f.submissions.at(-1).cmd.params.body.params));
  // Terms: none drafted yet; then a tampered body is caught before sending.
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "PUBLISH_CAMPAIGN_TERMS", expected_version: 2, reason: "Publish terms" } })), (e) => e.code === "TERMS_REQUIRED");
  await f.service.draftTerms(as(marketer, { id: campaign.id, body: { title: "Terms", body: "1. Rules.", requires_acceptance: true } }));
  const sentBefore = f.submissions.length;
  f.store.termsRows[0].body = "1. Changed rules.";
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "PUBLISH_CAMPAIGN_TERMS", expected_version: 2, reason: "Publish terms" } })), (e) => e.code === "TERMS_DIGEST_MISMATCH");
  assert.equal(f.submissions.length, sentBefore);
  f.store.termsRows[0].body = "1. Rules.";
  const terms = await f.service.push(as(marketer, { id: campaign.id, body: { action: "PUBLISH_CAMPAIGN_TERMS", expected_version: 2, reason: "Publish terms" } }));
  assert.deepEqual(f.submissions.at(-1).cmd.params.body.params, { title: "Terms", body: "1. Rules.", content_sha256: Content.termsDigest("1. Rules."), requires_acceptance: "true" });
  assert.equal(terms.push.terms_revision, 1);
  // No scope: 503 for pushes and live reads; drafting still works.
  const g = fixture({ scope: null });
  const c2 = await g.service.create(as(marketer, { body: { code: "NOSCOPE", content: MINIMAL } }));
  await assert.rejects(() => g.service.push(as(marketer, { id: c2.campaign.id, body: { action: "CREATE_CAMPAIGN_DRAFT", reason: "Launch draft" } })), (e) => e.code === "KARRYAM_REFERRAL_SCOPE_NOT_CONFIGURED" && e.statusCode === 503);
  await assert.rejects(() => g.service.liveList(as(marketer)), (e) => e.code === "KARRYAM_REFERRAL_SCOPE_NOT_CONFIGURED");
});

test("push (approval): activation becomes a product action request; an independent Marketing leader approves; the requester executes with the approval claim", async () => {
  const f = fixture({
    readOperation: async (_req, productId, operationId) => {
      assert.equal(productId, "karryam");
      const { cmd } = f.submissions[0];
      assert.equal(operationId, cmd.command_id);
      return { status: 200, json: { success: true, result: {
        operation_id: operationId, capability_id: cmd.capability_id, status: "SUCCEEDED", executed: true, outcome_known: true,
      } } };
    },
  });
  const marketer = staff("mkt-1");
  const lead = staff("mkt-lead", { isTeamLead: true });
  const otherStaff = staff("mkt-2");
  const { campaign } = await f.service.create(as(marketer, { body: { code: "DEC_DOUBLE", content: FULL } }));
  const out = await f.service.push(as(marketer, { id: campaign.id, body: { action: "ACTIVATE_CAMPAIGN", expected_version: 4, reason: "Go live for December" } }));
  assert.equal(out.push.mode, "APPROVAL");
  assert.equal(out.push.outcome, "AWAITING_APPROVAL");
  assert.equal(out.action_request.section, "referral");
  assert.equal(out.action_request.status, "PENDING");
  assert.equal(out.action_request.command_digest, out.push.command_digest);
  assert.equal(out.action_request.command.params.body.action, "ACTIVATE_CAMPAIGN");
  assert.equal(f.submissions.length, 0, "nothing is sent before approval");
  assert.equal(f.audits.at(-1).action, "KARRYAM_REFERRAL_CAMPAIGN_APPROVAL_REQUESTED");
  const id = out.action_request.id;
  await assert.rejects(() => f.actionRequests.decide({ actor: marketer, req: reqOf(marketer), id, decision: "APPROVE" }), (e) => e.code === "APPROVER_MUST_BE_INDEPENDENT");
  await assert.rejects(() => f.actionRequests.decide({ actor: otherStaff, req: reqOf(otherStaff), id, decision: "APPROVE" }), (e) => e.code === "APPROVER_NOT_ELIGIBLE");
  const finLead = staff("fin-lead", { department: "FINANCE", isTeamLead: true });
  await assert.rejects(() => f.actionRequests.decide({ actor: finLead, req: reqOf(finLead), id, decision: "APPROVE" }), (e) => e.code === "APPROVER_NOT_ELIGIBLE");
  const approved = await f.actionRequests.decide({ actor: lead, req: reqOf(lead), id, decision: "APPROVE" });
  assert.equal(approved.status, "APPROVED");
  const executed = await f.actionRequests.execute({ actor: marketer, req: reqOf(marketer), id });
  assert.equal(executed.request.status, "EXECUTING");
  const settled = await f.actionRequests.get({ actor: marketer, req: reqOf(marketer), id });
  assert.equal(settled.status, "EXECUTED");
  assert.equal(f.submissions.length, 1);
  const sent = f.submissions.at(-1);
  assert.equal(sent.claims.approval.approver, "mkt-lead");
  assert.equal(sent.claims.approval.section, "referral");
  assert.equal(sent.claims.approval.command_digest, digestOf(sent.cmd));
  // An Executive-tier staff member may approve too.
  const exec = staff("exec-1", { tier: "EXECUTIVE", department: "EXECUTIVE" });
  const budget = await f.service.push(as(marketer, { id: campaign.id, body: { action: "INCREASE_CAMPAIGN_BUDGET", expected_version: 5, amount_kobo: 250000, reason: "Top up budget" } }));
  assert.equal(budget.action_request.command.params.body.params.amount_kobo, "250000");
  assert.equal((await f.actionRequests.decide({ actor: exec, req: reqOf(exec), id: budget.action_request.id, decision: "APPROVE" })).status, "APPROVED");
  await assert.rejects(() => f.service.push(as(marketer, { id: campaign.id, body: { action: "INCREASE_CAMPAIGN_BUDGET", expected_version: 5, amount_kobo: 0, reason: "Top up budget" } })), (e) => e.code === "VALIDATION_FAILED");
});

test("live reads: scoped PIC reads, joined by digest, leaderboard with HQ prizes text, audited", async () => {
  const content = Content.normalizeContent(FULL);
  const f = fixture({
    read: (collection, id) => {
      if (collection === L.COLLECTIONS.campaigns.list) return { status: 200, json: envelope([liveCampaignItem("DEC_DOUBLE", content), liveCampaignItem("OTHER", Content.normalizeContent(MINIMAL))]) };
      if (collection === L.COLLECTIONS.campaigns.detail && id === "DEC_DOUBLE") return { status: 200, json: envelope([liveCampaignItem("DEC_DOUBLE", content)]) };
      if (collection === L.COLLECTIONS.leaderboards.detail) return { status: 200, json: envelope([{ reference: id, status: "ACTIVE", source_version: 7, dimensions: [{ name: "metric", value: "REWARD_KOBO", flag: null }, { name: "rank_01", value: "p1:5000", flag: null }], counters: [{ name: "entries", value: 1 }] }]) };
      if (collection === L.COLLECTIONS.programmes.detail) return { status: 200, json: envelope([{ reference: "karryam", status: "ACTIVE", source_version: 3, dimensions: [], counters: [{ name: "campaigns_active", value: 1 }] }]) };
      if (id === "BROKEN") return { status: 502, json: { success: false, error: { code: "UNAVAILABLE", reason: "BRIDGE_UNAVAILABLE" } } };
      return { status: 404, json: { success: false, error: { code: "NOT_FOUND", reason: "NOT_FOUND" } } };
    },
  });
  const marketer = staff("mkt-1");
  const { campaign } = await f.service.create(as(marketer, { body: { code: "DEC_DOUBLE", content: FULL } }));
  const list = await f.service.liveList(as(marketer));
  assert.deepEqual(list.map((c) => [c.code, c.hq_campaign_id]), [["DEC_DOUBLE", campaign.id], ["OTHER", null]]);
  assert.deepEqual(f.reads[0].query, { market: "NG", organization: "karryam", zone: "lagos", tenant: "karryam", purpose: "marketing_referral", limit: "100" });
  assert.equal(f.reads[0].capabilityId, "karryam.referral.read");
  const detail = await f.service.liveDetail(as(marketer, { id: campaign.id }));
  assert.equal(detail.verification.live_revision, 1);
  assert.equal(detail.live_content.name, FULL.name);
  assert.equal(detail.live.version, 7);
  const perf = await f.service.performance(as(marketer, { id: campaign.id }));
  assert.equal(perf.performance.spent_minor, 1200);
  const board = await f.service.leaderboard(as(marketer, { id: campaign.id }));
  assert.deepEqual(board.entries.map((e) => [e.rank, e.person_id, e.value]), [[1, "p1", 5000]]);
  assert.equal(board.prizes, FULL.prizes);
  assert.equal(board.prizes_from_revision, 1);
  assert.equal((await f.service.programme(as(marketer))).counters.campaigns_active, 1);
  assert.ok(f.audits.filter((a) => a.action === "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ").length >= 5);
  // Karryam refusals pass through with their reason.
  const { campaign: c2 } = await f.service.create(as(marketer, { body: { code: "MISSING", content: MINIMAL } }));
  assert.deepEqual(await f.service.liveDetail(as(marketer, { id: c2.id })), { campaign: (await f.service.get({ id: c2.id })).campaign, live: null, verification: null, live_content: null, live_terms: null });
  const { campaign: c3 } = await f.service.create(as(marketer, { body: { code: "BROKEN", content: MINIMAL } }));
  await assert.rejects(() => f.service.liveDetail(as(marketer, { id: c3.id })), (e) => e.code === "BRIDGE_UNAVAILABLE" && e.statusCode === 502);
});

test("config: all four scope values or none", () => {
  assert.equal(loadReferralCampaignConfig({}).scope, null);
  assert.equal(loadReferralCampaignConfig({ KARRYAM_REFERRAL_SCOPE_MARKET: "NG" }).scope, null);
  const cfg = loadReferralCampaignConfig({ KARRYAM_REFERRAL_SCOPE_MARKET: "NG", KARRYAM_REFERRAL_SCOPE_ORGANIZATION: "karryam", KARRYAM_REFERRAL_SCOPE_ZONE: "lagos", KARRYAM_REFERRAL_SCOPE_TENANT: "t1" });
  assert.deepEqual(cfg.scope, { market: "NG", organization: "karryam", zone: "lagos", tenant: "t1" });
  assert.equal(cfg.programmeId, "karryam");
  assert.equal(cfg.purpose, "marketing_referral");
});

test("sections: Marketing staff and leaders EDIT referral; other departments nothing; SUPER/EXECUTIVE EDIT", async () => {
  const mode = async (user) => (await sectionsFor(fakePrisma, user, "karryam")).find((s) => s.s === "referral")?.m || null;
  assert.equal(await mode(staff("m1")), "EDIT");
  assert.equal(await mode(staff("m2", { isTeamLead: true })), "EDIT");
  assert.equal(await mode(staff("f1", { department: "FINANCE" })), null);
  assert.equal(await mode(staff("s1", { tier: "SUPER", department: null })), "EDIT");
  assert.equal(await mode(staff("e1", { tier: "EXECUTIVE", department: null })), "EDIT");
});

// -- routes --------------------------------------------------------------

test("routes: section gate per mode, recent MFA on push, readiness, session", async (t) => {
  const calls = [];
  const service = new Proxy({}, { get: (_, name) => async (args) => { calls.push(name); return { ok: name }; } });
  let ready = true;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.headers["x-test-user"]; if (u) { req.adminUser = JSON.parse(u); req.authSession = { id: "s1", mfaRecent: req.headers["x-mfa"] === "1" }; } next(); });
  const router = createReferralCampaignRouter({
    service, readiness: { isReady: async () => ready },
    authenticate: (req, _res, next) => (req.adminUser ? next() : next(new ApiError(401, "Unauthorized"))),
    requireAuthSchema: (_req, _res, next) => next(),
    requireRecentMfa: () => (req, _res, next) => (req.authSession.mfaRecent ? next() : next(new ApiError(403, "MFA", [{ code: "MFA_STEP_UP_REQUIRED" }]))),
    requireSection: (module, section, m) => (req, _res, next) => {
      const allowed = (req.adminUser.modes || {})[`${module}/${section}`];
      return allowed === "EDIT" || (allowed === "VIEW" && m === "VIEW") ? next() : next(new ApiError(403, "no access"));
    },
  });
  app.use("/api/marketing/karryam/referral-campaigns", router);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}/api/marketing/karryam/referral-campaigns`;
  const go = (method, path, user, headers = {}) => fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": JSON.stringify(user) } : {}), ...headers }, body: method === "POST" ? "{}" : undefined }).then((r) => r.status);
  const viewer = { id: "v", modes: { "karryam/referral": "VIEW" } };
  const editor = { id: "e", modes: { "karryam/referral": "EDIT" } };
  const outsider = { id: "o", modes: {} };
  const id = randomUUID();
  assert.equal(await go("GET", "/", null), 401);
  assert.equal(await go("GET", "/", outsider), 403);
  assert.equal(await go("GET", "/", viewer), 200);
  assert.equal(await go("GET", "/live", viewer), 200);
  assert.equal(await go("GET", `/${id}/leaderboard`, viewer), 200);
  assert.equal(await go("POST", "/", viewer), 403);
  assert.equal(await go("POST", "/", editor), 201);
  assert.equal(await go("POST", `/${id}/revisions`, editor), 201);
  assert.equal(await go("POST", `/${id}/terms`, editor), 201);
  assert.equal(await go("POST", `/${id}/push`, editor), 403, "push needs a recent MFA");
  assert.equal(await go("POST", `/${id}/push`, editor, { "x-mfa": "1" }), 200);
  assert.equal(await go("POST", `/${id}/push`, viewer, { "x-mfa": "1" }), 403);
  assert.deepEqual(calls, ["list", "liveList", "leaderboard", "create", "revise", "draftTerms", "push"]);
  ready = false;
  assert.equal(await go("GET", "/", viewer), 503);
});

test("gateway picClient.readResource: allowlisted query, opaque ids, sections claim", async () => {
  const seen = [];
  const gateway = createProductGateway({
    env: { PRODUCT_INTEGRATION_ENABLED: "true", PRODUCT_INTEGRATION_CORE_URL: "http://127.0.0.1:9", PRODUCT_INTEGRATION_HQ_DELEGATION_KEY_FILE: require("node:path").resolve("/k"), PRODUCT_INTEGRATION_HQ_DELEGATION_KID: "kid-1" },
    authenticate: (_q, _s, n) => n(), requireAuthSchema: (_q, _s, n) => n(), requireRecentMfa: () => (_q, _s, n) => n(),
    readKey: async () => Buffer.alloc(32, 1), sectionsFor: async () => [{ s: "referral", m: "VIEW" }],
    call: async (_t, { method, path, headers }) => { seen.push({ method, path, headers }); return { status: 200, json: { success: true } }; },
  });
  const req = { adminUser: { id: "u1", tier: "EMPLOYEE" }, authSession: { id: "s1", tokenIssuedAt: Math.floor(Date.now() / 1000) } };
  await assert.rejects(() => gateway.picClient.readResource(req, "karryam", "karryam.referral.read", "bad/collection", {}), (e) => e.code === "INVALID_QUERY");
  await assert.rejects(() => gateway.picClient.readResource(req, "karryam", "karryam.referral.read", "referral.resources.campaigns.list", { secret: "x" }), (e) => e.code === "INVALID_QUERY");
  assert.equal(gateway.config.configured, true);
  await gateway.picClient.readResource(req, "karryam", "karryam.referral.read", "referral.resources.campaigns.detail", { market: "NG", purpose: "marketing_referral" }, "DEC_DOUBLE");
  assert.equal(seen.at(-1).method, "GET");
  assert.equal(seen.at(-1).path, "/internal/pic/v1/products/karryam/resources/karryam.referral.read/referral.resources.campaigns.detail/DEC_DOUBLE?market=NG&purpose=marketing_referral");
  assert.ok(seen.at(-1).headers["X-CF-HQ-Delegation"], "signed as the staff member");
  await gateway.picClient.readResource(req, "karryam", "karryam.referral.read", "referral.resources.campaigns.list", { limit: 100 });
  assert.equal(seen.at(-1).path, "/internal/pic/v1/products/karryam/resources/karryam.referral.read/referral.resources.campaigns.list?limit=100");
});
