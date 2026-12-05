"use strict";

// HQ sections -> Bridge permissions (build plan C1/C4).
//
// Centralized Admin (HQ) is the only authority for who may see or manage a
// Karryam area. The verified product delegation carries the staff member's
// effective HQ grants for module `karryam` as
//
//   sections: [{ "s": "verification", "m": "EDIT" }, ...]
//
// and this file is the one table that turns those grants into Bridge
// permissions. There is no local role map or permission list any more:
//
//   VIEW on a section  -> the READ capabilities of every module it covers
//                         (including a module's related collections);
//   EDIT on a section  -> VIEW plus the module's COMMAND/RETRIEVAL
//                         capabilities.
//
// A request whose capability is not covered by a granted section is refused
// FORBIDDEN SECTION_NOT_GRANTED before any network call. The Bridge staff
// assertion carries role "hq_staff" and only the permissions of the exact
// capability being called (the full grant can exceed the Bridge's
// 128-entry permissions claim; least privilege per request).

const R = require("../bridge/contracts/registry");
const { MODULES, collectionsOf } = require("../modules/catalog");

const HQ_ROLE = "hq_staff";
const MODES = Object.freeze({ VIEW: 1, EDIT: 2 });

// The twelve HQ KarryAm sections (plan C1).
const SECTIONS = Object.freeze(["verification", "referral", "campaigns", "support", "customers", "finance", "pricing", "operations", "providers", "vendors", "platform", "analytics"]);

// Section -> modules. Every one of the 17 modules is covered by at least one
// section (tests enforce it); a module covered by several sections is
// granted by any of them.
const SECTION_MODULES = Object.freeze({
  verification: Object.freeze(["verification", "media"]),
  referral: Object.freeze(["referral"]),
  campaigns: Object.freeze(["marketing"]),
  support: Object.freeze(["support", "media"]),
  customers: Object.freeze(["customer"]),
  finance: Object.freeze(["wallet", "finance"]),
  pricing: Object.freeze(["pricing"]),
  operations: Object.freeze(["taxi", "dispatch", "hauling", "fleet"]),
  providers: Object.freeze(["taxi", "dispatch", "hauling"]),
  vendors: Object.freeze(["vendor"]),
  platform: Object.freeze(["platform", "governance"]),
  analytics: Object.freeze(["analytics"]),
});

// Capability-level refinements inside the HQ-operations (governance) module:
// HQ notification campaigns are Marketing's, so campaign submit/cancel are
// also granted by the campaigns section; HQ support chats (lookup,
// transcript, file link, join, leave, legal hold) are Customer Care's, so
// they are also granted by the support section. Additive only.
const CAPABILITY_SECTIONS = Object.freeze({
  "hq.campaigns.submit": Object.freeze(["campaigns"]),
  "hq.campaigns.cancel": Object.freeze(["campaigns"]),
  "hq.chats.find": Object.freeze(["support"]),
  "hq.chats.read": Object.freeze(["support"]),
  "hq.chats.file": Object.freeze(["support"]),
  "hq.chats.join": Object.freeze(["support"]),
  "hq.chats.leave": Object.freeze(["support"]),
  "hq.chats.hold": Object.freeze(["support"]),
});

// Every staff member holding at least one section may run metadata discovery.
const BASELINE_PERMISSIONS = Object.freeze(["bridge.capabilities.read"]);

const MODULE_SECTIONS = (() => {
  const out = {};
  for (const m of MODULES) out[m.id] = [];
  for (const [section, modules] of Object.entries(SECTION_MODULES)) for (const id of modules) out[id].push(section);
  for (const id of Object.keys(out)) out[id] = Object.freeze(out[id]);
  return Object.freeze(out);
})();

class SectionError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "SectionError";
    this.reason = reason;
  }
}

// Effective grants: Map section -> "VIEW" | "EDIT". Unknown sections and
// modes are ignored (never widen); a malformed claim grants nothing.
function sectionGrants(delegation) {
  const grants = new Map();
  const claim = delegation && delegation.sections;
  if (!Array.isArray(claim) || claim.length > 64) return grants;
  for (const entry of claim) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const s = typeof entry.s === "string" ? entry.s.replace(/^karryam\//, "") : null;
    const m = entry.m;
    if (!SECTIONS.includes(s) || !Object.prototype.hasOwnProperty.call(MODES, m)) continue;
    if (!grants.has(s) || MODES[m] > MODES[grants.get(s)]) grants.set(s, m);
  }
  return grants;
}

function holds(grants, sections, mode) {
  return sections.some((s) => grants.has(s) && MODES[grants.get(s)] >= MODES[mode]);
}

// Sections that authorize a COMMAND/RETRIEVAL source capability.
function commandSections(cap) {
  return [...new Set([...(MODULE_SECTIONS[cap.module] || []), ...(CAPABILITY_SECTIONS[cap.id] || [])])];
}

// Sections that authorize reading a READ source capability: its own module's
// sections plus those of any module serving it as a related collection.
const READ_SECTIONS = (() => {
  const out = new Map();
  for (const m of MODULES) {
    for (const c of collectionsOf(m)) {
      const prior = out.get(c.id) || [];
      out.set(c.id, [...new Set([...prior, ...(MODULE_SECTIONS[c.module] || []), ...MODULE_SECTIONS[m.id]])]);
    }
  }
  return out;
})();

function readSections(cap) {
  return READ_SECTIONS.get(cap.id) || MODULE_SECTIONS[cap.module] || [];
}

// The complete set of Bridge permissions the staff member holds.
function grantedPermissions(delegation) {
  const grants = sectionGrants(delegation);
  const out = new Set();
  if (grants.size === 0) return out;
  for (const p of BASELINE_PERMISSIONS) out.add(p);
  for (const cap of R.CAPABILITIES) {
    if (cap.kind === "READ" && holds(grants, readSections(cap), "VIEW")) for (const p of R.permissionsFor(cap)) out.add(p);
    if ((cap.kind === "COMMAND" || cap.kind === "RETRIEVAL") && holds(grants, commandSections(cap), "EDIT")) for (const p of R.permissionsFor(cap)) out.add(p);
  }
  return out;
}

function requireModuleView(delegation, moduleId) {
  if (!holds(sectionGrants(delegation), MODULE_SECTIONS[moduleId] || [], "VIEW")) throw new SectionError("SECTION_NOT_GRANTED");
}

function requireCommand(delegation, cap) {
  if (!holds(sectionGrants(delegation), commandSections(cap), "EDIT")) throw new SectionError("SECTION_NOT_GRANTED");
}

// Reports belong to a domain section and to analytics.
function requireAnySection(delegation, sections, mode = "VIEW") {
  if (!holds(sectionGrants(delegation), sections, mode)) throw new SectionError("SECTION_NOT_GRANTED");
}

function holdsEdit(delegation, section) {
  return sectionGrants(delegation).get(section) === "EDIT";
}

module.exports = {
  HQ_ROLE, SECTIONS, SECTION_MODULES, MODULE_SECTIONS, CAPABILITY_SECTIONS, BASELINE_PERMISSIONS, SectionError,
  sectionGrants, grantedPermissions, commandSections, readSections, requireModuleView, requireCommand, requireAnySection, holdsEdit,
};
