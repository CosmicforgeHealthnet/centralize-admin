"use strict";

// HQ runtime switches. Every switch defaults to off; a missing or misspelled
// value never enables business access.

const { secretFrom } = require("../../shared/config/secret-file");

const on = (value) => String(value ?? "").trim().toLowerCase() === "true";

function loadHqConfig(env = process.env) {
  const declared = String(env.HQ_ENVIRONMENT || "").trim().toUpperCase();
  return Object.freeze({
    reads: on(env.HQ_READS), writes: on(env.HQ_WRITES), worker: on(env.HQ_WORKER), enforcement: on(env.HQ_ENFORCEMENT),
    // Optional e-mail copies of notices; the in-app notice never depends on it.
    noticeEmail: on(env.HQ_NOTICE_EMAIL),
    // Optional comma-separated entity IDs: only these companies are live.
    cohort: String(env.HQ_COHORT_ENTITIES || "").split(",").map((v) => v.trim()).filter(Boolean),
    environment: ["STAGING", "PRODUCTION"].includes(declared) ? declared : "STAGING",
    revision: env.HQ_BUILD_SHA || env.GIT_SHA || null,
    mfaMaxAgeMs: 5 * 60 * 1000,
    evidence: {
      directory: String(env.HQ_EVIDENCE_STORAGE_DIR || ""), keys: secretFrom(env, "HQ_EVIDENCE_ENCRYPTION_KEYS"), activeKey: env.HQ_EVIDENCE_ENCRYPTION_ACTIVE_KEY || undefined,
      clamdHost: String(env.HQ_EVIDENCE_CLAMD_HOST || ""), clamdPort: Number(env.HQ_EVIDENCE_CLAMD_PORT || 3310),
      maxBytes: 10 * 1024 * 1024, intentTtlMs: 15 * 60 * 1000, ticketTtlMs: 60 * 1000,
    },
  });
}

module.exports = { loadHqConfig };
