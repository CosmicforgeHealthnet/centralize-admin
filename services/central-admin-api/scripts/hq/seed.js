#!/usr/bin/env node
"use strict";

// Reference data for HQ: 40 templates, actions, roles, policies and request
// types. Inserts only what is missing and reports differences.
//
//   node scripts/hq/seed.js --database=NAME --environment=STAGING [--apply]
//   node scripts/hq/seed.js --check                 static checks, no database

const { seedGlobal, seedEntity, TEMPLATES, ROLES, POLICIES, TYPES } = require("../../src/modules/hq/seed");
const { LEGACY } = require("../../src/modules/hq/seed/templates");
const { assertTarget, main } = require("./common");
const catalogue = require("../../src/modules/hq/actions");
require("../../src/modules/hq");

const DRY = Symbol("dry run");

function check() {
  const problems = [];
  const expect = (ok, message) => { if (!ok) problems.push(message); };
  const unique = (values, what) => expect(new Set(values).size === values.length, `Duplicate ${what}`);
  const codes = TEMPLATES.map((d) => d.code);
  expect(codes.length === 40 && codes.every((c, i) => c === `D${String(i + 1).padStart(2, "0")}`), "Templates must be D01 to D40");
  unique(codes, "template code");
  unique(TEMPLATES.map((d) => d.name), "template name");
  const { Department } = require("../../src/generated/admin-client");
  for (const value of Object.values(Department)) expect(LEGACY[value], `No mapping for the older department ${value}`);
  for (const [value, rule] of Object.entries(LEGACY)) for (const code of [rule.suggest, ...rule.alternatives].filter(Boolean)) expect(codes.includes(code), `${value} suggests unknown ${code}`);
  unique(ROLES.map((r) => r.key), "role");
  for (const role of ROLES) for (const key of role.allow) expect(catalogue.has(key), `${role.key} allows unknown action ${key}`);
  unique(POLICIES.map((p) => p.key), "policy");
  for (const policy of POLICIES) for (const stage of policy.steps) expect(stage.requiredAction === "@controlled" || catalogue.has(stage.requiredAction), `${policy.key} needs unknown action ${stage.requiredAction}`);
  unique(TYPES.map((x) => x.key), "request type");
  for (const x of TYPES) expect(POLICIES.some((p) => p.key === x.policy), `${x.key} uses unknown policy ${x.policy}`);
  return { ok: problems.length === 0, templates: codes.length, legacyDepartments: Object.keys(LEGACY).length, actions: catalogue.all().length, roles: ROLES.length, policies: POLICIES.length, requestTypes: TYPES.length, problems };
}

async function seed({ prisma, deps, database, environment, apply = false }) {
  await assertTarget(prisma, deps, { database, environment });
  const report = {};
  await prisma.$transaction(async (db) => {
    await db.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtextextended('hq:seed', 0))::text");
    report.global = await seedGlobal(db);
    report.entities = [];
    for (const { id } of await db.hqEntity.findMany({ where: { state: "ACTIVE" }, select: { id: true }, orderBy: { id: "asc" } })) report.entities.push({ entityId: id, ...(await seedEntity(db, { entityId: id })) });
    if (!apply) throw DRY;
  }, { timeout: 60_000 }).catch((error) => { if (error !== DRY) throw error; });
  return { ok: true, applied: apply, ...report };
}

if (require.main === module) {
  if (process.argv.includes("--check")) {
    const result = check();
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  } else main(({ prisma, deps, args }) => seed({ prisma, deps, database: args.database, environment: args.environment, apply: args.apply }));
}
module.exports = { check, seed };
