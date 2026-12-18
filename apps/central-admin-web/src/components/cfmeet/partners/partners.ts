// CF Meet Partner Portal controls (cfmeet ADR 0075, Admin Bridge contract
// 2.2.0). Reads are collections of `cfmeet.partners.read`; commands are
// `cfmeet.<bridge command>`:
//
//   partners.account.state.change   R3, TWO_PERSON  suspend / restore / close
//   partners.account.sign-out       R2              end every session
//   partners.ticket.reply           R2              reply or staff-only internal note
//   partners.ticket.state.change    R2
//   partners.status-incident.record R2              public status page (purpose ops-incident)
//   partners.status-incident.update R2
//   partners.changelog.publish      R2              immutable entries
//
// Privacy: partner accounts carry a masked address only (never the address,
// a password or a session). Ticket subjects and messages are free text the
// partner or staff wrote (PERSONAL); internal notes are never shown to the
// partner. Nothing here is cached beyond the query cache.

import type { CfMeetScope } from "../catalog";
import type { CfMeetActionDef } from "../CfMeetCommands";
import type { CommandScope, ResourceDetailQuery } from "@/types/products.types";

export const PARTNERS_READ = "cfmeet.partners.read";

export const PARTNER_COLLECTIONS = {
  accounts: "partners.accounts.search",
  account: "partners.accounts.read",
  securityEvents: "partners.account-security-events.list",
  signUps: "partners.sign-ups.list",
  tickets: "partners.tickets.list",
  ticket: "partners.tickets.read",
} as const;

/** Every partner read accepts support-review (tickets accept nothing else). */
export const PARTNER_PURPOSE = "support-review";

// ── Wire shapes (pinned schemas Partner*) ─────────────────────────

export interface PartnerAccount {
  account_id: string;
  /** "a***@e***.com" or "***": never the address. */
  email_masked: string;
  company_name: string;
  country: string | null;
  /** ACTIVE, SUSPENDED, CLOSED. */
  state: string;
  workspaces: number;
  active_sessions: number;
  created_at: string;
  last_sign_in_at: string | null;
  /** The state change command's expected_version. */
  version: number;
}

export interface PartnerSecurityEvent {
  event_id: string;
  event_type: string;
  occurred_at: string;
}

export interface PartnerTicket {
  ticket_id: string;
  number: string;
  workspace_id: string;
  /** Partner-authored free text. */
  subject: string;
  category: string;
  /** LOW, NORMAL, HIGH, URGENT. */
  priority: string;
  /** OPEN, WAITING_ON_PARTNER, WAITING_ON_CF_MEET, RESOLVED, CLOSED. */
  state: string;
  project_id: string | null;
  environment_id: string | null;
  request_ref: string | null;
  opened_by_kind: string;
  opened_by_ref: string;
  created_at: string;
  updated_at: string;
  last_message_at: string;
  resolved_at: string | null;
  closed_at: string | null;
  /** Reply and state change expected_version. */
  version: number;
}

export interface PartnerTicketMessage {
  message_id: string;
  author_kind: string;
  /** partner:<account id>, user:<id>, hq:<staff>, operator:<name>. */
  author_ref: string;
  text: string;
  /** Staff-only: never shown to the partner. */
  internal_note: boolean;
  created_at: string;
}

export interface PartnerTicketDetail extends PartnerTicket {
  /** The latest 100 messages, oldest first. */
  messages: PartnerTicketMessage[];
  messages_truncated: boolean;
}

export interface Page<T> {
  items: T[];
}

// ── Labels ────────────────────────────────────────────────────────

export const ACCOUNT_STATES = ["ACTIVE", "SUSPENDED", "CLOSED"] as const;
export const TICKET_STATES = ["OPEN", "WAITING_ON_PARTNER", "WAITING_ON_CF_MEET", "RESOLVED", "CLOSED"] as const;
export const TICKET_PRIORITIES = ["URGENT", "HIGH", "NORMAL", "LOW"] as const;

export const STATE_LABEL: Record<string, string> = {
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  CLOSED: "Closed",
  OPEN: "Open",
  WAITING_ON_PARTNER: "Waiting on partner",
  WAITING_ON_CF_MEET: "Waiting on CF Meet",
  RESOLVED: "Resolved",
  URGENT: "Urgent",
  HIGH: "High",
  NORMAL: "Normal",
  LOW: "Low",
};

/** Open tickets first, then by priority, then the most recent message. */
export function ticketOrder(a: PartnerTicket, b: PartnerTicket): number {
  const open = (t: PartnerTicket) => (t.state === "RESOLVED" || t.state === "CLOSED" ? 1 : 0);
  const prio = (t: PartnerTicket) => TICKET_PRIORITIES.indexOf(t.priority as (typeof TICKET_PRIORITIES)[number]);
  return open(a) - open(b) || prio(a) - prio(b) || Date.parse(b.last_message_at) - Date.parse(a.last_message_at);
}

/** Who wrote a message, without exposing more than CF Meet relayed. */
export function authorLabel(m: Pick<PartnerTicketMessage, "author_kind" | "author_ref">, staffId: string | null): string {
  if (staffId && m.author_ref === `hq:${staffId}`) return "You (HQ)";
  if (m.author_ref.startsWith("hq:")) return `HQ staff ${m.author_ref.slice(3)}`;
  if (m.author_ref.startsWith("operator:")) return `CF Meet operator ${m.author_ref.slice(9)}`;
  if (m.author_ref.startsWith("partner:")) return "Partner";
  if (m.author_ref.startsWith("user:")) return "Partner team member";
  return m.author_kind;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The search the Bridge accepts (1-128 letters, digits, space and `._@:-`). */
export const SEARCH = /^[\p{L}\p{N} ._@:-]{1,128}$/u;

// ── Commands ──────────────────────────────────────────────────────

export const ACCOUNT_STATE_COMMAND = "partners.account.state.change";
export const ACCOUNT_SIGN_OUT_COMMAND = "partners.account.sign-out";
export const TICKET_REPLY_COMMAND = "partners.ticket.reply";
export const TICKET_STATE_COMMAND = "partners.ticket.state.change";
export const STATUS_RECORD_COMMAND = "partners.status-incident.record";
export const STATUS_UPDATE_COMMAND = "partners.status-incident.update";
export const CHANGELOG_COMMAND = "partners.changelog.publish";

export const PARTNER_COMMANDS = [ACCOUNT_STATE_COMMAND, ACCOUNT_SIGN_OUT_COMMAND, TICKET_REPLY_COMMAND, TICKET_STATE_COMMAND, STATUS_RECORD_COMMAND, STATUS_UPDATE_COMMAND, CHANGELOG_COMMAND] as const;

const ACCOUNT_REASONS = ["ABUSE_CONFIRMED", "FRAUD_SUSPECTED", "SECURITY_CONCERN", "TERMS_VIOLATION", "PARTNER_REQUEST"] as const;

export const ACCOUNT_STATE_ACTIONS: readonly (CfMeetActionDef & { state: string })[] = [
  { id: "suspend", command: ACCOUNT_STATE_COMMAND, label: "Suspend account", state: "SUSPENDED", fields: { state: "SUSPENDED" }, reasons: ACCOUNT_REASONS, destructive: true },
  { id: "restore", command: ACCOUNT_STATE_COMMAND, label: "Restore account", state: "ACTIVE", fields: { state: "ACTIVE" }, reasons: ["REVIEW_COMPLETED", "APPEAL_UPHELD", "ACTION_IN_ERROR"] },
  { id: "close", command: ACCOUNT_STATE_COMMAND, label: "Close account", state: "CLOSED", fields: { state: "CLOSED" }, reasons: ["PARTNER_REQUEST", "TERMS_VIOLATION", "FRAUD_CONFIRMED"], destructive: true },
];

/** State actions that change the account's current state (a closed account offers none). */
export function accountActionsFor(state: string): (CfMeetActionDef & { state: string })[] {
  if (state === "CLOSED") return [];
  return ACCOUNT_STATE_ACTIONS.filter((a) => a.state !== state);
}

export const SIGN_OUT_ACTION: CfMeetActionDef = {
  id: "sign-out", command: ACCOUNT_SIGN_OUT_COMMAND, label: "Sign out everywhere", fields: {}, unversioned: true,
  reasons: ["ACCOUNT_COMPROMISE_SUSPECTED", "PARTNER_REQUEST", "SECURITY_CONCERN"], destructive: true,
};

export const TICKET_REPLY_ACTION: CfMeetActionDef = {
  id: "reply", command: TICKET_REPLY_COMMAND, label: "Send reply", fields: {}, reasons: ["PARTNER_SUPPORT_REPLY"], reasonHidden: true, noNote: true,
  inputs: [
    { kind: "textarea", name: "text", label: "Message", required: true, maxLength: 10000, hint: "Line breaks are kept" },
    { kind: "checkbox", name: "internal_note", label: "Internal note (staff only, never shown to the partner)" },
  ],
};

export const TICKET_STATE_ACTIONS: readonly (CfMeetActionDef & { state: string })[] = [
  { id: "waiting-partner", command: TICKET_STATE_COMMAND, label: "Wait on partner", state: "WAITING_ON_PARTNER", fields: { state: "WAITING_ON_PARTNER" }, reasons: ["AWAITING_PARTNER_INFO"] },
  { id: "waiting-cfmeet", command: TICKET_STATE_COMMAND, label: "Wait on CF Meet", state: "WAITING_ON_CF_MEET", fields: { state: "WAITING_ON_CF_MEET" }, reasons: ["ESCALATED_INTERNALLY", "INVESTIGATING"] },
  { id: "resolve", command: TICKET_STATE_COMMAND, label: "Resolve", state: "RESOLVED", fields: { state: "RESOLVED" }, reasons: ["ISSUE_RESOLVED", "WORKAROUND_PROVIDED", "NOT_REPRODUCIBLE"] },
  { id: "close", command: TICKET_STATE_COMMAND, label: "Close", state: "CLOSED", fields: { state: "CLOSED" }, reasons: ["ISSUE_RESOLVED", "NO_RESPONSE", "DUPLICATE"], destructive: true },
  { id: "reopen", command: TICKET_STATE_COMMAND, label: "Reopen", state: "OPEN", fields: { state: "OPEN" }, reasons: ["ISSUE_RECURRED", "ACTION_IN_ERROR"] },
];

export function ticketActionsFor(state: string): (CfMeetActionDef & { state: string })[] {
  return TICKET_STATE_ACTIONS.filter((a) => a.state !== state);
}

const INCIDENT_IMPACTS = ["DEGRADED", "OUTAGE"] as const;
const INCIDENT_STATUSES = ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"] as const;

export const STATUS_RECORD_ACTION: CfMeetActionDef = {
  id: "record", command: STATUS_RECORD_COMMAND, label: "Record incident", fields: {}, unversioned: true, reasons: ["STATUS_INCIDENT"], reasonHidden: true,
  inputs: [
    { kind: "text", name: "title", label: "Title (public)", required: true, maxLength: 200 },
    { kind: "select", name: "impact", label: "Impact", required: true, options: INCIDENT_IMPACTS },
    { kind: "select", name: "status", label: "Status", options: INCIDENT_STATUSES },
    { kind: "list", name: "components", label: "Components", maxItems: 16, itemMaxLength: 32, hint: "Comma-separated, e.g. api, webhooks" },
    { kind: "text", name: "reference", label: "Internal reference", maxLength: 64 },
    { kind: "datetime", name: "started_at", label: "Started at", hint: "Leave empty for now" },
  ],
};

export const STATUS_UPDATE_ACTION: CfMeetActionDef = {
  id: "update", command: STATUS_UPDATE_COMMAND, label: "Update incident", fields: {}, reasons: ["STATUS_INCIDENT"], reasonHidden: true,
  inputs: [
    { kind: "select", name: "status", label: "Status", options: INCIDENT_STATUSES },
    { kind: "select", name: "impact", label: "Impact", options: INCIDENT_IMPACTS },
    { kind: "text", name: "title", label: "New title (public)", maxLength: 200 },
    { kind: "list", name: "components", label: "Components", maxItems: 16, itemMaxLength: 32, hint: "Comma-separated; replaces the list" },
    { kind: "text", name: "reference", label: "Internal reference", maxLength: 64 },
  ],
};

export const CHANGELOG_ACTION: CfMeetActionDef = {
  id: "publish", command: CHANGELOG_COMMAND, label: "Publish entry", fields: {}, unversioned: true, reasons: ["CHANGELOG_ENTRY"], reasonHidden: true,
  inputs: [
    { kind: "select", name: "kind", label: "Kind", required: true, options: ["FEATURE", "CHANGE", "DEPRECATION", "FIX"] },
    { kind: "text", name: "title", label: "Title (public)", required: true, maxLength: 200 },
    { kind: "textarea", name: "text", label: "Text (public)", required: true, maxLength: 20000, hint: "Entries are immutable once published" },
    { kind: "datetime", name: "published_at", label: "Publish at", hint: "Leave empty for now" },
  ],
};

export const TARGET = {
  account: "cfmeet.partner_account",
  ticket: "cfmeet.support_ticket",
  incident: "cfmeet.status_incident",
  changelog: "cfmeet.changelog_entry",
} as const;

/** Target id of a command without a path parameter (record, publish). */
export const NEW_RECORD = "new";

// ── Scope ─────────────────────────────────────────────────────────

export function readQueryOf(scope: CfMeetScope): ResourceDetailQuery {
  return { market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant, purpose: PARTNER_PURPOSE };
}

export function commandScopeOf(scope: CfMeetScope): CommandScope {
  return { market: [scope.market], organization: [scope.organization], zone: [scope.zone], tenant: [scope.tenant] };
}

export const scopeComplete = (scope: CfMeetScope) => !!(scope.market && scope.organization && scope.zone && scope.tenant);
