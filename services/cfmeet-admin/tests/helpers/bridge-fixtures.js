"use strict";

// Inert fixture results for the disposable fake CF Meet Admin Bridge. Every
// fixture is validated against the pinned schema by the fake Bridge before
// it is sent, so the tests can never pass on a response the real Bridge
// could not produce.

const { createHash, randomUUID } = require("node:crypto");
const R = require("../../src/bridge/contracts/registry");

const etag = (s) => createHash("sha256").update(String(s)).digest("hex");
const iso = (ms) => new Date(ms).toISOString();

function scopeOf(q) {
  return { product: "cfmeet", market: q.market, organization: q.organization, zone: q.zone, tenant: q.tenant };
}

function lastSegment(cap) {
  return cap.path.split("/").filter((s) => s && !s.startsWith("{")).slice(-1)[0];
}

function resourceItem(ref, kind, at) {
  return { id: ref, kind, status: "ACTIVE", version: 3, created_at: iso(at - 3600000), updated_at: iso(at), segment: "standard", open_items: 2 };
}

// ResourcePage (list collections).
function resourcePage(cap, q, { now = Date.now(), items = 2, nextCursor = null, coverage = "CONTEXT_SCOPED_PARTIAL" } = {}) {
  const kind = lastSegment(cap);
  return {
    contract_version: "cfmeet.admin-resources.v1", scope: scopeOf(q), as_of: iso(now), coverage,
    items: Array.from({ length: items }, (_, i) => resourceItem(kind + "-" + (i + 1), kind, now)), next_cursor: nextCursor,
  };
}

// ResourceDetail (one resource plus its history).
function resourceDetail(cap, q, id, { now = Date.now() } = {}) {
  return {
    contract_version: "cfmeet.admin-resources.v1", scope: scopeOf(q), as_of: iso(now), coverage: "COMPLETE",
    item: resourceItem(id, lastSegment(cap), now),
    history: [{ at: iso(now - 60000), action: "UPDATED", actor_ref: "owner-system", from_status: "PENDING", to_status: "ACTIVE", reason_code: null }],
  };
}

function verificationCase({ id = randomUUID(), kind = "PARTNER_GO_LIVE", state = "OPEN", now = Date.now() } = {}) {
  return {
    case_id: id, product: "cfmeet", kind, subject_ref: "workspace-1", state, version: 2, assignee_ref: null, submitted_at: iso(now - 7200000), updated_at: iso(now - 60000),
    evidence: [{ kind: "domain_ownership", ref: "evidence-1", sha256: etag("evidence-1") }],
  };
}

function verificationCasePage(q, { now = Date.now(), nextCursor = null } = {}) {
  return { contract_version: "cfmeet.admin-resources.v1", scope: scopeOf(q), as_of: iso(now), coverage: "COMPLETE", items: [verificationCase({ now }), verificationCase({ now, kind: "APP_REVIEW", state: "CLAIMED" })], next_cursor: nextCursor };
}

function verificationCaseDetail(q, id, { now = Date.now() } = {}) {
  return { contract_version: "cfmeet.admin-resources.v1", scope: scopeOf(q), as_of: iso(now), coverage: "COMPLETE", item: verificationCase({ id, now }),
    history: [{ at: iso(now - 60000), action: "SUBMITTED", actor_ref: "partner-1", from_status: null, to_status: "OPEN", reason_code: null }] };
}

// Summary cells. Under partial coverage the source withholds every cell.
function summary(q, keys, { now = Date.now(), coverage = "COMPLETE", values, unit = "count", currency = null, windowed = true } = {}) {
  return {
    contract_version: "cfmeet.admin-summary.v1", scope: scopeOf(q), as_of: iso(now), coverage,
    window: windowed && q.start ? { start: q.start, end: q.end } : null,
    cells: keys.map((key, i) => {
      const cellUnit = typeof unit === "function" ? unit(key) : unit;
      const cellCurrency = typeof currency === "function" ? currency(key) : currency;
      if (coverage !== "COMPLETE") return { key, value: null, unit: cellUnit, currency: cellCurrency, suppression: "PARTIAL_COVERAGE" };
      if (values && values[key] === null) return { key, value: null, unit: cellUnit, currency: cellCurrency, suppression: "SMALL_CELL" };
      return { key, value: values && values[key] !== undefined ? values[key] : 10 + i, unit: cellUnit, currency: cellCurrency, suppression: "NONE" };
    }),
  };
}

const MEETING_KEYS = ["meetings_started", "meetings_live_peak", "participants", "recordings_created"];
const FINANCE_KEYS = ["usage_minutes_free", "usage_minutes_pro", "usage_minutes_business", "charges_ngn", "charges_usd"];

function health({ now = Date.now(), status = "OK" } = {}) {
  return { as_of: iso(now), status, services: ["meeting-service", "messaging", "calling", "notifications"].map((service) => ({ service, status: status === "UNKNOWN" ? "UNKNOWN" : "OK", checked_at: iso(now - 5000) })) };
}

function capabilityStates({ policyRevision = 3, openapiSha256 = R.summary().source_artifacts.openapi_sha256, states = {} } = {}) {
  return {
    contract_version: R.summary().contract_version, openapi_sha256: openapiSha256, policy_revision: policyRevision,
    capabilities: R.CAPABILITIES.map((c) => ({ id: c.id, state: states[c.id] || (c.matrix_state === "BLOCKED_DEPENDENCY" ? "BLOCKED_DEPENDENCY" : c.matrix_state), blocker: null })),
  };
}

// Bridge dataset series (Track A §11 shape).
function datasetSeries(datasetId, q, { coverage = "COMPLETE", metrics, days, nextCursor = null } = {}) {
  const start = Date.parse(q.start);
  const end = Date.parse(q.end);
  const dates = [];
  for (let t = Math.floor(start / 86400000) * 86400000; t < end; t += 86400000) dates.push(new Date(t).toISOString().slice(0, 10));
  const rows = (days || dates).map((date, i) => ({ date, metrics: typeof metrics === "function" ? metrics(date, i) : { ...(metrics || {}) } }));
  return { dataset_id: datasetId, coverage, window: { start: q.start, end: q.end }, series: rows, next_cursor: nextCursor };
}

// ProjectionStatus as the CF Meet Bridge answers it: one row per dataset
// projection plus the owner-event inbox ("events.inbox") that feeds
// hq.events.feed. Under partial coverage the inbox reports an open gap.
function projectionStatus({ now = Date.now(), coverage = "COMPLETE", inbox = true } = {}) {
  const complete = coverage === "COMPLETE";
  const row = (name) => ({ name, freshness: "LIVE", coverage: complete ? "COMPLETE" : "PARTIAL", last_event_at: isoSeconds(now - 1000), lag_seconds: 1, open_gaps: complete ? 0 : 1, quarantined: 0 });
  return { projections: [row("cfmeet.trust_safety_queue"), ...(inbox ? [row("events.inbox")] : [])] };
}

function commandResult(operationId, { status = "CONFIRMED", version = 4, now = Date.now() } = {}) {
  return { operation_id: operationId, status, source_version: version, reason_code: null, receipt: { recorded_version: version, recorded_at: iso(now) } };
}

function operationStatus(idempotencyKey, capabilityId, { status = "SUCCEEDED", sourceStatus = null, version = 4, now = Date.now() } = {}) {
  const settled = status === "SUCCEEDED" || status === "FAILED";
  return { idempotency_key: idempotencyKey, capability_id: capabilityId, status, source_status: sourceStatus, source_version: settled ? version : null, settled_at: settled ? iso(now) : null };
}

function operationRecord(operationId, { status = "CONFIRMED", version = 4, now = Date.now() } = {}) {
  return { operation_id: operationId, status, source_version: version, reason_code: null, updated_at: iso(now) };
}

// Owner events exactly as hq.events.feed serves them (HqEvent): ids, states,
// versions and times only, second-precision UTC times like the Bridge.
const ADAPTERS = require("../../src/bridge/contracts/cfmeet-event-adapters.v1.json").adapters;
const isoSeconds = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

// The fake Bridge's per-tenant visibility, for test isolation only: the real
// feed is product-wide (an HqEvent carries no scope). Non-enumerable, so it
// is never serialized onto the wire.
function visibleTo(item, tenant) {
  Object.defineProperty(item, "visibleTo", { value: tenant, enumerable: false, configurable: true, writable: true });
  return item;
}

function hqEvent({ sequence, type, producer, kind, id, state = "OPEN", version = 1, scope, now = Date.now(), eventId = randomUUID(), occurredAt, appendedAt }) {
  const appended = appendedAt || isoSeconds(now - 1000);
  const item = { sequence, event_id: eventId, type, producer, subject: { kind, id }, state, version, occurred_at: occurredAt || isoSeconds(Date.parse(appended) - 1000), appended_at: appended };
  return scope ? visibleTo(item, scope.tenant) : item;
}

// One item for a pinned adapter; the subject id follows the adapter's id
// field (a UUID where it declares format uuid).
function adapterEvent(adapter, { sequence, ref, ...rest }) {
  const idField = Object.values(adapter.fields).find((f) => f.source === "subject.id");
  const id = ref || (idField && idField.format === "uuid" ? randomUUID() : adapter.entity_type + "-" + sequence);
  return hqEvent({ sequence, type: adapter.export_type, producer: adapter.source_service, kind: adapter.entity_type, id, ...rest });
}

const adapterOf = (type, producer) => ADAPTERS.find((a) => a.export_type === type && a.source_service === producer);

function abuseEvent({ source = "messaging", ref = "report-1", ...rest }) {
  return adapterEvent(adapterOf("abuse.report.changed.v1", source), { ref, ...rest });
}

function verificationEvent({ ref = "cfmeet:PARTNER_GO_LIVE:" + randomUUID(), ...rest }) {
  return adapterEvent(adapterOf("verification.case.changed.v1", "developer-platform"), { ref, ...rest });
}

function partnerEvent({ state = "ACTIVE", ...rest }) {
  return adapterEvent(adapterOf("partner.workspace.changed.v1", "developer-platform"), { state, ...rest });
}

function incidentEvent({ source = "meeting-service", ref = "inc-1", ...rest }) {
  return adapterEvent(adapterOf("incident.changed.v1", source), { ref, ...rest });
}

function accountEvent({ state = "ACTIVE", ...rest }) {
  return adapterEvent(adapterOf("partner.account.changed.v1", "developer-platform"), { state, ...rest });
}

function ticketEvent({ state = "OPEN", ...rest }) {
  return adapterEvent(adapterOf("partner.ticket.changed.v1", "developer-platform"), { state, ...rest });
}

module.exports = {
  resourcePage, resourceDetail, verificationCase, verificationCasePage, verificationCaseDetail, summary, health, capabilityStates, datasetSeries,
  projectionStatus, commandResult, operationRecord, operationStatus, hqEvent, adapterEvent, adapterOf, visibleTo, abuseEvent, verificationEvent, partnerEvent, incidentEvent,
  accountEvent, ticketEvent, ADAPTERS, MEETING_KEYS, FINANCE_KEYS, etag, iso, isoSeconds,
};
