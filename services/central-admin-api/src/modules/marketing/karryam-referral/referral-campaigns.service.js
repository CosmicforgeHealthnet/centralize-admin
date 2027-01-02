"use strict";

// HQ Marketing: Karryam referral campaigns (build plan C7, Wave 2 HQ4).
//
//   draft     staff with EDIT on karryam/referral author a campaign; every
//             save is an immutable revision with the full text.
//   terms     terms and conditions drafts; the SHA-256 is computed here and
//             is exactly what Karryam stores and verifies.
//   push      HQ builds the operation-command.v1 itself from its records.
//             Actions that need an HQ approval (schedule, activate, end,
//             budget increase) become a product action request: a different
//             Marketing Team Lead/Manager or SUPER/EXECUTIVE approves with a
//             recent MFA, then the requester executes it through
//             /api/product-action-requests. Every other action is submitted
//             at once through Product Integration Core with the staff
//             member's sections claim.
//   live      campaign list/detail/leaderboard/performance are read live
//             from Karryam and joined with HQ's text by content digest.
//
// Karryam Admin, the Bridge and referral-service re-check everything; the
// owning service runs its own state machine, versioning and budget rules.

const ApiError = require("../../../shared/utils/ApiError");
const { digestOf } = require("../../product-gateway/command-digest");
const C = require("./campaign-content");
const { buildCommand, ACTIONS } = require("./command-builder");
const L = require("./live-reads");

const PRODUCT_ID = "karryam";
const SECTION = "referral";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fail = (status, code, message, extra = {}) => new ApiError(status, message, [{ code, retryable: status === 503, ...extra }]);

function contentError(err) {
  if (err instanceof C.ContentError) return fail(400, "VALIDATION_FAILED", err.message, { field: err.field });
  return err;
}

function cleanReason(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < 3 || text.length > 1000) throw fail(400, "VALIDATION_FAILED", "reason must be 3-1000 characters");
  return text;
}

function cleanNote(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 500) throw fail(400, "VALIDATION_FAILED", "note must be at most 500 characters");
  return value.trim() || null;
}

const iso = (d) => (d ? d.toISOString() : null);
const revisionView = (row, { withContent = true } = {}) => ({
  revision: row.revision, content_sha256: row.contentSha256, note: row.note ?? null, created_by: row.createdBy, created_at: iso(row.createdAt),
  ...(withContent ? { content: row.content } : {}),
});
const termsView = (row, { withBody = true } = {}) => ({
  revision: row.revision, title: row.title, content_sha256: row.contentSha256, requires_acceptance: row.requiresAcceptance,
  created_by: row.createdBy, created_at: iso(row.createdAt), ...(withBody ? { body: row.body } : {}),
});
const pushView = (row) => ({
  id: row.id, action: row.action, revision: row.revision ?? null, terms_revision: row.termsRevision ?? null, command_id: row.commandId,
  command_digest: row.commandDigest, expected_version: row.expectedVersion, mode: row.mode, action_request_id: row.actionRequestId ?? null,
  outcome: row.outcome, http_status: row.httpStatus ?? null, reason: row.reason ?? null, operation_id: row.operationId ?? null,
  created_by: row.createdBy, created_at: iso(row.createdAt),
});
const campaignView = (row) => ({
  id: row.id, code: row.code, current_revision: row.currentRevision, current_terms_revision: row.currentTermsRevision ?? null,
  created_by: row.createdBy, updated_by: row.updatedBy, created_at: iso(row.createdAt), updated_at: iso(row.updatedAt),
});

/**
 * deps:
 *   store           referral-campaigns.store
 *   pic             product gateway picClient { governanceFor, submitOperation, readResource(req, product, capability, collection, query, resourceId) }
 *   actionRequests  product-action-requests service { create }
 *   config          { scope: {market, organization, zone, tenant} | null, programmeId, purpose }
 *   audit           createAuditLog-compatible function
 *   now             () => ms
 */
function createReferralCampaignService({ store, pic, actionRequests, config, audit, now = Date.now }) {
  const record = (req, actor, action, campaign, metadata = {}) => audit({
    adminUserId: actor.id, action, targetId: campaign ? campaign.id : null, targetType: "karryam_referral_campaign", req,
    metadata: { product_id: PRODUCT_ID, section: SECTION, code: campaign ? campaign.code : null, ...metadata },
  });

  async function load(id) {
    if (!UUID.test(String(id))) throw fail(404, "NOT_FOUND", "Referral campaign not found");
    const row = await store.findById(id);
    if (!row) throw fail(404, "NOT_FOUND", "Referral campaign not found");
    return row;
  }

  function requireScope() {
    if (!config.scope) throw fail(503, "KARRYAM_REFERRAL_SCOPE_NOT_CONFIGURED", "The Karryam referral scope is not configured");
    return config.scope;
  }

  function readQuery({ list }) {
    const scope = requireScope();
    return { market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant, purpose: config.purpose, ...(list ? { limit: "100" } : {}) };
  }

  // One live owner-resource read; throws the product's refusal as-is.
  async function live(req, collection, id) {
    const result = await pic.readResource(req, PRODUCT_ID, L.READ_CAPABILITY, collection, readQuery({ list: !id }), id || null);
    if (result.status === 404 && id) return null;
    if (result.status < 200 || result.status >= 300 || (result.json && result.json.error)) {
      const reason = result.json && result.json.error ? String(result.json.error.reason || result.json.error.code || "REFUSED") : "REFUSED";
      throw fail(result.status >= 400 && result.status < 600 ? result.status : 502, reason.slice(0, 64), "Karryam did not return the referral data");
    }
    return result.json;
  }

  async function lastPushedContent(campaign) {
    const pushed = (await store.pushes(campaign.id, { limit: 200 })).find((p) => ["CREATE_CAMPAIGN_DRAFT", "UPDATE_CAMPAIGN_DRAFT"].includes(p.action) && p.outcome === "SUBMITTED");
    if (!pushed) return null;
    const rev = await store.revision(campaign.id, pushed.revision);
    return rev ? rev.content : null;
  }

  // Builds the command parameters and the push record source for an action.
  async function prepare(campaign, action, body) {
    const spec = ACTIONS[action];
    if (spec.source === "revision") {
      const number = body.revision === undefined ? campaign.currentRevision : body.revision;
      if (!Number.isInteger(number) || number < 1) throw fail(400, "VALIDATION_FAILED", "revision must be a revision number");
      const rev = await store.revision(campaign.id, number);
      if (!rev) throw fail(404, "REVISION_NOT_FOUND", "Revision not found");
      // Re-validate the stored content: it is exactly what goes out.
      let content;
      try { content = C.normalizeContent(rev.content); } catch (err) { throw contentError(err); }
      if (C.contentFingerprint(content) !== rev.contentSha256) throw fail(409, "REVISION_DIGEST_MISMATCH", "The stored revision no longer matches its digest");
      const create = action === "CREATE_CAMPAIGN_DRAFT";
      if (!create) {
        const cleared = C.clearedFields(await lastPushedContent(campaign), content);
        if (cleared.length) throw fail(409, "CANNOT_CLEAR_FIELD", `Karryam cannot clear ${cleared.join(", ")} once set; give a value`, { fields: cleared });
      }
      return { params: C.configParams(content, { create }), revision: rev.revision, metadata: { content_sha256: rev.contentSha256 } };
    }
    if (spec.source === "terms") {
      const number = body.terms_revision === undefined ? campaign.currentTermsRevision : body.terms_revision;
      if (!Number.isInteger(number) || number < 1) throw fail(400, "TERMS_REQUIRED", "Draft terms and conditions first");
      const terms = await store.terms(campaign.id, number);
      if (!terms) throw fail(404, "TERMS_NOT_FOUND", "Terms not found");
      // Verify content_sha256 locally before sending: Karryam refuses a mismatch.
      if (C.termsDigest(terms.body) !== terms.contentSha256) throw fail(409, "TERMS_DIGEST_MISMATCH", "The stored terms no longer match their SHA-256");
      return {
        params: { title: terms.title, body: terms.body, content_sha256: terms.contentSha256, requires_acceptance: terms.requiresAcceptance ? "true" : "false" },
        termsRevision: terms.revision, metadata: { terms_sha256: terms.contentSha256 },
      };
    }
    if (spec.source === "amount") {
      if (!Number.isSafeInteger(body.amount_kobo) || body.amount_kobo < 1 || body.amount_kobo > C.MAX_BUDGET_KOBO) {
        throw fail(400, "VALIDATION_FAILED", `amount_kobo must be a whole number from 1 to ${C.MAX_BUDGET_KOBO}`);
      }
      return { params: { amount_kobo: String(body.amount_kobo) }, metadata: { amount_kobo: body.amount_kobo } };
    }
    return { params: {}, metadata: {} };
  }

  return {
    async create({ actor, req, body = {} }) {
      let code;
      let content;
      try { code = C.normalizeCode(body.code); content = C.normalizeContent(body.content); } catch (err) { throw contentError(err); }
      const created = await store.createCampaign({ code, content, contentSha256: C.contentFingerprint(content), note: cleanNote(body.note), actorId: String(actor.id) });
      if (!created) throw fail(409, "CAMPAIGN_CODE_TAKEN", "A campaign with this code already exists");
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_CREATED", created.campaign, { revision: 1, content_sha256: created.revision.contentSha256 });
      return { campaign: campaignView(created.campaign), revision: revisionView(created.revision) };
    },

    async revise({ actor, req, id, body = {} }) {
      const campaign = await load(id);
      if (!Number.isInteger(body.base_revision)) throw fail(400, "VALIDATION_FAILED", "base_revision is required");
      let content;
      try { content = C.normalizeContent(body.content); } catch (err) { throw contentError(err); }
      const revision = await store.appendRevision({ campaignId: campaign.id, baseRevision: body.base_revision, content, contentSha256: C.contentFingerprint(content), note: cleanNote(body.note), actorId: String(actor.id) });
      if (!revision) throw fail(409, "REVISION_CONFLICT", "The draft changed; reload it before saving");
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_REVISED", campaign, { revision: revision.revision, content_sha256: revision.contentSha256 });
      return revisionView(revision);
    },

    async draftTerms({ actor, req, id, body = {} }) {
      const campaign = await load(id);
      let terms;
      try { terms = C.normalizeTerms(body); } catch (err) { throw contentError(err); }
      const base = body.base_terms_revision === undefined ? null : body.base_terms_revision;
      if (base !== null && !Number.isInteger(base)) throw fail(400, "VALIDATION_FAILED", "base_terms_revision must be a revision number");
      const row = await store.appendTerms({ campaignId: campaign.id, baseTermsRevision: base, title: terms.title, body: terms.body, contentSha256: terms.content_sha256, requiresAcceptance: terms.requires_acceptance, actorId: String(actor.id) });
      if (!row) throw fail(409, "TERMS_CONFLICT", "The terms changed; reload them before saving");
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_TERMS_DRAFTED", campaign, { terms_revision: row.revision, terms_sha256: row.contentSha256 });
      return termsView(row);
    },

    async list() {
      const rows = await store.list();
      return rows.map(campaignView);
    },

    async get({ id }) {
      const campaign = await load(id);
      const [current, revisions, terms, pushes] = await Promise.all([
        store.revision(campaign.id, campaign.currentRevision), store.revisions(campaign.id), store.termsList(campaign.id), store.pushes(campaign.id),
      ]);
      return {
        campaign: campaignView(campaign),
        current_revision: current ? revisionView(current) : null,
        revisions: revisions.map((r) => revisionView(r, { withContent: false })),
        terms: terms.map((t, i) => termsView(t, { withBody: i === 0 })),
        pushes: pushes.map(pushView),
      };
    },

    async getRevision({ id, revision }) {
      const campaign = await load(id);
      const row = Number.isInteger(revision) ? await store.revision(campaign.id, revision) : null;
      if (!row) throw fail(404, "REVISION_NOT_FOUND", "Revision not found");
      return revisionView(row);
    },

    async getTerms({ id, revision }) {
      const campaign = await load(id);
      const row = Number.isInteger(revision) ? await store.terms(campaign.id, revision) : null;
      if (!row) throw fail(404, "TERMS_NOT_FOUND", "Terms not found");
      return termsView(row);
    },

    async push({ actor, req, id, body = {} }) {
      const campaign = await load(id);
      const action = String(body.action || "");
      const spec = ACTIONS[action];
      if (!spec) throw fail(400, "VALIDATION_FAILED", "Unknown campaign action");
      const reason = cleanReason(body.reason);
      const expectedVersion = action === "CREATE_CAMPAIGN_DRAFT" ? (body.expected_version === undefined ? 0 : body.expected_version) : body.expected_version;
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw fail(400, "VALIDATION_FAILED", "expected_version (the campaign version you read) is required");
      if (action === "CREATE_CAMPAIGN_DRAFT" && expectedVersion !== 0) throw fail(400, "VALIDATION_FAILED", "A campaign is created at expected_version 0");
      const scope = requireScope();
      const claims = await pic.governanceFor(req, PRODUCT_ID);
      if (!Array.isArray(claims.sections) || !claims.sections.some((s) => s.s === SECTION && s.m === "EDIT")) throw fail(403, "SECTION_EDIT_REQUIRED", "You need EDIT on the Karryam referral section");
      const prepared = await prepare(campaign, action, body);
      const command = buildCommand({ action, code: campaign.code, expectedVersion, params: prepared.params, scope, programmeId: config.programmeId, now: now() });
      const commandDigest = digestOf(command);
      const base = {
        campaignId: campaign.id, action, revision: prepared.revision ?? null, termsRevision: prepared.termsRevision ?? null,
        commandId: command.command_id, commandDigest, expectedVersion, createdBy: String(actor.id),
      };
      const meta = { action, expected_version: expectedVersion, command_id: command.command_id, command_digest: commandDigest, revision: base.revision, terms_revision: base.termsRevision, ...prepared.metadata };

      if (spec.approval) {
        // Requester -> different approver (recent MFA) -> requester executes.
        const request = await actionRequests.create({ actor, req, body: { product_id: PRODUCT_ID, section: SECTION, capability_id: command.capability_id, command, reason: `[${campaign.code}] ${action}: ${reason}` } });
        const row = await store.recordPush({ ...base, mode: "APPROVAL", actionRequestId: request.id, outcome: "AWAITING_APPROVAL" });
        await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_APPROVAL_REQUESTED", campaign, { ...meta, action_request_id: request.id });
        return { push: pushView(row), action_request: request };
      }

      let result = null;
      let failure = null;
      try {
        result = await pic.submitOperation(req, PRODUCT_ID, command, claims);
      } catch (err) {
        failure = { status: err.statusCode || 503, reason: (err.errors && err.errors[0] && err.errors[0].code) || err.code || "PRODUCT_INTEGRATION_UNAVAILABLE" };
      }
      const ok = result && result.status >= 200 && result.status < 300 && !(result.json && result.json.error);
      const status = failure ? failure.status : result.status;
      const reasonCode = failure ? failure.reason : (!ok && result.json && result.json.error ? String(result.json.error.reason || result.json.error.code || "REFUSED") : null);
      const operation = result && result.json && result.json.result ? result.json.result.operation_id || null : null;
      const outcome = ok ? "SUBMITTED" : status >= 400 && status < 500 ? "REFUSED" : "FAILED";
      const row = await store.recordPush({
        ...base, mode: "DIRECT", outcome, httpStatus: status, reason: reasonCode ? String(reasonCode).slice(0, 128) : null,
        operationId: operation ? String(operation).slice(0, 128) : null,
      });
      await record(req, actor, ok ? "KARRYAM_REFERRAL_CAMPAIGN_PUSHED" : "KARRYAM_REFERRAL_CAMPAIGN_PUSH_FAILED", campaign, { ...meta, outcome, http_status: status, reason: row.reason });
      return { push: pushView(row), product_status: status, product_response: result ? result.json : null };
    },

    async programme({ actor, req }) {
      const json = await live(req, L.COLLECTIONS.programmes.detail, config.programmeId);
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ", null, { read: "programme" });
      const item = json ? L.snapshotItems(json)[0] : null;
      return item ? { id: item.reference, status: item.status ?? null, version: item.source_version ?? null, counters: L.counters(item) } : null;
    },

    async liveList({ actor, req }) {
      const json = await live(req, L.COLLECTIONS.campaigns.list, null);
      const items = L.snapshotItems(json).map(L.campaignView);
      const local = items.length ? await store.listByCodes(items.map((i) => i.code)) : [];
      const byCode = new Map(local.map((c) => [c.code, c]));
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ", null, { read: "campaigns", items: items.length });
      return items.map((item) => ({ ...item, hq_campaign_id: byCode.has(item.code) ? byCode.get(item.code).id : null }));
    },

    async liveDetail({ actor, req, id }) {
      const campaign = await load(id);
      const json = await live(req, L.COLLECTIONS.campaigns.detail, campaign.code);
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ", campaign, { read: "campaign" });
      const item = json ? L.snapshotItems(json)[0] : null;
      if (!item) return { campaign: campaignView(campaign), live: null, verification: null, live_content: null, live_terms: null };
      const liveView = L.campaignView(item);
      const [revisions, terms] = await Promise.all([store.revisions(campaign.id), store.termsList(campaign.id)]);
      const verification = L.joinCampaign(liveView, { revisions, terms });
      const liveRev = revisions.find((r) => r.revision === verification.live_revision);
      const liveTerms = terms.find((t) => t.revision === verification.terms_revision);
      return {
        campaign: campaignView(campaign), live: liveView, verification,
        live_content: liveRev ? liveRev.content : null,
        live_terms: liveTerms ? termsView(liveTerms) : null,
      };
    },

    async performance({ actor, req, id }) {
      const campaign = await load(id);
      const json = await live(req, L.COLLECTIONS.campaigns.detail, campaign.code);
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ", campaign, { read: "performance" });
      const item = json ? L.snapshotItems(json)[0] : null;
      if (!item) return null;
      const v = L.campaignView(item);
      return { code: v.code, status: v.status, version: v.version, performance: v.performance, rules: v.rules, budget_exhausted_at: v.budget_exhausted_at };
    },

    async leaderboard({ actor, req, id }) {
      const campaign = await load(id);
      const json = await live(req, L.COLLECTIONS.leaderboards.detail, campaign.code);
      await record(req, actor, "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ", campaign, { read: "leaderboard" });
      const item = json ? L.snapshotItems(json)[0] : null;
      if (!item) return null;
      const board = L.leaderboardView(item);
      // Prizes text is HQ's: taken from the HQ revision that is live, found by
      // the live content digest. Without a verified match no text is shown.
      const detail = await live(req, L.COLLECTIONS.campaigns.detail, campaign.code);
      const detailItem = detail ? L.snapshotItems(detail)[0] : null;
      let prizes = null;
      let prizesRevision = null;
      if (detailItem) {
        const revisions = await store.revisions(campaign.id);
        const match = L.joinCampaign(L.campaignView(detailItem), { revisions, terms: [] });
        const rev = revisions.find((r) => r.revision === match.live_revision);
        if (rev) { prizes = rev.content.prizes || null; prizesRevision = rev.revision; }
      }
      return { ...board, prizes, prizes_from_revision: prizesRevision };
    },
  };
}

module.exports = { createReferralCampaignService, PRODUCT_ID, SECTION };
