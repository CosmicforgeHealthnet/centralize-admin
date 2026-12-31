"use strict";

// Where each governed product publishes its verification cases, and how one
// observed record becomes an HQ inbox case (Karryam admin-bridge build plan
// C6, Wave 2 HQ3).
//
// HQ reaches product records only through Product Integration Core resource
// reads (PIC datasets carry metric observations, never case records). A
// product lists its cases in ONE unified collection when it has one; until
// then HQ falls back to reading each case family collection. Adding a
// product means adding a descriptor here; nothing else in the inbox is
// product-specific.

const OPAQUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const PATH_PARAM = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

// Subject types every product maps its subjects onto (plan C6).
const SUBJECT_TYPES = Object.freeze(["COMPANY", "VENDOR", "VENDOR_BRANCH", "BRAND", "DISPATCH_RIDER", "TAXI_DRIVER", "TRUCK_PROVIDER", "VEHICLE", "OTHER"]);
const ACTIONS = Object.freeze(["APPROVE", "REJECT", "REQUEST_MORE_INFO", "SUSPEND", "REOPEN_CASE"]);
const HQ_SECOND_REVIEWER_ACTIONS = Object.freeze([]);

const PRODUCT_SOURCES = Object.freeze({
  karryam: Object.freeze({
    section: "verification",
    readCapability: "karryam.verification.read",
    unified: "verification.resources.verification-cases.list",
    families: Object.freeze({
      "provider-cases": "verification.resources.provider-cases.list",
      "vendor-cases": "verification.resources.vendor-cases.list",
      "organization-submissions": "verification.resources.organization-submissions.list",
    }),
    // Detail read of one case, by family (used to re-observe a decided case).
    details: Object.freeze({
      "provider-cases": "verification.resources.provider-cases.detail",
      "vendor-cases": "verification.resources.vendor-cases.detail",
      "organization-submissions": "verification.resources.organization-submissions.detail",
    }),
    providerDocuments: "verification.resources.provider-case-documents.list",
    outcomes: "verification.resources.verification-outcomes.list",
    commandCapability: "karryam.verification.command.submit",
    commandContract: "verification.admin-command.v1",
    // Case families the owner command accepts as subject_kind.
    decidableKinds: Object.freeze(["provider-cases", "vendor-cases", "organization-submissions"]),
    // Origin used when a family record does not carry it itself.
    familyDefaults: Object.freeze({
      "vendor-cases": Object.freeze({ sourceService: "vendor-service", subjectType: "VENDOR" }),
      "organization-submissions": Object.freeze({ sourceService: "fleet-partner-service", subjectType: "COMPANY" }),
      "provider-cases": Object.freeze({ sourceService: "verification-compliance-service", subjectType: "OTHER" }),
    }),
    // Owner-side parameters an action needs (the owner refuses without them).
    actionParams: Object.freeze({ "vendor-cases": Object.freeze({ APPROVE: Object.freeze(["expires_on"]), REOPEN_CASE: Object.freeze(["appeal_ref"]) }) }),
    zoneTenantRequired: true,
  }),
});

const sourceFor = (productId) => (Object.prototype.hasOwnProperty.call(PRODUCT_SOURCES, productId) ? PRODUCT_SOURCES[productId] : null);
const sourcedProducts = () => Object.keys(PRODUCT_SOURCES);

const str = (value, pattern = OPAQUE) => (typeof value === "string" && pattern.test(value) ? value : null);
const date = (value) => (typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value) : null);

function dimension(item, name) {
  const dims = Array.isArray(item.dimensions) ? item.dimensions : [];
  const hit = dims.find((d) => d && d.name === name);
  return hit ? str(hit.value) : null;
}

function reference(item, kind) {
  const refs = Array.isArray(item.references) ? item.references : [];
  const hit = refs.find((r) => r && r.kind === kind);
  return hit ? str(hit.reference) : null;
}

function normalizeSubjectType(value, fallback) {
  const v = typeof value === "string" ? value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_") : "";
  if (SUBJECT_TYPES.includes(v)) return v;
  if (v === "ORGANIZATION" || v === "ORGANISATION" || v === "FLEET" || v === "BUSINESS") return "COMPANY";
  if (v === "SHOP" || v === "STORE") return "VENDOR";
  if (v === "BRANCH") return "VENDOR_BRANCH";
  if (v === "RIDER") return "DISPATCH_RIDER";
  if (v === "DRIVER") return "TAXI_DRIVER";
  if (v === "TRUCK" || v === "HAULAGE_PROVIDER") return "TRUCK_PROVIDER";
  if (v === "BIKE" || v === "CAR" || v === "ASSET") return "VEHICLE";
  return fallback || "OTHER";
}

// Opaque document references only: never URLs, contents or file names.
const CASE_REF_KINDS = new Set(["case", "subject", "organization", "business", "owner"]);
function documentRefs(item) {
  const refs = (Array.isArray(item.references) ? item.references : [])
    .filter((r) => r && str(r.kind) && str(r.reference) && !CASE_REF_KINDS.has(r.kind))
    .map((r) => ({ kind: r.kind, reference: r.reference }));
  const counters = (Array.isArray(item.counters) ? item.counters : [])
    .filter((c) => c && /document/.test(String(c.name)) && Number.isInteger(c.value) && c.value >= 0)
    .map((c) => ({ kind: "count:" + c.name, count: c.value }));
  return [...refs, ...counters].slice(0, 32);
}

/**
 * One owner-resources item -> inbox case fields, or null when the record is
 * not a usable case of this product. collectionKind: the family collection
 * read ("provider-cases", ...) or null for the unified collection, where the
 * family comes from the item's case_kind dimension.
 */
function normalizeItem(productId, source, item, collectionKind) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const caseReference = str(item.reference, PATH_PARAM);
  const caseKind = collectionKind || dimension(item, "case_kind");
  if (!caseReference || !caseKind || !OPAQUE.test(caseKind)) return null;
  const product = dimension(item, "product");
  if (product && product !== productId) return null;
  const defaults = source.familyDefaults[caseKind] || {};
  const status = str(item.status);
  if (!status) return null;
  let subjectId = reference(item, "subject");
  let organizationId = reference(item, "organization");
  if (caseKind === "organization-submissions") subjectId = subjectId || organizationId;
  if (caseKind === "vendor-cases") organizationId = organizationId || reference(item, "business");
  // Vendor records name the part of the business under review (BUSINESS,
  // REPRESENTATIVE, BRANCH, ...): every one belongs to a vendor, never a fleet
  // company. Which check it is (IDENTITY, BANK, ...) is kept for the queue.
  const vendorSubject = caseKind === "vendor-cases" ? (/BRANCH/.test(String(dimension(item, "subject_type") || "")) ? "VENDOR_BRANCH" : "VENDOR") : null;
  const checkType = caseKind === "vendor-cases" ? str(dimension(item, "dimension"), CODE) : null;
  return {
    caseKind,
    caseReference,
    sourceService: dimension(item, "source_service") || defaults.sourceService || "unknown",
    subjectType: vendorSubject || normalizeSubjectType(dimension(item, "subject_type"), defaults.subjectType),
    checkType,
    subjectId,
    organizationId,
    // A vehicle's provider (same source service): its profile in HQ.
    ownerId: caseKind === "provider-cases" ? reference(item, "owner") : null,
    status: status.toUpperCase(),
    sourceVersion: Number.isSafeInteger(item.source_version) && item.source_version >= 0 ? item.source_version : null,
    reasonCode: dimension(item, "reason_code"),
    documentRefs: documentRefs(item),
    snapshotEtag: typeof item.snapshot_etag === "string" && /^[0-9a-f]{64}$/.test(item.snapshot_etag) ? item.snapshot_etag : null,
    sourceCreatedAt: date(item.created_at),
    sourceUpdatedAt: date(item.updated_at),
  };
}

// One outcome-feed item -> { caseKind, caseReference, status, sourceVersion }.
function normalizeOutcome(productId, item) {
  if (!item || typeof item !== "object") return null;
  const product = dimension(item, "product");
  if (product && product !== productId) return null;
  const caseKind = dimension(item, "case_kind");
  const caseReference = reference(item, "case");
  const status = str(item.status);
  const version = Array.isArray(item.counters) ? (item.counters.find((c) => c && c.name === "source_version") || {}).value : undefined;
  if (!caseKind || !caseReference || !status) return null;
  return { caseKind, caseReference, status: status.toUpperCase(), sourceVersion: Number.isSafeInteger(version) ? version : (Number.isSafeInteger(item.source_version) ? item.source_version : null) };
}

module.exports = {
  PRODUCT_SOURCES, SUBJECT_TYPES, ACTIONS, HQ_SECOND_REVIEWER_ACTIONS, CODE, OPAQUE, PATH_PARAM,
  sourceFor, sourcedProducts, normalizeItem, normalizeOutcome, normalizeSubjectType, documentRefs, reference, dimension,
};
