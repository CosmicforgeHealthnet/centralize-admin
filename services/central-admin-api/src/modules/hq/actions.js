"use strict";

// Action catalogue derived from the operation registry. An action that no
// published operation declares does not exist, so it is always denied.

const { operations } = require("./registry");

const RESOURCE = {
  self: "PERSON", entity: "ENTITY", ownership: "OWNERSHIP", site: "SITE", business: "BUSINESS", change: "CHANGE", history: "REVISION", obligation: "OBLIGATION", body: "BODY", meeting: "MEETING", motion: "MOTION",
  record: "RECORD", hold: "HOLD", mandate: "MANDATE", dept: "DEPARTMENT", unit: "UNIT", staff: "PERSON", workload: "WORK", org: "OFFICE", office: "OFFICE", appointment: "APPOINTMENT", line: "REPORTING_LINE", plan: "PLAN",
  offer: "SERVICE", share: "SHARE", queue: "REQUEST", role: "ROLE", grant: "GRANT", access: "GRANT", delegate: "DELEGATION", review: "REVIEW", emergency: "EMERGENCY", service: "SERVICE_IDENTITY", member: "MEMBERSHIP", exit: "OFFBOARDING",
  session: "ACCOUNT", work: "WORK", schedule: "SCHEDULE", proof: "EVIDENCE", search: "SEARCH", notice: "ANNOUNCEMENT", export: "EXPORT", type: "REQUEST_TYPE", policy: "POLICY", request: "REQUEST", decision: "STEP", execution: "EXECUTION",
  operation: "OPERATION", settings: "SETTING", health: "READINESS", exception: "EXCEPTION", job: "JOB", audit: "AUDIT", migration: "MIGRATION_RUN", it: "TICKET", device: "DEVICE", recovery: "TICKET", legal: "MATTER", clause: "CLAUSE",
  secretariat: "RECORD", filing: "FILING", security: "SECURITY_CASE", calendar: "CALENDAR",
};
const RESTRICTED = /^(legal|security|hold|audit|export|session|recovery|self\.pay|emergency|service|job|migration)\b/;
// Only these can be handed on by a leader without a wider review.
const DELEGABLE = /^(work\.|schedule\.|unit\.read|unit\.manage|dept\.read|staff\.read|workload\.read|org\.read|office\.read|appointment\.read|queue\.|plan\.(read|manage|submit)|offer\.read|offer\.manage|decision\.|request\.read|calendar\.read|proof\.|it\.(read|handle|report)|device\.read|obligation\.read|exception\.read|policy\.read|type\.read)/;

let cache = null;
function catalogue() {
  if (cache && cache.size && cache.count === operations.length) return cache.map;
  const map = new Map();
  for (const o of operations) {
    const entry = map.get(o.action) || { key: o.action, resourceType: RESOURCE[o.action.split(".")[0]] || o.action.split(".")[0].toUpperCase(), effects: [], mfa: new Set() };
    entry.effects.push(o.id);
    entry.mfa.add(o.mfa);
    map.set(o.action, entry);
  }
  for (const entry of map.values()) {
    entry.mfaMode = entry.mfa.size > 1 ? "MIXED" : entry.mfa.has(true) ? "ALWAYS" : "NONE";
    entry.sensitivity = RESTRICTED.test(entry.key) ? "RESTRICTED" : entry.mfaMode === "ALWAYS" ? "SENSITIVE" : "NORMAL";
    entry.delegable = DELEGABLE.test(entry.key);
    entry.scopeRequirements = entry.key.startsWith("self.") ? ["SELF"] : ["entityId", "environment", "purpose"];
    delete entry.mfa;
  }
  cache = { size: map.size, count: operations.length, map };
  return map;
}

module.exports = { has: (key) => catalogue().has(key), get: (key) => catalogue().get(key), all: () => [...catalogue().values()].sort((a, b) => a.key.localeCompare(b.key)), RESOURCE };
