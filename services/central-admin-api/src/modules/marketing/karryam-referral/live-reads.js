"use strict";

// Live Karryam referral reads (through PIC and Karryam Admin) joined with
// HQ's own campaign text.
//
// Karryam discloses codes, UTC times, counters and content digests only
// (owner resources campaigns / campaign-leaderboards / programmes). HQ owns
// the text: a live campaign is matched to the HQ revision whose Karryam
// content digest equals the disclosed one, and the live terms to the HQ terms
// record with the same SHA-256.

const { karryamContentDigest } = require("./campaign-content");

const READ_CAPABILITY = "karryam.referral.read";
const COLLECTIONS = Object.freeze({
  campaigns: { list: "referral.resources.campaigns.list", detail: "referral.resources.campaigns.detail" },
  leaderboards: { detail: "referral.resources.campaign-leaderboards.detail" },
  programmes: { detail: "referral.resources.programmes.detail" },
});
const PERFORMANCE_COUNTERS = Object.freeze([
  "budget_minor", "spent_minor", "remaining_minor", "referrals_attributed", "referrals_qualified", "rewards_count", "terms_acceptances",
  "live_config_version", "current_config_version", "terms_version", "leaderboard_size",
]);
const RULE_COUNTERS = Object.freeze([
  "referrer_bonus_minor", "customer_welcome_credit_minor", "first_booking_credit_minor", "driver_welcome_credit_minor", "driver_commission_bps",
  "driver_activation_jobs", "driver_window_days", "milestone5_credit_minor", "milestone10_bonus_minor",
]);

// The owner snapshot inside a protocol envelope: { result: { data: { items } } }.
function snapshotItems(json) {
  const data = json && json.result && json.result.data;
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data.items)) return data.items.filter((i) => i && typeof i === "object");
  return data.reference ? [data] : [];
}

function dims(item) {
  const out = {};
  for (const d of Array.isArray(item.dimensions) ? item.dimensions : []) {
    if (d && typeof d.name === "string") out[d.name] = typeof d.flag === "boolean" && (d.value === null || d.value === undefined) ? d.flag : d.value ?? null;
  }
  return out;
}

function counters(item) {
  const out = {};
  for (const c of Array.isArray(item.counters) ? item.counters : []) if (c && typeof c.name === "string") out[c.name] = Number.isFinite(c.value) ? c.value : null;
  return out;
}

// The owner discloses markets as "ALL" or names joined by "/" (dimension
// values cannot carry commas).
const marketsOf = (v) => (typeof v !== "string" ? null : v === "ALL" ? [] : v.split("/").filter(Boolean));
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => Object.prototype.hasOwnProperty.call(obj, k)).map((k) => [k, obj[k]]));
const flag = (v) => v === true || v === "true";

// One live campaign item in HQ's vocabulary (no text: that comes from HQ).
function campaignView(item) {
  const d = dims(item);
  const c = counters(item);
  return {
    code: item.reference, status: item.status ?? null, version: Number.isInteger(item.source_version) ? item.source_version : null,
    label: typeof item.label === "string" ? item.label : null,
    audience: d.audience ?? null, markets: marketsOf(d.markets), starts_at: d.starts_at ?? null, ends_at: d.ends_at ?? null,
    activated_at: d.activated_at ?? null, ended_at: d.ended_at ?? null, budget_exhausted_at: d.budget_exhausted_at ?? null,
    leaderboard: { metric: d.leaderboard_metric ?? null, visibility: d.leaderboard_visibility ?? null, size: c.leaderboard_size ?? null },
    requires_terms_acceptance: flag(d.requires_terms_acceptance),
    digests: { content_sha256: d.content_sha256 ?? null, draft_content_sha256: d.draft_content_sha256 ?? null, terms_sha256: d.terms_sha256 ?? null },
    performance: pick(c, PERFORMANCE_COUNTERS),
    rules: pick(c, RULE_COUNTERS),
    timeline: Array.isArray(item.timeline) ? item.timeline.map((t) => ({ type: t.type, at: t.at, reference: t.reference })) : [],
    updated_at: item.updated_at ?? null,
  };
}

/**
 * Finds which HQ revision a disclosed Karryam digest describes. revisions:
 * [{ revision, content }] newest first. termsVersion: the disclosed terms
 * version (every earlier one, and none, are tried too: the live
 * configuration may predate the latest terms).
 */
function matchRevision(code, digest, revisions, { termsVersion = null, requiresTerms } = {}) {
  if (!digest) return null;
  const versions = [null];
  for (let v = 1; Number.isInteger(termsVersion) && v <= Math.min(termsVersion, 50); v += 1) versions.push(v);
  for (const rev of revisions) {
    const flags = [...new Set([rev.content.requires_terms, requiresTerms].filter((x) => typeof x === "boolean"))];
    for (const tv of versions) {
      for (const rt of flags) {
        if (karryamContentDigest(code, rev.content, { termsVersion: tv, requiresTerms: rt }) === digest) return { revision: rev.revision, terms_version: tv };
      }
    }
  }
  return null;
}

/**
 * Joins one live campaign with HQ's records. revisions newest first,
 * terms: [{ revision, contentSha256, title }].
 */
function joinCampaign(live, { revisions = [], terms = [] } = {}) {
  const termsVersion = live.performance.terms_version;
  const opts = { termsVersion: Number.isInteger(termsVersion) ? termsVersion : null, requiresTerms: live.requires_terms_acceptance };
  const liveMatch = matchRevision(live.code, live.digests.content_sha256, revisions, opts);
  const draftMatch = live.digests.draft_content_sha256 === live.digests.content_sha256 ? liveMatch : matchRevision(live.code, live.digests.draft_content_sha256, revisions, opts);
  const termsMatch = live.digests.terms_sha256 ? terms.find((t) => t.contentSha256 === live.digests.terms_sha256) || null : null;
  const unverified = [];
  if (live.digests.content_sha256 && !liveMatch) unverified.push("LIVE_CONTENT_NOT_AUTHORED_BY_HQ");
  if (live.digests.draft_content_sha256 && !draftMatch) unverified.push("DRAFT_CONTENT_NOT_AUTHORED_BY_HQ");
  if (live.digests.terms_sha256 && !termsMatch) unverified.push("TERMS_NOT_AUTHORED_BY_HQ");
  return {
    live_revision: liveMatch ? liveMatch.revision : null,
    draft_revision: draftMatch ? draftMatch.revision : null,
    terms_revision: termsMatch ? termsMatch.revision : null,
    verified: unverified.length === 0,
    unverified,
  };
}

// "rank_01".."rank_50" = "<person id>:<metric value>".
function leaderboardView(item) {
  const d = dims(item);
  const c = counters(item);
  const entries = [];
  for (let rank = 1; rank <= 50; rank += 1) {
    const raw = d[`rank_${String(rank).padStart(2, "0")}`];
    if (typeof raw !== "string" || !raw) continue;
    const at = raw.lastIndexOf(":");
    const personId = at > 0 ? raw.slice(0, at) : raw;
    const value = at > 0 ? Number(raw.slice(at + 1)) : null;
    entries.push({ rank, person_id: personId, value: Number.isFinite(value) ? value : null, person_ref: `referral.resources.persons.detail/${personId}` });
  }
  return {
    code: item.reference, status: item.status ?? null, version: Number.isInteger(item.source_version) ? item.source_version : null,
    metric: d.metric ?? null, visibility: d.visibility ?? null, size: c.leaderboard_size ?? null, entries_total: c.entries ?? entries.length, entries,
  };
}

module.exports = { READ_CAPABILITY, COLLECTIONS, snapshotItems, campaignView, matchRevision, joinCampaign, leaderboardView, dims, counters };
