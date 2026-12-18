"use strict";

// Bridge credential renewal status (HQ <-> CF Meet Admin Bridge credential
// rotation protocol v1, docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md).
//
// The two root rotation agents write status/hq.json and status/cfmeet.json in
// /var/lib/cfmeet-bridge-rotation/status, bind-mounted READ-ONLY into
// cfmeet-admin (CFMEET_BRIDGE_RENEWAL_STATUS_DIR). The files hold no secrets:
// key ids, certificate fingerprints, dates and states. Everything read is
// re-validated here and reduced to bounded, enumerated fields before it
// reaches a report, /health/ready or a metric label.

const fs = require("node:fs");
const path = require("node:path");

const SIDES = Object.freeze(["hq", "cfmeet"]);
const NAMES = Object.freeze(["server-cert", "client-cert", "hmac", "staff-key", "intermediate-ca", "root-ca", "policy-key"]);
const STATES = Object.freeze(["OK", "DUE", "ROTATING", "FAILED"]);
const RESULTS = /^[A-Z][A-Z0-9_.-]{0,39}$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_CREDENTIALS = 32;
const STALE_SECONDS = 3 * 86400; // both agents run daily
const BANDS = [7, 30, 60, 90];
const DAY_MS = 86400000;

function isoOrNull(v) {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function bandOf(daysLeft) {
  if (!Number.isInteger(daysLeft)) return null;
  return BANDS.find((b) => daysLeft <= b) || null;
}

function sanitizeCredential(c, nowMs) {
  if (!c || typeof c !== "object" || !NAMES.includes(c.name)) return null;
  const notAfter = isoOrNull(c.not_after);
  const daysLeft = notAfter ? Math.floor((Date.parse(notAfter) - nowMs) / DAY_MS) : (Number.isInteger(c.days_left) ? c.days_left : null);
  const last = c.last_rotation && typeof c.last_rotation === "object" ? c.last_rotation : null;
  return {
    name: c.name,
    key_id: typeof c.key_id === "string" && KEY_ID.test(c.key_id) ? c.key_id : null,
    not_after: notAfter,
    days_left: daysLeft,
    band: bandOf(daysLeft),
    next_rotation_due: isoOrNull(c.next_rotation_due),
    state: STATES.includes(c.state) ? c.state : "UNKNOWN",
    last_rotation: last ? { at: isoOrNull(last.at), result: typeof last.result === "string" && RESULTS.test(last.result) ? last.result : null } : null,
  };
}

function worst(states) {
  for (const s of ["FAILED", "UNKNOWN", "STALE", "ROTATING", "DUE"]) if (states.includes(s)) return s;
  return states.length ? "OK" : "UNKNOWN";
}

/**
 * dir: the read-only status directory, or null (renewal status not mounted).
 */
function createCredentialRenewal({ dir = null, now = Date.now, readFile = (f) => fs.readFileSync(f) } = {}) {
  function readSide(side) {
    const nowMs = now();
    let raw;
    try { raw = readFile(path.join(dir, side + ".json")); } catch (err) {
      return { side, status: err && err.code === "ENOENT" ? "MISSING" : "UNREADABLE", checked_at: null, credentials: [] };
    }
    if (!raw || raw.length > MAX_FILE_BYTES) return { side, status: "INVALID", checked_at: null, credentials: [] };
    let doc;
    try { doc = JSON.parse(raw.toString("utf8")); } catch { return { side, status: "INVALID", checked_at: null, credentials: [] }; }
    if (!doc || typeof doc !== "object" || doc.v !== 1 || doc.side !== side || !Array.isArray(doc.credentials)) return { side, status: "INVALID", checked_at: null, credentials: [] };
    const checkedAt = isoOrNull(doc.checked_at);
    const stale = !checkedAt || nowMs - Date.parse(checkedAt) > STALE_SECONDS * 1000;
    const credentials = doc.credentials.slice(0, MAX_CREDENTIALS).map((c) => sanitizeCredential(c, nowMs)).filter(Boolean);
    const alerts = Array.isArray(doc.alerts) ? doc.alerts.slice(0, 32).map((a) => (a && typeof a.code === "string" && /^[A-Z0-9_]{1,64}$/.test(a.code) ? a.code : null)).filter(Boolean) : [];
    return { side, status: stale ? "STALE" : "OK", checked_at: checkedAt, age_seconds: checkedAt ? Math.max(0, Math.floor((nowMs - Date.parse(checkedAt)) / 1000)) : null, credentials, alerts: [...new Set(alerts)] };
  }

  /** Full section for the connector_health report. */
  function read() {
    if (!dir) return { configured: false, state: "NOT_CONFIGURED", sides: [], credentials: [] };
    const sides = SIDES.map(readSide);
    const credentials = [];
    for (const s of sides) for (const c of s.credentials) credentials.push({ side: s.side, ...c });
    const states = [...credentials.map((c) => c.state), ...sides.map((s) => (s.status === "OK" ? null : s.status === "STALE" ? "STALE" : "UNKNOWN")).filter(Boolean)];
    const days = credentials.map((c) => c.days_left).filter(Number.isInteger);
    return {
      configured: true,
      state: worst(states),
      min_days_left: days.length ? Math.min(...days) : null,
      sides: sides.map(({ side, status, checked_at, age_seconds = null, alerts = [] }) => ({ side, status, checked_at, age_seconds, alerts })),
      credentials,
    };
  }

  /** Small summary for /health/ready (never affects readiness). */
  function summary() {
    const r = read();
    return { state: r.state, min_days_left: r.min_days_left === undefined ? null : r.min_days_left };
  }

  return Object.freeze({ read, summary, configured: Boolean(dir) });
}

module.exports = { createCredentialRenewal, sanitizeCredential, bandOf, NAMES, STATES, STALE_SECONDS };
