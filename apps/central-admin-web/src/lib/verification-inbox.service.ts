// HQ verification inbox (/api/verification/inbox): one queue of product
// verification cases (Karryam riders, drivers, truck providers, vendors,
// fleet companies) mirrored from product reads, and the HQ decisions taken
// on them. Product receipts confirm each submitted decision.

import api from "@/lib/api";
import { getResourceContent, toProductApiError } from "@/lib/products.service";

export type InboxAction = "APPROVE" | "REJECT" | "REQUEST_MORE_INFO" | "SUSPEND" | "REOPEN_CASE";

export interface InboxScope {
  market: string | null;
  organization: string | null;
  zone: string | null;
  tenant: string | null;
}

export interface InboxCase {
  id: string;
  product_id: string;
  source_service: string;
  subject_type: string;
  /** Vendor cases: which part of the business is checked (IDENTITY, BANK, ...). */
  check_type?: string | null;
  subject_id: string | null;
  organization_id: string | null;
  /** A vehicle's driver or rider (same source service). */
  owner_id?: string | null;
  case_kind: string;
  case_reference: string;
  status: string;
  source_version: number | null;
  reason_code: string | null;
  documents_incomplete?: boolean;
  document_refs: { kind: string; reference?: string; count?: number }[] | null;
  scope: InboxScope;
  decidable: boolean;
  observed_via: string;
  source_created_at: string | null;
  source_updated_at: string | null;
  first_observed_at: string | null;
  last_observed_at: string | null;
  row_version: number;
}

export interface InboxDecision {
  id: string;
  case_id: string;
  product_id: string;
  action: InboxAction;
  reason_code: string;
  note: string | null;
  mode: "DIRECT" | "APPROVAL";
  status: string;
  expected_version: number | null;
  action_request_id: string | null;
  requester_id: string;
  operation_id: string | null;
  product_status: string | null;
  failure_reason: string | null;
  submitted_at: string | null;
  confirmed_status: string | null;
  confirmed_at: string | null;
  outcome_known: boolean;
  created_at: string;
}

export interface InboxMeta {
  products: { product_id: string; case_families: string[]; decidable_families: string[] }[];
  subject_types: string[];
  actions: InboxAction[];
  second_reviewer_actions: InboxAction[];
  counts: { product_id: string; status: string; count: number }[];
  /** Cases waiting for a reviewer, per subject type. */
  open_counts?: { product_id: string; subject_type: string; count: number }[];
}

export interface InboxSyncSummary {
  product_id: string;
  observed: number;
  inserted: number;
  updated: number;
  skipped: number;
  observed_at: string;
}

/** What a result check found: the product's operation and the case itself. */
export interface DecisionReadback {
  decision: InboxDecision;
  operation?: { read: boolean; status: string | null; reason: string | null } | null;
  case_observation?: { read: boolean; status?: string; reason?: string } | null;
}

/** Where a sent decision stands, in reviewer words. */
export function readbackOutcome(r: DecisionReadback): { tone: "good" | "wait" | "bad"; text: string } {
  if (r.decision.status === "CONFIRMED") return { tone: "good", text: "Confirmed. Karryam has applied it." };
  if (r.decision.status === "FAILED") return { tone: "bad", text: "Karryam refused it." };
  if (r.operation?.status === "SUCCEEDED") return { tone: "wait", text: "Karryam has applied it. HQ is still confirming the case; check again in a moment." };
  return { tone: "wait", text: "Sent. Still waiting for Karryam to confirm." };
}

export interface ActionRequest {
  id: string;
  status: string;
  requester_id: string;
  approver_id: string | null;
  decision_note: string | null;
  approval_expires_at: string | null;
  expires_at: string;
}

export interface InboxListQuery {
  product_id: string;
  subject_type?: string;
  /** One case family, e.g. "vendor-cases" (every check of every vendor). */
  case_kind?: string;
  status?: string;
  /** "open": waiting for a reviewer; "done": decided. */
  status_group?: "open" | "done";
  /** Part of a reference (vendor, rider or case id). */
  q?: string;
  order?: "oldest" | "recent";
  cursor?: string;
}

/** Profile list filters ("Needs review", newest first, ...). */
export type ProfileStatus = "open" | "reply" | "verified" | "rejected" | "suspended" | "all";
export interface ProfileListQuery {
  product_id: string;
  subject_type?: string;
  case_kind?: string;
  status: ProfileStatus;
  sort: "newest" | "oldest";
  submitted_since?: string;
  q?: string;
  page: number;
  page_size: number;
}
export interface ProfilePage {
  items: { key: string; cases: InboxCase[] }[];
  total: number;
  page: number;
  page_size: number;
}

const BASE = "/api/verification/inbox";

async function call<T>(run: () => Promise<{ data: { data: T } }>): Promise<T> {
  try {
    return (await run()).data.data;
  } catch (err) {
    throw toProductApiError(err);
  }
}

export const verificationInbox = {
  meta: () => call<InboxMeta>(() => api.get(`${BASE}/meta`)),
  /** One page of vendors, people and vehicles, each with every case. */
  profiles: (q: ProfileListQuery) => call<ProfilePage>(() => api.get(`${BASE}/profiles`, { params: q })),
  list: (q: InboxListQuery) => call<{ items: InboxCase[]; next_cursor: string | null }>(() => api.get(`${BASE}/cases`, { params: { ...q, limit: 100 } })),
  get: (id: string) => call<{ case: InboxCase; decisions: InboxDecision[] }>(() => api.get(`${BASE}/cases/${id}`)),
  sync: (productId: string, scope?: Partial<InboxScope>) => call<InboxSyncSummary>(() => api.post(`${BASE}/sync`, { product_id: productId, ...(scope ? { scope } : {}), window_days: 90 })),
  decide: (id: string, body: { expected_version: number | null; action: InboxAction; reason_code: string; note: string; params?: Record<string, string> }) =>
    call<{ decision: InboxDecision; action_request: ActionRequest | null }>(() => api.post(`${BASE}/cases/${id}/decisions`, body)),
  readback: (decisionId: string) => call<DecisionReadback>(() => api.post(`${BASE}/decisions/${decisionId}/readback`)),
};

export const SUBJECT_LABEL: Record<string, string> = {
  DISPATCH_RIDER: "Dispatch riders",
  TAXI_DRIVER: "Taxi drivers",
  TRUCK_PROVIDER: "Truck providers",
  VENDOR: "Vendors",
  VENDOR_BRANCH: "Vendor branches",
  COMPANY: "Fleet companies",
  VEHICLE: "Vehicles",
  BRAND: "Brands",
  OTHER: "Other",
};

export const ACTION_LABEL: Record<InboxAction, string> = {
  APPROVE: "Approve",
  REJECT: "Reject",
  REQUEST_MORE_INFO: "Ask for more information",
  SUSPEND: "Suspend",
  REOPEN_CASE: "Reopen with appeal",
};

// Closed enum in the Verification owner dictionary.
const reviewReasons = ["DOCUMENT_MISMATCH", "DOCUMENT_EXPIRED", "DOCUMENT_REVOKED", "IDENTITY_MISMATCH", "ADDRESS_CONFLICT", "INSUFFICIENT_EVIDENCE", "COMPLIANCE_LAPSE", "FRAUD_SIGNAL", "OTHER_REVIEWED"];
export const ACTION_REASONS: Record<InboxAction, string[]> = {
  APPROVE: ["DOCUMENTS_VERIFIED", "IDENTITY_CONFIRMED", "VEHICLE_CONFIRMED"],
  REJECT: reviewReasons,
  REQUEST_MORE_INFO: reviewReasons,
  SUSPEND: reviewReasons,
  REOPEN_CASE: ["APPEAL_RECEIVED"],
};

/** Case statuses where a decision can still change the outcome. */
const OPEN_STATUSES = new Set(["SUBMITTED", "PENDING", "PENDING_REVIEW", "IN_PROGRESS", "IN_REVIEW", "UNDER_REVIEW", "OPEN", "MORE_INFO_REQUIRED", "MORE_INFO_REQUESTED", "REOPENED", "RESUBMITTED"]);
const ACTIVE_STATUSES = new Set(["APPROVED", "VERIFIED", "ELIGIBLE", "ACTIVE"]);

export function actionsForStatus(status: string, family: string): InboxAction[] {
  if (family === "vendor-cases" && ["REJECTED", "EXPIRED", "SUSPENDED"].includes(status)) return ["REOPEN_CASE"];
  if (family === "provider-cases") {
    if (status === "MORE_INFO_REQUIRED") return ["REJECT"];
    if (status === "SUSPENDED") return ["APPROVE", "REJECT"];
  }
  if (family === "organization-submissions" && status === "SUSPENDED") return ["APPROVE", "REJECT"];
  if (OPEN_STATUSES.has(status)) return ["APPROVE", "REJECT", "REQUEST_MORE_INFO"];
  if (ACTIVE_STATUSES.has(status)) return ["SUSPEND"];
  return [];
}

export function statusTone(status: string): "open" | "good" | "bad" | "muted" {
  if (OPEN_STATUSES.has(status)) return "open";
  if (ACTIVE_STATUSES.has(status)) return "good";
  if (["REJECTED", "SUSPENDED", "REVOKED", "EXPIRED"].includes(status)) return "bad";
  return "muted";
}

/** What one case checks, in plain words. */
const CHECK_LABEL: Record<string, string> = {
  IDENTITY: "Owner identity",
  BUSINESS: "Business registration",
  BANK: "Bank account",
  LOCATION: "Branch location",
  BRAND: "Brand",
  FOOD_KITCHEN: "Kitchen",
};

export function caseTitle(c: Pick<InboxCase, "case_kind" | "subject_type" | "check_type">): string {
  if (c.case_kind === "vendor-cases") return c.check_type ? CHECK_LABEL[c.check_type] ?? humanize(c.check_type) : "Vendor check";
  if (c.case_kind === "organization-submissions") return "Company registration";
  if (c.case_kind === "provider-cases") return c.subject_type === "VEHICLE" ? "Vehicle documents" : "Identity and licence";
  return humanize(c.case_kind);
}

/** Singular label of who is verified ("Dispatch rider"). */
export const subjectName = (type: string) => SUBJECT_LABEL[type]?.replace(/s$/, "") ?? humanize(type);

export const humanize = (code: string) => code.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Reasons in plain words, for the decision form and the history. */
export const REASON_LABEL: Record<string, string> = {
  DOCUMENTS_VERIFIED: "Documents checked and valid",
  IDENTITY_CONFIRMED: "Identity confirmed",
  VEHICLE_CONFIRMED: "Vehicle confirmed",
  DOCUMENT_MISMATCH: "Documents don't match the details given",
  DOCUMENT_EXPIRED: "A document has expired",
  DOCUMENT_REVOKED: "A document is no longer valid",
  IDENTITY_MISMATCH: "Identity doesn't match",
  ADDRESS_CONFLICT: "Address doesn't match",
  INSUFFICIENT_EVIDENCE: "Not enough to go on",
  COMPLIANCE_LAPSE: "Compliance problem",
  FRAUD_SIGNAL: "Signs of fraud",
  OTHER_REVIEWED: "Something else (explain in the note)",
  APPEAL_RECEIVED: "They appealed",
};
export const reasonLabel = (code: string) => REASON_LABEL[code] ?? humanize(code);

/** A case status in reviewer words. */
export function statusLabel(status: string): string {
  if (OPEN_STATUSES.has(status)) return status.startsWith("MORE_INFO") ? "Waiting for their reply" : "Needs review";
  if (ACTIVE_STATUSES.has(status)) return "Verified";
  return humanize(status);
}

export const isOpenStatus = (status: string) => OPEN_STATUSES.has(status);

/** A short, readable form of a long reference ("vb_98d035aa"). */
export function shortRef(ref: string | null | undefined): string {
  if (!ref) return "";
  const m = /^([a-z]{1,4}_)?([0-9a-f]{8})[0-9a-f-]{20,}$/i.exec(ref);
  return m ? `${m[1] ?? ""}${m[2]}` : ref.length > 18 ? `${ref.slice(0, 16)}…` : ref;
}

/** How long a submission has waited ("Waiting 3 days"), from its submit time. */
export function waitingDays(iso: string | null | undefined, now = Date.now()): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : null;
}
export function waitingText(days: number | null): string {
  if (days === null) return "—";
  if (days === 0) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}

// ── Profiles ──────────────────────────────────────────────────────

/** One line of who a case is about ("Name: Dave Kitchen"), as the product sent it. */
export interface ApplicantField {
  label: string;
  value: string;
}

const CONTENT_CAPABILITY = "karryam.verification.read";
const CONTENT_PURPOSE = "verification_inbox";
/** The case read a case family's applicant details are served through. */
const APPLICANT_COLLECTION: Record<string, string> = {
  "vendor-cases": "verification.resources.vendor-cases.detail",
  "provider-cases": "verification.resources.provider-cases.detail",
};

/** The scope a product read of this case runs under. */
export function caseScopeQuery(item: Pick<InboxCase, "scope">) {
  return {
    market: item.scope.market ?? "",
    organization: item.scope.organization ?? "",
    ...(item.scope.zone ? { zone: item.scope.zone } : {}),
    ...(item.scope.tenant ? { tenant: item.scope.tenant } : {}),
    purpose: CONTENT_PURPOSE,
  };
}

export const hasApplicant = (item: Pick<InboxCase, "case_kind">) => item.case_kind in APPLICANT_COLLECTION;

/**
 * Who a case is about, read from the product through the same checks and
 * audit as opening its documents. null when the product sent no details
 * (cases submitted before details were captured).
 */
export async function fetchApplicant(productId: string, item: InboxCase): Promise<ApplicantField[] | null> {
  const collection = APPLICANT_COLLECTION[item.case_kind];
  if (!collection) return null;
  try {
    const blob = await getResourceContent(productId, CONTENT_CAPABILITY, collection, `${item.case_reference}:applicant`, caseScopeQuery(item));
    const parsed: unknown = JSON.parse(await blob.text());
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((f): f is ApplicantField => !!f && typeof f.label === "string" && typeof f.value === "string" && f.value.trim() !== "")
      .slice(0, 24);
  } catch (err) {
    if (toProductApiError(err).status === 404) return null;
    throw err;
  }
}

type ProfileFields = Pick<InboxCase, "case_kind" | "subject_type" | "subject_id" | "organization_id" | "case_reference" | "source_service"> & { owner_id?: string | null };

/**
 * Whose profile a case belongs to: a vendor (every check of one business),
 * a driver or rider with their vehicles, or the one subject checked. Same
 * rule as the HQ API's profile list.
 */
export function profileKey(c: ProfileFields): string {
  if (c.case_kind === "vendor-cases") return `vendor:${c.organization_id ?? c.subject_id ?? c.case_reference}`;
  if (c.case_kind === "provider-cases") return `provider:${c.source_service}:${c.owner_id ?? c.subject_id ?? c.case_reference}`;
  return `${c.subject_type}:${c.subject_id ?? c.organization_id ?? c.case_reference}`;
}

/** The reference to search a profile's cases by. */
export function profileRef(c: ProfileFields): string {
  if (c.case_kind === "vendor-cases") return c.organization_id ?? c.subject_id ?? c.case_reference;
  if (c.case_kind === "provider-cases") return c.owner_id ?? c.subject_id ?? c.case_reference;
  return c.subject_id ?? c.organization_id ?? c.case_reference;
}

/** Who owns a vehicle, by the service it came from. */
const OWNER_KIND: Record<string, string> = {
  "driver-taxi-service": "Taxi driver",
  "driver-hauling-service": "Truck provider",
  "driver-dispatch-delivery-service": "Dispatch rider",
};

/** Who a profile is, in one word ("Vendor", "Taxi driver"). */
export function profileKind(c: Pick<InboxCase, "case_kind" | "subject_type" | "source_service"> & { owner_id?: string | null }): string {
  if (c.case_kind === "vendor-cases") return "Vendor";
  if (c.subject_type === "VEHICLE" && c.owner_id && OWNER_KIND[c.source_service]) return OWNER_KIND[c.source_service];
  return subjectName(c.subject_type);
}

/** Checks in the order a reviewer works through them: the business or person first, vehicles last. */
const CHECK_ORDER = ["BUSINESS", "IDENTITY", "BANK", "LOCATION", "FOOD_KITCHEN", "BRAND"];
export function sortChecks<T extends Pick<InboxCase, "check_type" | "source_created_at"> & { subject_type?: string }>(cases: T[]): T[] {
  const rank = (c: T) => {
    if (c.subject_type === "VEHICLE") return CHECK_ORDER.length + 1;
    const i = CHECK_ORDER.indexOf(c.check_type ?? "");
    return i === -1 ? CHECK_ORDER.length : i;
  };
  return [...cases].sort((a, b) => rank(a) - rank(b) || String(a.source_created_at ?? "").localeCompare(String(b.source_created_at ?? "")));
}

/** The case whose details name the profile: a vendor's business check, else the first. */
export function mainCase<T extends Pick<InboxCase, "check_type" | "source_created_at"> & { subject_type?: string }>(cases: T[]): T {
  return sortChecks(cases)[0];
}

/** The line that names a profile ("Dave Kitchen", "James Ariel"); a vehicle names its driver. */
const NAME_LABELS = ["Business", "Name", "Driver", "Rider", "Owner", "Vehicle", "Bike", "Truck"];
export function applicantName(fields: ApplicantField[] | null | undefined): string | null {
  for (const l of NAME_LABELS) {
    const hit = fields?.find((f) => f.label === l);
    if (hit) return hit.value;
  }
  return null;
}
