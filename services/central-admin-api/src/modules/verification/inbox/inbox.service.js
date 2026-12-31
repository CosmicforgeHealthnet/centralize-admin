"use strict";

// HQ verification inbox (Karryam admin-bridge build plan C6, Wave 2 HQ3).
//
//   sync     a Verification staff member mirrors one product's cases into
//            HQ: Product Integration Core resource reads (unified case
//            collection, else each case family), as that staff member, in
//            an exact scope. Observed facts only; never moves a case back to
//            an older version.
//   list/get one queue across products, filtered by product, source service,
//            subject type, family and status; visible per product section.
//   decide   submit a validated case decision directly through PIC.
//   readback the product's record of the submitted operation, plus a fresh
//            observation of the case.
//
// A decision never writes a case. Confirmation needs the receipt for the
// exact command and an observation of the case at that receipt's version.

const ApiError = require("../../../shared/utils/ApiError");
const { digestOf } = require("../../product-gateway/command-digest");
const { approvalRequiredFor } = require("../../product-action-requests/action-requests.service");
const S = require("./sources");
const logger = require("../../../shared/utils/logger");

// The line of a Prisma error that says what was refused (it is the last
// non-empty line), without the values around it.
function prismaReason(err) {
  const lines = String((err && err.message) || "").split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean);
  return (lines[lines.length - 1] || (err && err.code) || "UNKNOWN").slice(0, 300);
}
const { buildDecisionCommand, CommandError } = require("./command");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCOPE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const FILTER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DAY_MS = 24 * 3600 * 1000;
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const PURPOSE = "verification_inbox";
// A product serves at most 31 days per windowed read (Karryam's Admin
// refuses longer windows as TIME_WINDOW_INVALID), so longer spans are read
// as consecutive windows of this size.
const WINDOW_DAYS = 30;
// A unified-collection refusal that means "not served here": fall back to
// the case family collections. Anything else (scope, grant, outage) stops.
const FALLBACK_REASON = /^(?:UNKNOWN_COLLECTION|UNKNOWN_CAPABILITY|COLLECTION_NOT_FOUND|NOT_FOUND|SOURCE_[A-Z_]+|CAPABILITY_[A-Z_]+|NO_READABLE_SOURCE_CAPABILITY)$/;
const FAILED_PRODUCT_STATUSES = new Set(["FAILED", "REJECTED"]);
// Case statuses that still wait for a reviewer ("Needs review").
const OPEN_CASE_STATUSES = Object.freeze(["SUBMITTED", "PENDING", "PENDING_REVIEW", "IN_PROGRESS", "IN_REVIEW", "UNDER_REVIEW", "OPEN", "MORE_INFO_REQUIRED", "MORE_INFO_REQUESTED", "REOPENED", "RESUBMITTED"]);
const SEARCH = /^[A-Za-z0-9._:@-]{2,64}$/;
// Profile list status filters, in reviewer words.
const PROFILE_STATUSES = Object.freeze({
  open: OPEN_CASE_STATUSES.filter((s) => !s.startsWith("MORE_INFO")),
  reply: ["MORE_INFO_REQUIRED", "MORE_INFO_REQUESTED"],
  verified: ["APPROVED", "VERIFIED", "ELIGIBLE", "ACTIVE"],
  rejected: ["REJECTED"],
  suspended: ["SUSPENDED", "REVOKED", "EXPIRED"],
  all: null,
});
const MAX_PROFILE_PAGE = 50;

const fail = (status, code, message, extra = {}) => new ApiError(status, message, [{ code, retryable: status === 503, ...extra }]);

function cleanText(value, { min = 3, max = 1000, field }) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < min || text.length > max) throw fail(400, "VALIDATION_FAILED", `${field} must be ${min}-${max} characters`);
  return text;
}

function filterValue(value, field) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !FILTER.test(value)) throw fail(400, "VALIDATION_FAILED", `Invalid ${field}`);
  return value;
}

const iso = (d) => (d ? new Date(d).toISOString() : null);

function caseView(row) {
  const source = S.sourceFor(row.productId);
  return {
    id: row.id, product_id: row.productId, source_service: row.sourceService, subject_type: row.subjectType, check_type: row.checkType ?? null, subject_id: row.subjectId,
    organization_id: row.organizationId, case_kind: row.caseKind, case_reference: row.caseReference, status: row.status,
    source_version: row.sourceVersion, reason_code: row.reasonCode, document_refs: row.documentRefs,
    scope: { market: row.scopeMarket, organization: row.scopeOrganization, zone: row.scopeZone, tenant: row.scopeTenant },
    decidable: Boolean(source && source.decidableKinds.includes(row.caseKind)),
    observed_via: row.observedVia, source_created_at: iso(row.sourceCreatedAt), source_updated_at: iso(row.sourceUpdatedAt),
    first_observed_at: iso(row.firstObservedAt), last_observed_at: iso(row.lastObservedAt), row_version: row.rowVersion,
  };
}

function decisionView(d) {
  return {
    id: d.id, case_id: d.caseId, product_id: d.productId, action: d.action, reason_code: d.reasonCode, note: d.note, mode: d.mode, status: d.status,
    expected_version: d.expectedVersion, capability_id: d.capabilityId, command_id: d.commandId, command_digest: d.commandDigest,
    action_request_id: d.actionRequestId, requester_id: d.requesterId, operation_id: d.operationId, product_http_status: d.productHttpStatus,
    product_status: d.productStatus, failure_reason: d.failureReason, submitted_at: iso(d.submittedAt),
    confirmed_status: d.confirmedStatus, confirmed_version: d.confirmedVersion, confirmed_at: iso(d.confirmedAt),
    outcome_known: d.status === "CONFIRMED" || d.status === "FAILED", created_at: iso(d.createdAt),
  };
}

function parseScopeText(text) {
  const out = {};
  for (const part of String(text || "").split(/[;,]/)) {
    const [k, v] = part.split("=").map((x) => (x || "").trim());
    if (k && v) out[k] = v;
  }
  return out;
}

// { status, json } from PIC -> { ok, status, reason, result }
function outcomeOf(res) {
  const json = res && res.json && typeof res.json === "object" ? res.json : {};
  const ok = res && res.status >= 200 && res.status < 300 && !json.error;
  const reason = ok ? null : String((json.error && (json.error.reason || json.error.code)) || "REFUSED").slice(0, 128);
  return { ok, status: res ? res.status : 0, reason, result: json.result && typeof json.result === "object" ? json.result : null };
}

/**
 * deps:
 *   store           inbox.store.js
 *   pic             { readResource, readOperation, submitOperation, commandRequirement, governanceFor }
 *   actionRequests  product action request service { create, get, execute, cancel }
 *   governance      (productId) -> { module, sections, owners } | null
 *   access          { effectiveGrants(user, module), grantsAllow }
 *   audit           createAuditLog-compatible
 *   env, now
 */
function createInboxService({ store, pic, actionRequests, governance, access, audit, env = process.env, now = Date.now }) {
  function ownAccount(actor, row, ...additional) {
    // Deny-only identifiers from the authenticated staff record. Never take
    // account links from command parameters, headers or client assertions.
    const ids = new Set([actor.id, actor.mainAppUserId].filter(Boolean).map(id => String(id).toLowerCase()));
    return [row.subjectId, row.organizationId, ...additional].some(id => id && ids.has(id.toLowerCase()));
  }

  async function vendorOwner(req, row, source) {
    // The unified index can identify a branch or representative instead
    // of the parent business. Resolve that binding at the reviewed version.
    const scope = caseView(row).scope;
    if (!req || !Object.values(scope).every(Boolean)) return null;
    const at = now();
    const query = { ...scope, purpose: PURPOSE, start: new Date(at - WINDOW_DAYS * DAY_MS).toISOString(), end: new Date(at).toISOString() };
    const res = outcomeOf(await pic.readResource(req, row.productId, source.readCapability,
      source.details[row.caseKind], query, row.caseReference).catch(() => null));
    if (!res.ok || !Object.entries(scope).every(([k, v]) => res.result?.scope?.[k] === v)) return null;
    const data = res.result.data;
    const item = Array.isArray(data?.items) ? (data.items.length === 1 && data.items[0]) : data;
    const fields = S.normalizeItem(row.productId, source, item, row.caseKind);
    if (!fields || fields.caseReference !== row.caseReference || fields.sourceVersion !== row.sourceVersion ||
        fields.status !== row.status || !Array.isArray(item.references) || item.references.filter(r => r?.kind === "business").length !== 1) return null;
    const business = S.reference(item, "business");
    return business ? { business, subject: fields.subjectId } : null;
  }

  function sourced(productId) {
    const source = typeof productId === "string" ? S.sourceFor(productId) : null;
    const g = source ? governance(productId) : null;
    if (!source || !g) throw fail(404, "PRODUCT_NOT_GOVERNED", "This product has no HQ verification source");
    return { source, g };
  }

  async function allows(user, productId, mode) {
    const { source, g } = sourced(productId);
    return access.grantsAllow(await access.effectiveGrants(user, g.module), g.module, source.section, mode);
  }

  async function requireMode(user, productId, mode) {
    if (!(await allows(user, productId, mode))) throw fail(403, mode === "EDIT" ? "SECTION_EDIT_REQUIRED" : "SECTION_VIEW_REQUIRED", `You need ${mode} on this product's verification section`);
  }

  async function visibleProducts(user, mode = "VIEW") {
    const out = [];
    for (const p of S.sourcedProducts()) {
      if (governance(p) && (await allows(user, p, mode))) out.push(p);
    }
    return out;
  }

  const record = (req, actor, action, targetType, targetId, metadata) => audit({ adminUserId: actor.id, action, targetType, targetId, req, metadata });

  function syncScope(productId, raw) {
    const fallback = parseScopeText(env["VERIFICATION_INBOX_SCOPE_" + productId.toUpperCase().replace(/-/g, "_")]);
    const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const scope = {};
    for (const dim of ["market", "organization", "zone", "tenant"]) {
      const value = given[dim] !== undefined ? given[dim] : fallback[dim];
      if (value === undefined || value === "") continue;
      if (typeof value !== "string" || !SCOPE_VALUE.test(value)) throw fail(400, "SCOPE_INVALID", `scope.${dim} is invalid`);
      scope[dim] = value;
    }
    return scope;
  }

  // Scope of one read result (the Product Admin echoes the exact scope it
  // served); the requested scope otherwise.
  function servedScope(result, requested) {
    const s = result && result.scope && typeof result.scope === "object" ? result.scope : {};
    const pick = (dim) => (typeof s[dim] === "string" && SCOPE_VALUE.test(s[dim]) ? s[dim] : requested[dim]);
    return { market: pick("market"), organization: pick("organization"), zone: pick("zone"), tenant: pick("tenant") };
  }

  // Reads `days` back from `at` as consecutive windows the product accepts,
  // newest first, merging the items. Stops at the first refused window.
  async function readWindows(req, productId, source, collection, base, at, days) {
    const items = [];
    let scope = null;
    let pages = 0;
    let truncated = false;
    const seen = new Set();
    for (let back = 0; back < days; back += WINDOW_DAYS) {
      const end = at - back * DAY_MS;
      const start = at - Math.min(back + WINDOW_DAYS, days) * DAY_MS;
      const res = await readAll(req, productId, source, collection,
        { ...base, start: new Date(start).toISOString(), end: new Date(end).toISOString() });
      if (!res.ok) return { ...res, items, pages: pages + res.pages };
      // A record on a window boundary can come back twice: keep one.
      for (const item of res.items) {
        const key = JSON.stringify(item);
        if (!seen.has(key)) {
          seen.add(key);
          items.push(item);
        }
      }
      pages += res.pages;
      scope = scope || res.scope;
      truncated = truncated || res.truncated;
    }
    return { ok: true, items, pages, scope, truncated };
  }

  async function readAll(req, productId, source, collection, query) {
    const items = [];
    let continuation;
    let scope = null;
    let pages = 0;
    do {
      const res = outcomeOf(await pic.readResource(req, productId, source.readCapability, collection, { ...query, ...(continuation ? { continuation } : {}) }));
      if (!res.ok) return { ok: false, status: res.status, reason: res.reason, items, pages };
      pages += 1;
      scope = scope || servedScope(res.result, query);
      const data = res.result && res.result.data && typeof res.result.data === "object" ? res.result.data : {};
      if (Array.isArray(data.items)) items.push(...data.items);
      continuation = typeof res.result.continuation === "string" && res.result.continuation ? res.result.continuation : undefined;
    } while (continuation && pages < MAX_PAGES);
    return { ok: true, items, pages, scope, truncated: Boolean(continuation) };
  }

  // A fresh case version can invalidate an unexecuted approval. It cannot
  // establish which operation changed the case.
  async function supersedeStaleApprovals(row, sourceVersion = row.sourceVersion) {
    if (!Number.isInteger(sourceVersion)) return;
    for (const d of await store.openDecisions(row.id)) {
      if (sourceVersion > d.expectedVersion && d.status === "AWAITING_APPROVAL") {
        const fresh = await refreshFromRequest({ id: d.requesterId }, d);
        if (fresh.status !== "AWAITING_APPROVAL") continue;
        await store.transitionDecision(d.id, "AWAITING_APPROVAL", { status: "SUPERSEDED", failureReason: "CASE_VERSION_ADVANCED" });
        await actionRequests.cancel({ actor: { id: d.requesterId }, req: null, id: d.actionRequestId }).catch(() => {});
      }
    }
  }

  // Brings an approval-mode decision in line with its action request (the
  // requester may also have executed through /api/product-action-requests).
  async function refreshFromRequest(actor, d) {
    if (d.mode !== "APPROVAL" || d.status !== "AWAITING_APPROVAL") return d;
    let request;
    try { request = await actionRequests.get({ actor, id: d.actionRequestId }); } catch { return d; }
    let data = null;
    if (["PENDING", "APPROVED"].includes(request.status)) data = { status: "SUPERSEDED", failureReason: "FRESH_DECISION_REQUIRED" };
    else if (["REJECTED", "CANCELLED", "EXPIRED"].includes(request.status)) data = { status: "CANCELLED", failureReason: "APPROVAL_" + request.status };
    else if (["EXECUTING", "EXECUTED"].includes(request.status)) data = {
      status: "SUBMITTED", operationId: d.commandId, productHttpStatus: request.execution_http_status,
      submittedAt: request.executed_at ? new Date(request.executed_at) : new Date(now()),
    };
    else if (request.status === "EXECUTION_FAILED") data = { status: "FAILED", productHttpStatus: request.execution_http_status, failureReason: request.execution_reason || "EXECUTION_FAILED" };
    if (!data) return d;
    await store.transitionDecision(d.id, "AWAITING_APPROVAL", data);
    return { ...d, ...data };
  }

  async function loadCase(id) {
    if (!UUID.test(String(id))) throw fail(404, "NOT_FOUND", "Verification case not found");
    const row = await store.findCase(id);
    if (!row) throw fail(404, "NOT_FOUND", "Verification case not found");
    return row;
  }

  async function loadDecision(id) {
    if (!UUID.test(String(id))) throw fail(404, "NOT_FOUND", "Decision not found");
    const d = await store.findDecision(id);
    if (!d) throw fail(404, "NOT_FOUND", "Decision not found");
    return d;
  }

  // Records the product's answer to a submission; never touches the case.
  async function recordSubmission(req, actor, d, res, fromStatus) {
    const out = outcomeOf(res);
    const operation = out.ok && out.result?.operation_id === d.commandId && out.result.capability_id === d.capabilityId ? out.result : null;
    const productStatus = typeof operation?.status === "string" ? operation.status.slice(0, 64) : null;
    const failed = (operation?.outcome_known === true && FAILED_PRODUCT_STATUSES.has(productStatus)) ||
      (!out.ok && out.status >= 400 && out.status < 500 && ![408, 429].includes(out.status));
    const data = {
      status: failed ? "FAILED" : "SUBMITTED", productHttpStatus: out.status || null, productStatus,
      failureReason: failed ? (out.reason || (out.result && out.result.reason_code) || productStatus || "REFUSED").slice(0, 128) : null,
      operationId: d.commandId, submittedAt: new Date(now()),
    };
    await store.transitionDecision(d.id, fromStatus, data);
    const updated = { ...d, ...data };
    await record(req, actor, failed ? "VERIFICATION_CASE_DECISION_FAILED" : "VERIFICATION_CASE_DECISION_SUBMITTED", "hq_verification_decision", d.id,
      { case_id: d.caseId, product_id: d.productId, action: d.action, mode: d.mode, command_digest: d.commandDigest, http_status: data.productHttpStatus, product_status: productStatus, reason: data.failureReason });
    return updated;
  }

  return {
    async meta({ actor }) {
      const products = await visibleProducts(actor);
      return {
        products: products.map((p) => ({ product_id: p, case_families: Object.keys(S.sourceFor(p).families), decidable_families: S.sourceFor(p).decidableKinds })),
        subject_types: S.SUBJECT_TYPES, actions: S.ACTIONS, second_reviewer_actions: S.HQ_SECOND_REVIEWER_ACTIONS,
        counts: products.length ? (await store.countByStatus(products)).map((r) => ({ product_id: r.productId, status: r.status, count: r._count._all })) : [],
        open_counts: products.length && store.countOpenBySubject
          ? (await store.countOpenBySubject(products, OPEN_CASE_STATUSES)).map((r) => ({ product_id: r.productId, subject_type: r.subjectType, count: r._count._all }))
          : [],
      };
    },

    async list({ actor, query = {} }) {
      const visible = await visibleProducts(actor);
      const product = filterValue(query.product_id, "product_id");
      const products = product ? visible.filter((p) => p === product) : visible;
      if (product && !products.length) throw fail(403, "SECTION_VIEW_REQUIRED", "You need VIEW on this product's verification section");
      const limit = query.limit === undefined ? 50 : Number(query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw fail(400, "VALIDATION_FAILED", "limit must be 1-100");
      const cursor = query.cursor === undefined ? undefined : String(query.cursor);
      if (cursor !== undefined && !UUID.test(cursor)) throw fail(400, "VALIDATION_FAILED", "Invalid cursor");
      const subjectType = filterValue(query.subject_type, "subject_type");
      if (subjectType && !S.SUBJECT_TYPES.includes(subjectType)) throw fail(400, "VALIDATION_FAILED", "Unknown subject_type");
      const group = query.status_group === undefined ? undefined : String(query.status_group);
      if (group !== undefined && group !== "open" && group !== "done") throw fail(400, "VALIDATION_FAILED", "status_group must be open or done");
      const search = query.q === undefined || String(query.q).trim() === "" ? undefined : String(query.q).trim();
      if (search !== undefined && !SEARCH.test(search)) throw fail(400, "VALIDATION_FAILED", "Search with 2-64 letters, digits or . _ : @ -");
      const order = query.order === undefined ? undefined : String(query.order);
      if (order !== undefined && order !== "oldest" && order !== "recent") throw fail(400, "VALIDATION_FAILED", "order must be oldest or recent");
      if (!products.length) return { items: [], next_cursor: null };
      const rows = await store.listCases({
        products, sourceService: filterValue(query.source_service, "source_service"), subjectType,
        status: query.status ? filterValue(String(query.status).toUpperCase(), "status") : undefined,
        statusIn: group === "open" ? OPEN_CASE_STATUSES : undefined,
        statusNotIn: group === "done" ? OPEN_CASE_STATUSES : undefined,
        search, oldestFirst: order === "oldest",
        caseKind: filterValue(query.case_kind, "case_kind"), limit, cursor,
      });
      const page = rows.slice(0, limit);
      return { items: page.map(caseView), next_cursor: rows.length > limit ? page[page.length - 1].id : null };
    },

    // GET /profiles: one page of vendors, people and vehicles with every case.
    async profiles({ actor, query = {} }) {
      const visible = await visibleProducts(actor);
      const product = filterValue(query.product_id, "product_id");
      const products = product ? visible.filter((p) => p === product) : visible;
      if (product && !products.length) throw fail(403, "SECTION_VIEW_REQUIRED", "You need VIEW on this product's verification section");
      const subjectType = filterValue(query.subject_type, "subject_type");
      if (subjectType && !S.SUBJECT_TYPES.includes(subjectType)) throw fail(400, "VALIDATION_FAILED", "Unknown subject_type");
      const status = query.status === undefined ? "open" : String(query.status);
      if (!Object.prototype.hasOwnProperty.call(PROFILE_STATUSES, status)) throw fail(400, "VALIDATION_FAILED", "status must be open, reply, verified, rejected, suspended or all");
      const sort = query.sort === undefined ? "newest" : String(query.sort);
      if (sort !== "newest" && sort !== "oldest") throw fail(400, "VALIDATION_FAILED", "sort must be newest or oldest");
      let since;
      if (query.submitted_since !== undefined && query.submitted_since !== "") {
        since = new Date(String(query.submitted_since));
        if (!Number.isFinite(since.getTime()) || since.getTime() > now() + DAY_MS) throw fail(400, "VALIDATION_FAILED", "submitted_since must be a past date");
      }
      const search = query.q === undefined || String(query.q).trim() === "" ? undefined : String(query.q).trim();
      if (search !== undefined && !SEARCH.test(search)) throw fail(400, "VALIDATION_FAILED", "Search with 2-64 letters, digits or . _ : @ -");
      const page = query.page === undefined ? 1 : Number(query.page);
      const size = query.page_size === undefined ? 20 : Number(query.page_size);
      if (!Number.isInteger(page) || page < 1 || page > 10000) throw fail(400, "VALIDATION_FAILED", "page must be 1 or more");
      if (!Number.isInteger(size) || size < 1 || size > MAX_PROFILE_PAGE) throw fail(400, "VALIDATION_FAILED", `page_size must be 1-${MAX_PROFILE_PAGE}`);
      if (!products.length) return { items: [], total: 0, page, page_size: size };
      const result = await store.listProfiles({
        products, subjectType, caseKind: filterValue(query.case_kind, "case_kind"), statuses: PROFILE_STATUSES[status],
        since: since ? since.toISOString() : undefined, search, oldestFirst: sort === "oldest", offset: (page - 1) * size, limit: size,
      });
      const byKey = new Map(result.keys.map((k) => [k, []]));
      for (const row of result.cases) {
        const view = caseView(row);
        const key = row.caseKind === "vendor-cases"
          ? "vendor:" + (row.organizationId ?? row.subjectId ?? row.caseReference)
          : row.subjectType + ":" + (row.subjectId ?? row.organizationId ?? row.caseReference);
        if (byKey.has(key)) byKey.get(key).push(view);
      }
      return { items: result.keys.map((key) => ({ key, cases: byKey.get(key) })), total: result.total, page, page_size: size };
    },

    async get({ actor, req, id }) {
      const row = await loadCase(id);
      if (!(await allows(actor, row.productId, "VIEW"))) throw fail(404, "NOT_FOUND", "Verification case not found");
      const decisions = [];
      for (const d of await store.listDecisions(row.id)) decisions.push(await refreshFromRequest(actor, d));
      const item = caseView(row);
      // Document metadata is authorized live for this viewer, never cached
      // in the shared mirror. The owner exposes opaque references only.
      const source = S.sourceFor(row.productId);
      if (req && row.caseKind === "provider-cases" && source.providerDocuments && item.scope.zone && item.scope.tenant) {
        const at = now();
        const docs = await readWindows(req, row.productId, source, source.providerDocuments,
          { ...item.scope, purpose: PURPOSE, limit: PAGE_LIMIT }, at, 90).catch(() => null);
        const exact = docs?.ok && Object.entries(item.scope).every(([k, v]) => docs.scope[k] === v);
        item.documents_incomplete = !exact || docs.truncated;
        if (exact) {
          const matches = docs.items.filter((doc) => doc && S.reference(doc, "case") === row.caseReference);
          const expected = row.documentRefs?.find(d => d.kind === "count:document_count")?.count;
          item.document_refs = matches
            .map((doc) => ({ kind: S.dimension(doc, "document_kind") || "DOCUMENT", reference: S.reference(doc, "media_object") }))
            .filter((d) => typeof d.reference === "string" && S.PATH_PARAM.test(d.reference));
          if (matches.length !== item.document_refs.length || expected > matches.length) item.documents_incomplete = true;
        }
      }
      item.decidable = item.decidable && !ownAccount(actor, row) && await allows(actor, row.productId, "EDIT");
      if (item.decidable && row.caseKind === "vendor-cases") {
        const owner = await vendorOwner(req, row, source);
        item.decidable = !!owner && !ownAccount(actor, row, owner.business, owner.subject);
      }
      return { case: item, decisions: decisions.map(decisionView) };
    },

    async sync({ actor, req, body = {} }) {
      const productId = body.product_id;
      const { source } = sourced(productId);
      await requireMode(actor, productId, "VIEW");
      const scope = syncScope(productId, body.scope);
      if (!scope.market || !scope.organization || (source.zoneTenantRequired && (!scope.zone || !scope.tenant))) {
        throw fail(400, "SCOPE_REQUIRED", source.zoneTenantRequired ? "scope needs market, organization, zone and tenant" : "scope needs market and organization");
      }
      const windowDays = body.window_days === undefined ? 30 : Number(body.window_days);
      if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) throw fail(400, "VALIDATION_FAILED", "window_days must be 1-90");
      const at = now();
      const query = { ...scope, purpose: PURPOSE, limit: PAGE_LIMIT };
      const read = (collection) => readWindows(req, productId, source, collection, query, at, windowDays);

      // 1. The unified case collection; else every case family.
      const reads = [];
      let mode = "UNIFIED";
      const unified = await read(source.unified);
      if (unified.ok) reads.push({ collection: source.unified, kind: null, ...unified });
      else if (unified.status === 404 || FALLBACK_REASON.test(unified.reason || "")) {
        mode = "FAMILIES";
        for (const [kind, collection] of Object.entries(source.families)) reads.push({ collection, kind, ...(await read(collection)) });
      } else {
        throw fail(unified.status >= 400 && unified.status < 600 ? unified.status : 502, unified.reason || "PRODUCT_READ_REFUSED", "The product refused the verification case read");
      }
      if (!reads.some((r) => r.ok)) throw fail(502, "PRODUCT_READ_REFUSED", "No verification case collection could be read", { reasons: reads.map((r) => ({ collection: r.collection, reason: r.reason })) });

      // 2. Upsert observed cases and reconcile their decisions.
      const counts = { observed: 0, inserted: 0, updated: 0, unchanged: 0, stale: 0, skipped: 0, failed: 0, decisions_confirmed: 0 };
      const observedAt = new Date(at);
      for (const r of reads.filter((x) => x.ok)) {
        for (const item of r.items) {
          const fields = S.normalizeItem(productId, source, item, r.kind);
          if (!fields) { counts.skipped += 1; continue; }
          counts.observed += 1;
          // One record the store cannot take must not hide every other case:
          // count it, log why, and carry on.
          let outcome;
          try {
            outcome = await store.upsertObserved(productId, fields, r.scope || scope, `resource:${r.collection}`.slice(0, 160), observedAt);
          } catch (err) {
            if (!(err && (err.code === "P2023" || err.code === "P2020" || err.name === "PrismaClientValidationError"))) throw err;
            counts.failed += 1;
            logger.warn?.("verification_inbox_case_not_stored", {
              product_id: productId, case_kind: fields.caseKind, subject_type: fields.subjectType, reason: prismaReason(err),
            });
            continue;
          }
          counts[outcome.toLowerCase()] += 1;
          if (outcome !== "STALE") {
            const row = await store.findCaseByKey(productId, fields.caseKind, fields.caseReference);
            if (row) await supersedeStaleApprovals(row);
          }
        }
      }

      // 3. Outcome feed (best effort): confirms decisions on cases whose
      // newest state came through the feed.
      let outcomes = "NOT_READ";
      if (source.outcomes) {
        const feed = await read(source.outcomes);
        outcomes = feed.ok ? "READ" : "UNAVAILABLE:" + (feed.reason || feed.status);
        if (feed.ok) {
          for (const item of feed.items) {
            const o = S.normalizeOutcome(productId, item);
            if (!o) continue;
            const row = await store.findCaseByKey(productId, o.caseKind, o.caseReference);
            if (row) await supersedeStaleApprovals(row, o.sourceVersion);
          }
        }
      }
      const summary = {
        product_id: productId, mode, scope, window_days: windowDays, outcomes,
        collections: reads.map((r) => ({ collection: r.collection, read: r.ok, pages: r.pages || 0, items: r.items.length, truncated: Boolean(r.truncated), reason: r.ok ? null : r.reason })),
        ...counts, observed_at: observedAt.toISOString(),
      };
      await record(req, actor, "VERIFICATION_INBOX_SYNCED", "hq_verification_inbox", productId, summary);
      return summary;
    },

    async decide({ actor, req, id, body = {} }) {
      const row = await loadCase(id);
      const { source } = sourced(row.productId);
      if (!(await allows(actor, row.productId, "VIEW"))) throw fail(404, "NOT_FOUND", "Verification case not found");
      await requireMode(actor, row.productId, "EDIT");
      if (ownAccount(actor, row)) throw fail(403, "SELF_VERIFICATION", "You cannot decide your own verification");
      if (body.expected_version !== undefined && body.expected_version !== row.sourceVersion) throw fail(409, "CASE_VERSION_ADVANCED", "Refresh and review the updated case");
      const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
      const reasonCode = typeof body.reason_code === "string" ? body.reason_code.trim().toUpperCase() : "";
      const note = cleanText(body.note, { field: "note" });
      for (const d of await store.openDecisions(row.id)) {
        const fresh = await refreshFromRequest(actor, d);
        if (store.OPEN_DECISION_STATUSES.includes(fresh.status)) throw fail(409, "DECISION_ALREADY_OPEN", "This case already has an open decision");
      }
      let command;
      try { command = buildDecisionCommand({ row, source, action, reasonCode, params: body.params || {}, now: now() }); }
      catch (err) { if (err instanceof CommandError) throw fail(400, err.code, err.message); throw err; }
      if (row.caseKind === "vendor-cases") {
        const owner = await vendorOwner(req, row, source);
        if (!owner) throw fail(409, "CASE_OWNER_UNCONFIRMED", "Refresh the case to confirm its business owner");
        if (ownAccount(actor, row, owner.business, owner.subject)) throw fail(403, "SELF_VERIFICATION", "You cannot decide your own verification");
      }
      const requirement = outcomeOf(await pic.commandRequirement(req, row.productId, command.capability_id));
      if (!requirement.ok || !requirement.result) throw fail(requirement.status >= 400 ? requirement.status : 502, requirement.reason || "REQUIREMENT_UNAVAILABLE", "The product did not confirm the verification command");
      const productRequires = approvalRequiredFor(requirement.result, command);
      if (productRequires || requirement.result.capability_id !== command.capability_id ||
          requirement.result.hq_approval_required !== false) {
        throw fail(409, "VERIFICATION_CONTRACT_OUTDATED", "The active verification contract does not allow direct decisions yet");
      }
      const base = {
        caseId: row.id, productId: row.productId, action, reasonCode, note, expectedVersion: row.sourceVersion, capabilityId: command.capability_id,
        commandId: command.command_id, commandDigest: digestOf(command), requesterId: String(actor.id),
      };
      const metadata = { case_id: row.id, product_id: row.productId, case_kind: row.caseKind, case_reference: row.caseReference, source_service: row.sourceService, subject_type: row.subjectType,
        action, reason_code: reasonCode, expected_version: row.sourceVersion, command_digest: base.commandDigest };

      let decision;
      try { decision = await store.createDecision({ ...base, mode: "DIRECT", status: "SUBMITTING" }); }
      catch (err) { if (err && err.code === "P2002") throw fail(409, "DECISION_ALREADY_OPEN", "This case already has an open decision"); throw err; }
      await record(req, actor, "VERIFICATION_CASE_DECISION_REQUESTED", "hq_verification_decision", decision.id, { ...metadata, mode: "DIRECT" });
      let res;
      try {
        const claims = await pic.governanceFor(req, row.productId);
        if (!Array.isArray(claims.sections) || !claims.sections.some((s) => s.s === source.section && s.m === "EDIT")) throw fail(403, "SECTION_EDIT_REQUIRED", "You need EDIT on this product's verification section");
        res = await pic.submitOperation(req, row.productId, command, claims);
      } catch (err) {
        res = { status: err.statusCode || 503, json: { error: { reason: (err.errors && err.errors[0] && err.errors[0].code) || err.code || "PRODUCT_INTEGRATION_UNAVAILABLE" } } };
      }
      return { decision: decisionView(await recordSubmission(req, actor, decision, res, "SUBMITTING")), action_request: null };
    },

    async execute({ actor, id }) {
      const d = await loadDecision(id);
      await requireMode(actor, d.productId, "EDIT");
      throw fail(409, "DECISION_NOT_EXECUTABLE", "Review the current case and confirm a fresh decision");
    },

    async readback({ actor, req, id }) {
      const d0 = await loadDecision(id);
      if (!(await allows(actor, d0.productId, "VIEW"))) throw fail(404, "NOT_FOUND", "Decision not found");
      const d = await refreshFromRequest(actor, d0);
      const row = await store.findCase(d.caseId);
      const { source } = sourced(d.productId);
      const result = { operation: null, case_observation: null };
      let confirmedVersion = null;
      if (d.operationId && ["SUBMITTED", "CONFIRMED", "FAILED"].includes(d.status)) {
        const op = outcomeOf(await pic.readOperation(req, d.productId, d.operationId).catch((err) => ({ status: err.statusCode || 503, json: { error: { reason: "PRODUCT_INTEGRATION_UNAVAILABLE" } } })));
        const matches = op.ok && op.result?.operation_id === d.commandId && op.result.capability_id === d.capabilityId;
        result.operation = { read: matches, status: matches ? op.result.status || null : null, reason: op.reason || (op.ok && !matches ? "OPERATION_BINDING_MISMATCH" : null) };
        if (matches && typeof op.result.status === "string") {
          const productStatus = op.result.status.slice(0, 64);
          if (d.status === "SUBMITTED") {
            const terminalFailure = op.result.outcome_known === true && FAILED_PRODUCT_STATUSES.has(productStatus);
            const data = terminalFailure ? { status: "FAILED", productStatus, failureReason: String(op.result.reason_code || productStatus).slice(0, 128) } : { productStatus };
            await store.transitionDecision(d.id, "SUBMITTED", data);
            if (productStatus === "SUCCEEDED" && op.result.outcome_known === true && op.result.executed === true && op.result.source_version === d.expectedVersion + 1) {
              confirmedVersion = op.result.source_version;
            }
          }
        }
      }
      // Re-observe the case itself (detail read in the scope it was seen in).
      const detail = source.details && source.details[row.caseKind];
      if (detail) {
        const at = now();
        const scope = { market: row.scopeMarket, organization: row.scopeOrganization, ...(row.scopeZone ? { zone: row.scopeZone } : {}), ...(row.scopeTenant ? { tenant: row.scopeTenant } : {}) };
        const query = { ...scope, purpose: PURPOSE, start: new Date(at - WINDOW_DAYS * DAY_MS).toISOString(), end: new Date(at).toISOString() };
        const res = outcomeOf(await pic.readResource(req, d.productId, source.readCapability, detail, query, row.caseReference).catch((err) => ({ status: err.statusCode || 503, json: { error: { reason: "PRODUCT_INTEGRATION_UNAVAILABLE" } } })));
        const scopeMatches = res.ok && Object.entries(scope).every(([dimension, value]) => res.result?.scope?.[dimension] === value);
        const data = scopeMatches ? res.result.data : null;
        const item = data && Array.isArray(data.items) ? data.items[0] : data;
        const fields = item ? S.normalizeItem(d.productId, source, item, row.caseKind) : null;
        if (fields && fields.caseReference === row.caseReference && fields.caseKind === row.caseKind) {
          const outcome = await store.upsertObserved(d.productId, fields, scope, `resource:${detail}`.slice(0, 160), new Date(at));
          if (outcome !== "STALE" && fields.sourceVersion === confirmedVersion && confirmedVersion !== null) {
            await store.transitionDecision(d.id, "SUBMITTED", { status: "CONFIRMED", confirmedStatus: fields.status, confirmedVersion, confirmedAt: new Date(at) });
          }
          await supersedeStaleApprovals(await store.findCase(row.id));
          result.case_observation = { read: true, outcome, status: fields.status, source_version: fields.sourceVersion };
        } else {
          result.case_observation = { read: false, reason: res.reason || (res.ok && !scopeMatches ? "CASE_SCOPE_MISMATCH" : "CASE_NOT_RETURNED") };
        }
      }
      const updated = await store.findDecision(d.id);
      await record(req, actor, "VERIFICATION_CASE_DECISION_READBACK", "hq_verification_decision", d.id, { case_id: d.caseId, product_id: d.productId, status: updated.status, operation: result.operation, case_observation: result.case_observation });
      return { decision: decisionView(updated), ...result };
    },
  };
}

module.exports = { createInboxService, caseView, decisionView, parseScopeText, outcomeOf, FALLBACK_REASON };
