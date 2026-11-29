// CF Meet channel verification and moderation (cfmeet ADR 0072, Admin Bridge
// contract 2.1.0). Reads are collections of `cfmeet.messaging.read`; the five
// commands are R3 and TWO_PERSON, so every one goes through propose -> a
// different staff member approves -> the requester runs the same command.
//
// Privacy: CF Meet shares handles, codes, states, counts and times only:
// never a channel's name, description or posts, a report's note, a reporter
// or a follower.

import type { CfMeetScope } from "../catalog";
import type { CommandScope, ResourceDetailQuery } from "@/types/products.types";

export const MESSAGING_READ = "cfmeet.messaging.read";

export const CHANNEL_COLLECTIONS = {
  verifications: "messaging.channel-verifications.list",
  reports: "messaging.channel-reports.list",
  channel: "messaging.channels.read",
  actions: "messaging.channel-actions.list",
} as const;

/** The purposes the Bridge accepts: verification reads take either, reports only abuse-review. */
export const VERIFICATION_PURPOSE = "verification-review";
export const ABUSE_PURPOSE = "abuse-review";
export type ChannelPurpose = typeof VERIFICATION_PURPOSE | typeof ABUSE_PURPOSE;

/** A verification reviewer reads channels for verification; everyone else for abuse review. */
export function defaultPurpose(role: string | null | undefined): ChannelPurpose {
  return role === "cfmeet.verification.reviewer" ? VERIFICATION_PURPOSE : ABUSE_PURPOSE;
}

// ── Wire shapes (pinned schemas MessagingChannel*) ────────────────

export interface ChannelVerification {
  application_id: string;
  tenant_id: string;
  application_scope_id: string;
  environment_id: string;
  channel_id: string;
  basis: string;
  /** PENDING, APPROVED, REJECTED, REVOKED. */
  state: string;
  decision_reason: string | null;
  decided_at: string | null;
  created_at: string;
  /** The decide command's expected_version. */
  version: number;
  channel_exists: boolean;
  handle: string | null;
  category: string | null;
  country: string | null;
  language: string | null;
  follower_count: number;
  post_count: number;
  channel_created_at: string | null;
}

export interface ChannelReport {
  report_id: string;
  tenant_id: string;
  application_id: string;
  environment_id: string;
  channel_id: string;
  post_id: string | null;
  category: string;
  /** OPEN, ACTIONED, DISMISSED. */
  status: string;
  resolution: string | null;
  resolved_at: string | null;
  created_at: string;
  /** The resolve command's expected_version. */
  version: number;
}

export interface Channel {
  channel_id: string;
  tenant_id: string;
  application_id: string;
  environment_id: string;
  handle: string | null;
  category: string | null;
  country: string | null;
  language: string | null;
  visibility: string;
  /** ACTIVE, RESTRICTED, SUSPENDED, BANNED. */
  moderation_state: string;
  moderation_reason: string | null;
  moderation_changed_at: string | null;
  verified: boolean;
  verified_at: string | null;
  follower_count: number;
  post_count: number;
  open_reports: number;
  created_at: string;
  /** expected_version of revoke, moderate and post takedown. */
  version: number;
}

export interface ChannelAction {
  action_id: string;
  channel_id: string;
  post_id: string | null;
  report_id: string | null;
  verification_id: string | null;
  action: string;
  resulting_state: string | null;
  reason: string;
  created_at: string;
}

export interface Page<T> {
  items: T[];
}

// ── Labels ────────────────────────────────────────────────────────

export const VERIFICATION_STATES = ["PENDING", "APPROVED", "REJECTED", "REVOKED"] as const;
export const REPORT_STATES = ["OPEN", "ACTIONED", "DISMISSED"] as const;
export const MODERATION_STATES = ["ACTIVE", "RESTRICTED", "SUSPENDED", "BANNED"] as const;

export const STATE_LABEL: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Verified",
  REJECTED: "Rejected",
  REVOKED: "Revoked",
  OPEN: "Open",
  ACTIONED: "Actioned",
  DISMISSED: "Dismissed",
  ACTIVE: "Active",
  RESTRICTED: "Restricted",
  SUSPENDED: "Suspended",
  BANNED: "Banned",
};

export const ACTION_LABEL: Record<string, string> = {
  VERIFY: "Verified",
  REJECT_VERIFICATION: "Verification rejected",
  REVOKE_VERIFICATION: "Verification revoked",
  RESTRICT: "Restricted",
  SUSPEND: "Suspended",
  BAN: "Banned",
  REINSTATE: "Restored",
  TAKEDOWN: "Post taken down",
  RESOLVE_REPORT: "Report resolved",
};

/** "NOTABLE_PUBLIC_FIGURE" -> "Notable public figure". */
export function codeLabel(code: string | null | undefined): string {
  if (!code) return "—";
  const text = code.toLowerCase().replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ── Commands ──────────────────────────────────────────────────────

/** One action HQ can take. The server decides; `appliesTo` only hides actions that cannot apply. */
export interface ChannelActionDef {
  id: string;
  /** Bridge command id; the HQ capability is `cfmeet.<command>`. */
  command: string;
  label: string;
  /** Fixed body fields besides operation_id, reason_code, expected_version and note. */
  fields: Record<string, string>;
  /** Reason codes (UPPER_SNAKE, 3-48 characters). */
  reasons: readonly string[];
  destructive?: boolean;
}

const MODERATION_REASONS = ["SPAM", "HARASSMENT", "HATE_SPEECH", "VIOLENT_CONTENT", "SEXUAL_CONTENT", "IMPERSONATION", "MISINFORMATION", "ILLEGAL_CONTENT", "POLICY_VIOLATION"] as const;

export const DECIDE_COMMAND = "messaging.channel-verification.decide";
export const REVOKE_COMMAND = "messaging.channel-verification.revoke";
export const MODERATE_COMMAND = "messaging.channel.moderate";
export const TAKEDOWN_COMMAND = "messaging.channel-post.takedown";
export const RESOLVE_COMMAND = "messaging.channel-report.resolve";

export const VERIFICATION_ACTIONS: readonly ChannelActionDef[] = [
  { id: "approve", command: DECIDE_COMMAND, label: "Approve verification", fields: { decision: "APPROVE" }, reasons: ["ELIGIBILITY_CONFIRMED", "IDENTITY_CONFIRMED", "NOTABLE_PUBLIC_INTEREST"] },
  { id: "reject", command: DECIDE_COMMAND, label: "Reject verification", fields: { decision: "REJECT" }, reasons: ["ELIGIBILITY_NOT_MET", "IDENTITY_NOT_CONFIRMED", "IMPERSONATION_RISK", "INSUFFICIENT_EVIDENCE", "POLICY_VIOLATION"], destructive: true },
];

export const REVOKE_ACTION: ChannelActionDef = {
  id: "revoke", command: REVOKE_COMMAND, label: "Revoke verification", fields: {}, reasons: ["ELIGIBILITY_LAPSED", "IMPERSONATION", "POLICY_VIOLATION", "OWNER_REQUEST"], destructive: true,
};

export const MODERATION_ACTIONS: readonly (ChannelActionDef & { state: string })[] = [
  { id: "restrict", command: MODERATE_COMMAND, label: "Restrict", state: "RESTRICTED", fields: { state: "RESTRICTED" }, reasons: MODERATION_REASONS, destructive: true },
  { id: "suspend", command: MODERATE_COMMAND, label: "Suspend", state: "SUSPENDED", fields: { state: "SUSPENDED" }, reasons: MODERATION_REASONS, destructive: true },
  { id: "ban", command: MODERATE_COMMAND, label: "Ban", state: "BANNED", fields: { state: "BANNED" }, reasons: MODERATION_REASONS, destructive: true },
  { id: "restore", command: MODERATE_COMMAND, label: "Restore", state: "ACTIVE", fields: { state: "ACTIVE" }, reasons: ["APPEAL_UPHELD", "REVIEW_COMPLETED", "ACTION_IN_ERROR"] },
];

export const TAKEDOWN_ACTION: ChannelActionDef = {
  id: "takedown", command: TAKEDOWN_COMMAND, label: "Take down post", fields: {}, reasons: MODERATION_REASONS, destructive: true,
};

export const REPORT_ACTIONS: readonly ChannelActionDef[] = [
  { id: "actioned", command: RESOLVE_COMMAND, label: "Resolve as actioned", fields: { resolution: "ACTIONED" }, reasons: ["CONTENT_REMOVED", "CHANNEL_MODERATED", "POLICY_VIOLATION"] },
  { id: "dismiss", command: RESOLVE_COMMAND, label: "Dismiss report", fields: { resolution: "DISMISSED" }, reasons: ["NO_VIOLATION", "DUPLICATE_REPORT", "INSUFFICIENT_EVIDENCE"] },
];

/** Moderation actions that change the channel's current state. */
export function moderationActionsFor(state: string): (ChannelActionDef & { state: string })[] {
  return MODERATION_ACTIONS.filter((a) => a.state !== state);
}

export const TARGET = {
  verification: "cfmeet.channel_verification",
  channel: "cfmeet.channel",
  post: "cfmeet.channel_post",
  report: "cfmeet.channel_report",
} as const;

/** The post takedown target: "<channel_id>:<post_id>" (CF Meet Admin splits it into the two path parameters). */
export const postTargetId = (channelId: string, postId: string) => `${channelId}:${postId}`;

// ── Scope ─────────────────────────────────────────────────────────

export function readQueryOf(scope: CfMeetScope, purpose: ChannelPurpose): ResourceDetailQuery {
  return { market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant, purpose };
}

export function commandScopeOf(scope: CfMeetScope): CommandScope {
  return { market: [scope.market], organization: [scope.organization], zone: [scope.zone], tenant: [scope.tenant] };
}

export const scopeComplete = (scope: CfMeetScope) => !!(scope.market && scope.organization && scope.zone && scope.tenant);
