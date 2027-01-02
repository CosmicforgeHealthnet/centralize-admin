"use strict";

// Reference pages written from the code, so they cannot drift from it.

const { operations } = require("../../src/modules/hq");
const catalogue = require("../../src/modules/hq/actions");
const { ROLES, INCOMPATIBLE } = require("../../src/modules/hq/seed/roles");
const { TEMPLATES, LEGACY } = require("../../src/modules/hq/seed/templates");
const { POLICIES, TYPES } = require("../../src/modules/hq/seed/requests");
const { BASELINE } = require("../../src/shared/auth/hq-policy");

const NOTE = "<!-- GENERATED FILE - DO NOT EDIT. cd services/central-admin-api && npm run hq:contract -- --write -->\n\n";
const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");
const table = (head, rows) => `| ${head.join(" | ")} |\n| ${head.map(() => "---").join(" | ")} |\n${rows.map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n")}\n`;
const yes = (v) => (v ? "yes" : "");

function endpoints() {
  const holders = (action) => [...Object.entries(BASELINE).filter(([, list]) => list.includes(action)).map(([k]) => k.toLowerCase()), ...ROLES.filter((r) => r.allow.includes(action)).map((r) => r.key)].join(", ");
  const groups = new Map();
  for (const op of operations) { const k = op.path.split("/")[1]; groups.set(k, [...(groups.get(k) || []), op]); }
  let out = `${NOTE}# HQ endpoints and who may call them\n\n${operations.length} operations under \`/api/v1/hq\`. Each is checked on the server for one complete grant that covers the action and the record. "Held by" lists the built-in rights and seeded roles; the grant's scope still decides which records. Reads answer 404 for hidden records.\n`;
  for (const [name, list] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) out += `\n## ${name}\n\n${table(["Operation", "Purpose", "Action", "Two-factor", "Independent review", "If-Match", "Held by"], list.map((o) => [`${o.method} ${o.path}`, o.summary, o.action, yes(o.mfa), o.controlled === true ? "always" : o.controlled ? "when sensitive" : "", yes(o.match), holders(o.action)]))}`;
  return out;
}

function permissions() {
  return `${NOTE}# HQ roles and permissions

A role says what may be done. The grant says where: company, department, unit or one record, with an expiry. One grant must cover the whole request; two grants are never combined. A missing value never means "all". A denial always wins.

## Rights without a role

These come with an active membership and end with it.

${table(["Right", "Limit", "Actions"], Object.entries(BASELINE).map(([k, list]) => [k.toLowerCase(), { SELF: "Own records", ASSIGNED: "Records assigned to the person", DEPARTMENT: "Own home department", ENTITY: "Own company" }[k] || "", list.join(", ")]))}
## Seeded roles

"Reserved" roles come only from the recorded bootstrap or a controlled change. No tier, email address or account age ever gives one.

${table(["Role", "Name", "Scope", "Assigned", "Actions"], ROLES.map((r) => [r.key, r.name, r.scopeClass, r.assignable, r.allow.join(", ")]))}
## Duties that may not be held together

${table(["Duties"], INCOMPATIBLE.map((pair) => [pair.join(" and ")]))}
## Actions

${table(["Action", "Record", "Effects", "Two-factor", "Sensitivity", "May be delegated"], catalogue.all().map((a) => [a.key, a.resourceType, [...a.effects].join(", "), a.mfaMode, a.sensitivity, yes(a.delegable)]))}
## Approval policies

${table(["Policy", "Kind", "Stages"], POLICIES.map((p) => [p.key, p.kind, p.steps.map((s) => `${s.stage}. ${s.label} (${s.requiredAction}, ${s.quorum} of ${s.slots})`).join("; ")]))}
## Request types

${table(["Type", "Name", "Policy", "Carried out by"], TYPES.map((x) => [x.key, x.name, x.policy, x.handlerKey]))}`;
}

function departments() {
  return `${NOTE}# The 40 departments and the older department values

Templates are fixed. A company's departments start as PLANNED and become active only after an approved lead is appointed.

${table(["Code", "Division", "Department", "Lead", "Reports to", "Specialist tools", "Suggested units", "Older values"], TEMPLATES.map((d) => [d.code, d.divisionCode, d.name, d.leadTitle, d.executiveOffice, `Phase ${d.toolPhase}`, d.unitSuggestions.join(", "), d.legacyValues.join(", ")]))}
## Older values

These are suggestions for a reviewer. None is applied by itself. Team-lead flags, tiers and product access are never turned into an office.

${table(["Older value", "Suggested", "Other candidates", "What the reviewer checks"], Object.entries(LEGACY).map(([k, v]) => [k, v.suggest || "none: review needed", v.alternatives.join(", "), v.note]))}`;
}

module.exports = { pages: () => ({ "endpoint-register.md": endpoints(), "permission-reference.md": permissions(), "department-mapping.md": departments() }) };
