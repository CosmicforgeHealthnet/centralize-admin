"use strict";

// HQ sections of products governed by an HQ module (Karryam admin-bridge
// build plan C1/C3). The `sections` delegation claim carries the staff
// member's effective grants for the product's HQ module in compact form
// [{"s":"<section>","m":"VIEW"|"EDIT"}]. Products without an HQ module get
// no claim, so their delegation tokens are unchanged.

const { KARRYAM_MODULE, KARRYAM_SECTIONS, karryamOwners, SECTION_MODE_RANK, effectiveGrants } = require("./effective-access");

const PRODUCT_MODULES = Object.freeze({
  karryam: Object.freeze({ module: KARRYAM_MODULE, sections: KARRYAM_SECTIONS, owners: karryamOwners }),
});

const governance = (productId) => (Object.prototype.hasOwnProperty.call(PRODUCT_MODULES, productId) ? PRODUCT_MODULES[productId] : null);

// Highest mode per registered section; a "*" grant covers every section.
function compactSections(grants, { module, sections }) {
  const best = new Map();
  for (const grant of grants) {
    if (grant.module !== module || !SECTION_MODE_RANK[grant.mode]) continue;
    for (const section of grant.section === "*" ? sections : [grant.section]) {
      if (!sections.includes(section)) continue;
      const prev = best.get(section);
      if (!prev || SECTION_MODE_RANK[grant.mode] > SECTION_MODE_RANK[prev]) best.set(section, grant.mode);
    }
  }
  return sections.filter((s) => best.has(s)).map((s) => ({ s, m: best.get(s) }));
}

async function sectionsFor(client, user, productId) {
  const g = governance(productId);
  if (!g) return undefined;
  return compactSections(await effectiveGrants(client, user, { module: g.module }), g);
}

// Same, against the Admin DB (lazy so callers without a database, such as
// ungoverned products, never touch it).
function sectionsForUser(user, productId) {
  if (!governance(productId)) return Promise.resolve(undefined);
  return sectionsFor(require("../config/database").prisma, user, productId);
}

// Only the inbox can bind a decision to an observed subject and source version.
function inboxOnly(productId, capability) {
  return productId === "karryam" && capability === "karryam.verification.command.submit";
}

module.exports = { inboxOnly, PRODUCT_MODULES, governance, compactSections, sectionsFor, sectionsForUser };
