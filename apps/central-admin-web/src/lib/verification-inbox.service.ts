// HQ verification inbox (/api/verification/inbox): one queue of product
// verification cases (Karryam riders, drivers, truck providers, vendors,
// fleet companies) mirrored from product reads, and the HQ decisions taken
// on them. APPROVE and SUSPEND need a second reviewer through
// /api/product-action-requests; the requester then executes once.

import api from "@/lib/api";
import { toProductApiError } from "@/lib/products.service";

export type InboxAction = "APPROVE" | "REJECT" | "REQUEST_MORE_INFO" | "SUSPEND";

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
  subject_id: string | null;
  organization_id: string | null;
  case_kind: string;
  case_reference: string;
  status: string;
  source_version: number | null;
  reason_code: string | null;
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
  decide: (id: string, body: { action: InboxAction; reason_code: string; note: string; params?: Record<string, string> }) =>
    call<{ decision: InboxDecision; action_request: ActionRequest | null }>(() => api.post(`${BASE}/cases/${id}/decisions`, body)),
  execute: (decisionId: string) => call<{ decision: InboxDecision }>(() => api.post(`${BASE}/decisions/${decisionId}/execute`)),
  readback: (decisionId: string) => call<{ decision: InboxDecision }>(() => api.post(`${BASE}/decisions/${decisionId}/readback`)),
  request: (id: string) => call<ActionRequest>(() => api.get(`/api/product-action-requests/${id}`)),
  approveRequest: (id: string, note: string) => call<ActionRequest>(() => api.post(`/api/product-action-requests/${id}/approve`, { note })),
  rejectRequest: (id: string, note: string) => call<ActionRequest>(() => api.post(`/api/product-action-requests/${id}/reject`, { note })),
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
};

/** Reason codes offered per action (the owner accepts any upper-case code). */
export const ACTION_REASONS: Record<InboxAction, string[]> = {
  APPROVE: ["DOCUMENTS_VERIFIED", "IDENTITY_CONFIRMED", "VEHICLE_CONFIRMED"],
  REJECT: ["DOCUMENT_INVALID", "DOCUMENT_EXPIRED", "IDENTITY_MISMATCH", "VEHICLE_NOT_ELIGIBLE", "DUPLICATE_ACCOUNT", "POLICY_VIOLATION"],
  REQUEST_MORE_INFO: ["DOCUMENT_UNREADABLE", "DOCUMENT_MISSING", "PHOTO_UNCLEAR", "DETAILS_MISMATCH"],
  SUSPEND: ["POLICY_VIOLATION", "SAFETY_CONCERN", "FRAUD_SUSPECTED", "DOCUMENT_EXPIRED"],
};

/** Case statuses where a decision can still change the outcome. */
const OPEN_STATUSES = new Set(["SUBMITTED", "PENDING", "PENDING_REVIEW", "IN_PROGRESS", "IN_REVIEW", "UNDER_REVIEW", "OPEN", "MORE_INFO_REQUIRED", "MORE_INFO_REQUESTED", "REOPENED", "RESUBMITTED"]);
const ACTIVE_STATUSES = new Set(["APPROVED", "VERIFIED", "ELIGIBLE", "ACTIVE"]);

export function actionsForStatus(status: string): InboxAction[] {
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

export const humanize = (code: string) => code.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
