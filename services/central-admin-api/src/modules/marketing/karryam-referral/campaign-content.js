"use strict";

// Karryam referral campaign content (Karryam admin-bridge build plan C7).
//
// HQ Marketing authors the whole campaign here; Karryam's referral-service
// keeps the configuration but only discloses content digests to admin reads.
// This module:
//   - validates and normalizes the HQ content exactly like the Referral owner
//     (services/referral-service models/campaigns.go + shared/go/admincommand)
//     so a push is never refused for something HQ could have caught;
//   - encodes it into the compact command parameters Karryam accepts;
//   - reproduces Karryam's CampaignConfig.ContentDigest (Go json.Marshal of
//     the configuration with Version 0, SHA-256) so HQ can tell which of its
//     revisions is live, and TermsDigest (SHA-256 of the terms body).

const { createHash } = require("node:crypto");
const { canonicalize } = require("../../product-gateway/command-digest");

const CODE = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;
const MARKET = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ASSET = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const AUDIENCES = Object.freeze(["CUSTOMER", "DRIVER", "BOTH"]);
const METRICS = Object.freeze(["QUALIFIED_REFERRALS", "REWARD_KOBO"]);
const VISIBILITIES = Object.freeze(["PUBLIC", "HQ_ONLY"]);
const MAX_AMOUNT_KOBO = 100_000_000;
// ParamUint carries at most 12 digits (Karryam's own cap is higher).
const MAX_BUDGET_KOBO = 999_999_999_999;
const MAX_TERMS_BYTES = 6000;
const MAX_DAYS = 366;

// Rule key (HQ and command grammar), Go JSON field, inclusive range.
const RULES = Object.freeze([
  ["referrer_bonus", "referrer_bonus_kobo", 0, MAX_AMOUNT_KOBO],
  ["customer_welcome", "customer_welcome_credit_kobo", 0, MAX_AMOUNT_KOBO],
  ["first_booking", "first_booking_credit_kobo", 0, MAX_AMOUNT_KOBO],
  ["driver_welcome", "driver_welcome_credit_kobo", 0, MAX_AMOUNT_KOBO],
  ["driver_commission_bps", "driver_commission_bps", 0, 10_000],
  ["driver_activation_jobs", "driver_activation_jobs", 1, 100],
  ["driver_window_days", "driver_window_days", 1, 365],
  ["milestone5", "milestone5_credit_kobo", 0, MAX_AMOUNT_KOBO],
  ["milestone10", "milestone10_bonus_kobo", 0, MAX_AMOUNT_KOBO],
]);
// Optional single-line text fields and their byte limits (ParamText).
const TEXT_FIELDS = Object.freeze({ description: 512, headline: 120, body: 512, share_message: 280, prizes: 512 });

class ContentError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

const bytes = (s) => Buffer.byteLength(s, "utf8");

// Karryam ParamText: non-empty, trimmed, no control characters, byte bound.
function singleLine(value, field, max, { required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ContentError(field, `${field} is required`);
    return "";
  }
  if (typeof value !== "string") throw new ContentError(field, `${field} must be text`);
  if (value.trim() !== value) throw new ContentError(field, `${field} must not start or end with spaces`);
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new ContentError(field, `${field} must be a single line without control characters`);
  if (bytes(value) > max) throw new ContentError(field, `${field} must be at most ${max} bytes`);
  return value;
}

const marketKey = (value) => String(value).trim().replace(/\s+/g, "-").toLowerCase();

function normalizeMarkets(value) {
  if (value === undefined || value === null || value === "ALL") return [];
  if (!Array.isArray(value)) throw new ContentError("markets", "markets must be \"ALL\" or a list of market names");
  const out = [...new Set(value.map((m) => {
    if (typeof m !== "string") throw new ContentError("markets", "markets must be text");
    const key = marketKey(m);
    if (!MARKET.test(key)) throw new ContentError("markets", `market "${m}" is not a valid market name`);
    return key;
  }))].sort();
  if (out.length > 40) throw new ContentError("markets", "at most 40 markets");
  if (bytes(out.join(",")) > 400) throw new ContentError("markets", "the market list is too long");
  return out;
}

// RFC 3339 instant -> "YYYY-MM-DDTHH:MM:SSZ" (Karryam truncates to seconds, UTC).
function instant(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new ContentError(field, `${field} must be an RFC 3339 time`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new ContentError(field, `${field} must be an RFC 3339 time`);
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

function normalizeRules(value) {
  const input = value === undefined || value === null ? {} : value;
  if (typeof input !== "object" || Array.isArray(input)) throw new ContentError("rules", "rules must be an object");
  for (const key of Object.keys(input)) if (!RULES.some(([k]) => k === key)) throw new ContentError("rules", `unknown rule ${key}`);
  const out = {};
  for (const [key, , min, max] of RULES) {
    const v = input[key];
    if (v === undefined || v === null) { out[key] = null; continue; }
    if (!Number.isSafeInteger(v) || v < min || v > max) throw new ContentError("rules", `${key} must be a whole number from ${min} to ${max}`);
    out[key] = v;
  }
  return out;
}

function normalizeImages(value) {
  const input = value === undefined || value === null ? {} : value;
  if (typeof input !== "object" || Array.isArray(input)) throw new ContentError("images", "images must be an object");
  const assets = input.assets === undefined ? [] : input.assets;
  if (!Array.isArray(assets) || assets.length > 8 || assets.some((a) => typeof a !== "string" || !ASSET.test(a))) {
    throw new ContentError("images", "images.assets must be at most 8 media asset ids");
  }
  let url = null;
  if (input.url !== undefined && input.url !== null && input.url !== "") {
    let parsed;
    try { parsed = new URL(String(input.url)); } catch { throw new ContentError("images", "images.url must be an https URL"); }
    // Only URLs already in normalized form: Karryam stores Go's url.String().
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password || parsed.href !== input.url || input.url.includes(",")) {
      throw new ContentError("images", "images.url must be a normalized https URL without credentials or commas");
    }
    url = parsed.href;
  }
  const out = { assets: [...assets], url };
  if (bytes(encodeImages(out)) > 512) throw new ContentError("images", "images are too long");
  return out;
}

function normalizeLeaderboard(value) {
  const input = value === undefined || value === null ? {} : value;
  if (typeof input !== "object" || Array.isArray(input)) throw new ContentError("leaderboard", "leaderboard must be an object");
  const metric = input.metric === undefined ? "QUALIFIED_REFERRALS" : input.metric;
  const size = input.size === undefined ? 10 : input.size;
  const visibility = input.visibility === undefined ? "HQ_ONLY" : input.visibility;
  if (!METRICS.includes(metric)) throw new ContentError("leaderboard", "leaderboard.metric must be QUALIFIED_REFERRALS or REWARD_KOBO");
  if (!Number.isInteger(size) || size < 1 || size > 50) throw new ContentError("leaderboard", "leaderboard.size must be 1-50");
  if (!VISIBILITIES.includes(visibility)) throw new ContentError("leaderboard", "leaderboard.visibility must be PUBLIC or HQ_ONLY");
  return { metric, size, visibility };
}

/**
 * Validates and normalizes HQ campaign content. Returns a plain object with
 * a fixed key set (the immutable revision content).
 */
function normalizeContent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ContentError("content", "content must be an object");
  const known = new Set(["name", "audience", "markets", "starts_at", "ends_at", "budget_kobo", "rules", "images", "leaderboard", "requires_terms", ...Object.keys(TEXT_FIELDS)]);
  for (const key of Object.keys(input)) if (!known.has(key)) throw new ContentError(key, `unknown field ${key}`);
  const name = singleLine(input.name, "name", 120, { required: true });
  if (!AUDIENCES.includes(input.audience)) throw new ContentError("audience", "audience must be CUSTOMER, DRIVER or BOTH");
  const startsAt = instant(input.starts_at, "starts_at");
  const endsAt = instant(input.ends_at, "ends_at");
  const span = Date.parse(endsAt) - Date.parse(startsAt);
  if (span <= 0) throw new ContentError("ends_at", "ends_at must be after starts_at");
  if (span > MAX_DAYS * 86_400_000) throw new ContentError("ends_at", "a campaign can run at most 366 days");
  if (!Number.isSafeInteger(input.budget_kobo) || input.budget_kobo < 0 || input.budget_kobo > MAX_BUDGET_KOBO) {
    throw new ContentError("budget_kobo", `budget_kobo must be a whole number from 0 to ${MAX_BUDGET_KOBO}`);
  }
  if (input.requires_terms !== undefined && typeof input.requires_terms !== "boolean") throw new ContentError("requires_terms", "requires_terms must be true or false");
  const text = {};
  for (const [field, max] of Object.entries(TEXT_FIELDS)) text[field] = singleLine(input[field], field, max);
  return {
    name, description: text.description, audience: input.audience, markets: normalizeMarkets(input.markets),
    starts_at: startsAt, ends_at: endsAt, budget_kobo: input.budget_kobo, rules: normalizeRules(input.rules),
    headline: text.headline, body: text.body, images: normalizeImages(input.images), share_message: text.share_message,
    leaderboard: normalizeLeaderboard(input.leaderboard), prizes: text.prizes, requires_terms: input.requires_terms === true,
  };
}

function normalizeCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!CODE.test(code)) throw new ContentError("code", "code must be 3-40 upper-case letters, digits, '_' or '-'");
  return code;
}

// HQ fingerprint of one revision's content (canonical JSON, SHA-256).
const contentFingerprint = (content) => createHash("sha256").update(canonicalize(content)).digest("hex");

// ---------------------------------------------------------------- encoding

const encodeMarkets = (markets) => (markets.length ? markets.join(",") : "ALL");
const encodeRules = (rules) => RULES.map(([key]) => `${key}=${rules[key] === null ? "default" : rules[key]}`).join(";");
function encodeImages(images) {
  const parts = images.assets.map((a) => `asset:${a}`);
  if (images.url) parts.push(`url:${images.url}`);
  return parts.length ? parts.join(",") : "none";
}
const encodeLeaderboard = (lb) => `metric=${lb.metric};size=${lb.size};visibility=${lb.visibility}`;

/**
 * Command parameters for CREATE_CAMPAIGN_DRAFT (create) or
 * UPDATE_CAMPAIGN_DRAFT. Every structured field is always sent, so the
 * Karryam configuration equals this revision; empty optional text is
 * omitted (a command parameter cannot be empty).
 */
function configParams(content, { create }) {
  const params = {
    name: content.name,
    audience: content.audience,
    markets: encodeMarkets(content.markets),
    starts_at: content.starts_at,
    ends_at: content.ends_at,
    rules: encodeRules(content.rules),
    images: encodeImages(content.images),
    leaderboard: encodeLeaderboard(content.leaderboard),
    requires_terms: content.requires_terms ? "true" : "false",
  };
  for (const field of Object.keys(TEXT_FIELDS)) if (content[field]) params[field] = content[field];
  if (create) params.budget_kobo = String(content.budget_kobo);
  return params;
}

// Optional text Karryam already holds cannot be cleared by a command (an
// empty parameter is refused): list the fields this revision would clear.
function clearedFields(previous, next) {
  if (!previous) return [];
  return Object.keys(TEXT_FIELDS).filter((field) => previous[field] && !next[field]);
}

// ------------------------------------------------------------------ digests

// Go encoding/json escapes <, >, & and U+2028/U+2029 inside strings.
const GO_ESCAPED = new RegExp("[<>&" + String.fromCharCode(0x2028, 0x2029) + "]", "g");
const goJson = (value) => JSON.stringify(value).replace(GO_ESCAPED, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

/**
 * Karryam's CampaignConfig.ContentDigest for this content: field order of the
 * Go struct, Version 0, nil rules omitted, terms version as published.
 */
function karryamContentDigest(code, content, { termsVersion = null, requiresTerms = content.requires_terms } = {}) {
  const rules = {};
  for (const [key, goKey] of RULES) if (content.rules[key] !== null) rules[goKey] = content.rules[key];
  const config = {
    code, version: 0, name: content.name, description: content.description, audience: content.audience, markets: content.markets,
    starts_at: content.starts_at, ends_at: content.ends_at, rules, headline: content.headline, body: content.body,
    image_asset_ids: content.images.assets, image_url: content.images.url || "", share_message_template: content.share_message,
    leaderboard_metric: content.leaderboard.metric, leaderboard_size: content.leaderboard.size, leaderboard_prizes: content.prizes,
    leaderboard_visibility: content.leaderboard.visibility, requires_terms_acceptance: requiresTerms === true, terms_version: termsVersion,
  };
  return createHash("sha256").update(goJson(config)).digest("hex");
}

const termsDigest = (body) => createHash("sha256").update(Buffer.from(body, "utf8")).digest("hex");

// Karryam ParamTextBlock: trimmed, line breaks and tabs only, <= 6000 bytes.
const TERMS_FORBIDDEN = new RegExp("[\\u0000-\\u0008\\u000b-\\u001f\\u007f" + String.fromCharCode(0xfffd) + "]");
function normalizeTerms(input) {
  if (!input || typeof input !== "object") throw new ContentError("terms", "terms must be an object");
  const title = singleLine(input.title, "title", 160, { required: true });
  const body = typeof input.body === "string" ? input.body.replace(/\r\n?/g, "\n") : "";
  if (!body || body.trim() !== body) throw new ContentError("body", "body is required and must not start or end with whitespace");
  if (bytes(body) > MAX_TERMS_BYTES) throw new ContentError("body", `body must be at most ${MAX_TERMS_BYTES} bytes`);
  if (TERMS_FORBIDDEN.test(body)) throw new ContentError("body", "body may contain line breaks and tabs but no other control characters");
  if (input.requires_acceptance !== undefined && typeof input.requires_acceptance !== "boolean") throw new ContentError("requires_acceptance", "requires_acceptance must be true or false");
  const digest = termsDigest(body);
  if (input.content_sha256 !== undefined && input.content_sha256 !== digest) throw new ContentError("content_sha256", "content_sha256 does not match the body");
  return { title, body, content_sha256: digest, requires_acceptance: input.requires_acceptance === true };
}

module.exports = {
  ContentError, normalizeContent, normalizeCode, normalizeTerms, contentFingerprint, configParams, clearedFields,
  karryamContentDigest, termsDigest, encodeMarkets, encodeRules, encodeImages, encodeLeaderboard, goJson,
  RULES, TEXT_FIELDS, MAX_BUDGET_KOBO, MAX_TERMS_BYTES,
};
