#!/usr/bin/env node
"use strict";

// Shadow comparison: what each linked account may do today through the older
// permissions, next to what HQ would allow. Nothing acts on the result.
//
//   node scripts/hq/access-compare.js --database=NAME --environment=STAGING
//        [--review=accepted.json] [--apply]      (--apply records the result)
//
// An expansion is something HQ would allow and the older rules do not. Each
// needs a named reviewer in the review file: [{ accountId, probe, scope,
// reviewer, reason }]. Exits 1 while any expansion is unreviewed.

const { z, t, digest } = require("../../src/shared/hq/values");
const { effectiveGrants, grantsAllow } = require("../../src/shared/auth/effective-access");
const { resolveActor } = require("../../src/shared/auth/hq-actor");
const { policyFor } = require("../../src/shared/auth/hq-policy");
const { assertTarget, readInput, main } = require("./common");
require("../../src/modules/hq");

// Representative reads and writes that exist on both sides.
const PROBES = [
  { key: "staff.read", action: "staff.read", type: "PERSON", legacy: [["hrm", "employees", "VIEW"], ["hrm", "accounts", "VIEW"]] },
  { key: "staff.manage", action: "member.join", type: "MEMBERSHIP", legacy: [["hrm", "accounts", "EDIT"]] },
  { key: "access.grant", action: "grant.assign", type: "GRANT", legacy: [["hrm", "accounts", "EDIT"]] },
  { key: "work.read", action: "work.read", type: "WORK", legacy: [["hrm", "performance", "VIEW"]] },
  { key: "work.assign", action: "work.assign", type: "WORK", legacy: [["hrm", "performance", "EDIT"]] },
  { key: "department.read", action: "dept.read", type: "DEPARTMENT", legacy: [["hrm", "departments", "VIEW"]] },
  { key: "exit.start", action: "exit.start", type: "OFFBOARDING", legacy: [["hrm", "accounts", "EDIT"]] },
];
const REVIEW = z.array(z.strictObject({ accountId: t.legacyId, probe: z.enum(PROBES.map((p) => p.key)), scope: z.string().min(2).max(40), reviewer: t.id, reason: t.reason })).max(20_000);
const MAX_ROWS = 5000;

async function compare({ prisma, deps, database, environment, review = [], apply = false }) {
  await assertTarget(prisma, deps, { database, environment });
  const accepted = new Map(REVIEW.parse(review).map((r) => [`${r.accountId}|${r.probe}|${r.scope}`, r]));
  const now = new Date();
  const links = await prisma.hqAccountLink.findMany({ where: { linkStatus: "VERIFIED", validTo: null }, orderBy: { adminUserId: "asc" } });
  const departments = await prisma.hqDepartment.findMany({ where: { status: "ACTIVE" }, select: { id: true, code: true, entityId: true }, orderBy: [{ entityId: "asc" }, { code: "asc" }] });
  const totals = { accounts: links.length, departments: departments.length, same: 0, expansions: 0, losses: 0, unreviewed: 0 };
  const rows = [];
  for (const link of links) {
    const user = await prisma.adminUser.findUnique({ where: { id: link.adminUserId } });
    const held = user.status === "ACTIVE" ? await effectiveGrants(prisma, user, { now }) : [];
    const members = await prisma.hqEntityMember.findMany({ where: { personId: link.personId, state: "ACTIVE" }, select: { entityId: true } });
    for (const { entityId } of members) {
      const actor = user.status === "ACTIVE" ? await resolveActor(prisma, { adminUserId: user.id, entityId, now }).catch(() => null) : null;
      const policy = actor && await policyFor(prisma, actor, { environment: deps.environment });
      for (const probe of PROBES) {
        const legacy = held.length > 0 && probe.legacy.some(([m, s, mode]) => grantsAllow(held, m, s, mode));
        const rules = policy ? policy.predicates(probe.action) : [];
        for (const department of departments.filter((d) => d.entityId === entityId)) {
          // Own and assigned records are not a view of the department.
          const hq = rules.some((p) => ["GROUP", "ENTITY"].includes(p.relation) || (p.relation === "DEPARTMENT" && p.departmentId === department.id));
          if (hq === legacy) { totals.same += 1; continue; }
          const kind = hq ? "GAIN" : "LOSS";
          const entry = { accountId: user.id, probe: probe.key, scope: department.code, kind, reason: hq ? "An HQ appointment or grant covers this department" : "The older permission is company-wide; HQ covers only assigned departments" };
          const ok = accepted.get(`${user.id}|${probe.key}|${department.code}`);
          if (hq) { totals.expansions += 1; if (!ok) totals.unreviewed += 1; } else totals.losses += 1;
          rows.push({ ...entry, entityId, personId: link.personId, reviewer: ok?.reviewer || null, reviewReason: ok?.reason || null });
        }
      }
    }
  }
  let runId = null;
  if (apply) {
    const inputHash = digest({ rows, totals, at: now.toISOString() });
    const run = await prisma.hqTransitionRun.create({ data: { kind: "ACCESS_COMPARE", inputHash, dryRun: false, counts: totals, state: "COMPLETED", finishedAt: new Date(), targetEnvironment: environment, watermark: now.toISOString() } });
    runId = run.id;
    await prisma.hqAccessComparison.createMany({ data: rows.slice(0, MAX_ROWS).map((r) => ({ runId, adminUserId: r.accountId, personId: r.personId, entityId: r.entityId, capability: `${r.probe}:${r.scope}:${r.entityId}`, legacyAllow: r.kind === "LOSS", proposedAllow: r.kind === "GAIN", delta: r.kind, reason: r.reviewReason || r.reason, reviewedBy: r.reviewer, reviewedAt: r.reviewer ? now : null })) });
  }
  return { ok: totals.unreviewed === 0, runId, totals, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
}

if (require.main === module) main(({ prisma, deps, args }) => compare({ prisma, deps, database: args.database, environment: args.environment, review: args.review ? readInput(args.review) : [], apply: args.apply }));
module.exports = { compare, PROBES };
