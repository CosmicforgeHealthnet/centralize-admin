// HQ verification inbox (/api/verification/inbox): one queue of product
// verification cases (Karryam riders, drivers, truck providers, vendors,
// fleet companies) mirrored from product reads, and the HQ decisions taken
// on them. Product receipts confirm each submitted decision.

import api from "@/lib/api";
import { toProductApiError } from "@/lib/products.service";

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
}

export interface InboxSyncSummary {
  product_id: string;
  observed: number;
  inserted: number;
  updated: number;
  skipped: number;
  observed_at: string;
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
  status?: string;
  cursor?: string;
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
  list: (q: InboxListQuery) => call<{ items: InboxCase[]; next_cursor: string | null }>(() => api.get(`${BASE}/cases`, { params: { ...q, limit: 50 } })),
  get: (id: string) => call<{ case: InboxCase; decisions: InboxDecision[] }>(() => api.get(`${BASE}/cases/${id}`)),
  sync: (productId: string, scope?: Partial<InboxScope>) => call<InboxSyncSummary>(() => api.post(`${BASE}/sync`, { product_id: productId, ...(scope ? { scope } : {}), window_days: 90 })),
  decide: (id: string, body: { expected_version: number | null; action: InboxAction; reason_code: string; note: string; params?: Record<string, string> }) =>
    call<{ decision: InboxDecision; action_request: ActionRequest | null }>(() => api.post(`${BASE}/cases/${id}/decisions`, body)),
  readback: (decisionId: string) => call<{ decision: InboxDecision }>(() => api.post(`${BASE}/decisions/${decisionId}/readback`)),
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
