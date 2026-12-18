"use strict";

// HQ Karryam sections (build plan contract C1): owning departments, staff
// modes, EXECUTIVE/MANAGEMENT leaders on every section, SUPER/EXECUTIVE tier
// EDIT on every section, and nothing else changed by tier.

const test = require("node:test");
const assert = require("node:assert/strict");

const grants = [];
const prisma = {
  adminSectionGrant: {
    findMany: async ({ where }) => grants.filter((g) => g.adminUserId === where.adminUserId && !g.revokedAt && (!where.module || g.module === where.module)),
  },
};
const dbPath = require.resolve("../src/shared/config/database");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { prisma, connectDatabase: async () => {} } };

const access = require("../src/shared/auth/effective-access");

const EXPECTED = {
  verification: [["VERIFICATION"], "VIEW"],
  referral: [["MARKETING"], "EDIT"],
  campaigns: [["MARKETING", "SOCIAL_MEDIA"], "VIEW"],
  support: [["CUSTOMER_CARE"], "EDIT"],
  customers: [["CUSTOMER_CARE"], "VIEW"],
  finance: [["FINANCE"], "VIEW"],
  pricing: [["FINANCE"], "VIEW"],
  operations: [["OPERATIONS"], "VIEW"],
  providers: [["OPERATIONS"], "VIEW"],
  vendors: [["OPERATIONS"], "VIEW"],
  platform: [["DEVELOPMENT"], "VIEW"],
  analytics: [["MANAGEMENT"], "VIEW"],
};

const user = (id, department, role = "STAFF", tier = "EMPLOYEE", status = "ACTIVE") => {
  if (role === "MANAGER") grants.push({ adminUserId: id, module: "department", section: `manage:${department}`, mode: "EDIT" });
  return { id, department, tier, status, isTeamLead: role === "TEAM_LEAD" };
};

test("the section table is exactly the plan's table", () => {
  assert.deepEqual([...access.KARRYAM_SECTIONS].sort(), Object.keys(EXPECTED).sort());
  for (const [section, [departments]] of Object.entries(EXPECTED)) {
    assert.deepEqual(access.karryamOwners(section).sort(), [...new Set([...departments, "EXECUTIVE", "MANAGEMENT"])].sort(), section);
  }
  assert.deepEqual(access.karryamOwners("nope"), []);
});

test("owning department staff get the staff mode; leaders get EDIT; other departments get nothing", async () => {
  for (const [section, [departments, staffMode]] of Object.entries(EXPECTED)) {
    for (const department of departments) {
      const staff = await access.effectiveGrants(prisma, user(`${department}-s-${section}`, department));
      assert.equal(access.grantsAllow(staff, "karryam", section, staffMode), true, `${department} staff ${section} ${staffMode}`);
      if (staffMode === "VIEW") assert.equal(access.grantsAllow(staff, "karryam", section, "EDIT"), false, `${department} staff cannot edit ${section}`);
      for (const role of ["TEAM_LEAD", "MANAGER"]) {
        const lead = await access.effectiveGrants(prisma, user(`${department}-${role}-${section}`, department, role));
        assert.equal(access.grantsAllow(lead, "karryam", section, "EDIT"), true, `${department} ${role} edits ${section}`);
      }
    }
    for (const outsider of ["HR", "RTC", "TELEMEDICINE", "CF_MEET_OPERATIONS"]) {
      const lead = await access.effectiveGrants(prisma, user(`${outsider}-lead-${section}`, outsider, "TEAM_LEAD"));
      assert.equal(access.grantsAllow(lead, "karryam", section, "VIEW"), false, `${outsider} never reaches karryam/${section}`);
    }
  }
});

test("EXECUTIVE and MANAGEMENT leaders manage every section; their staff can view all", async () => {
  for (const department of ["EXECUTIVE", "MANAGEMENT"]) {
    const lead = await access.effectiveGrants(prisma, user(`${department}-lead`, department, "TEAM_LEAD"));
    const manager = await access.effectiveGrants(prisma, user(`${department}-mgr`, department, "MANAGER"));
    const staff = await access.effectiveGrants(prisma, user(`${department}-staff`, department));
    for (const section of access.KARRYAM_SECTIONS) {
      assert.equal(access.grantsAllow(lead, "karryam", section, "EDIT"), true);
      assert.equal(access.grantsAllow(manager, "karryam", section, "EDIT"), true);
      assert.equal(access.grantsAllow(staff, "karryam", section, "VIEW"), true);
    }
  }
});

test("SUPER and EXECUTIVE tiers hold EDIT on every Karryam section and nothing else by tier", async () => {
  for (const tier of ["SUPER", "EXECUTIVE"]) {
    const u = { id: `tier-${tier}`, department: null, tier, status: "ACTIVE", isTeamLead: false };
    const effective = await access.effectiveGrants(prisma, u);
    for (const section of access.KARRYAM_SECTIONS) assert.equal(access.grantsAllow(effective, "karryam", section, "EDIT"), true, `${tier} ${section}`);
    assert.ok(effective.every((g) => g.module === "karryam" && g.source === "TIER"), "tier grants only Karryam sections");
    assert.deepEqual(await access.effectiveGrants(prisma, { ...u, status: "INACTIVE" }), [], "inactive tier accounts get nothing");
  }
  for (const tier of ["ADMIN", "EMPLOYEE"]) {
    assert.deepEqual(access.tierGrants({ id: "x", tier, status: "ACTIVE" }), [], `${tier} gets no tier grants`);
  }
});
