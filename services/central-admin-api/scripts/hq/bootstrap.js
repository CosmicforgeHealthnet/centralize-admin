"use strict";

// One recorded bootstrap of the root company, the Founder appointment and the
// independent alternate. It is the only way a group-wide role is ever issued.
//
//   node scripts/hq/bootstrap.js --input=bootstrap.json            (dry run)
//   node scripts/hq/bootstrap.js --input=bootstrap.json --apply
//
// Accounts are named by stable ID. Tier, email and creation order are never
// consulted. Two reviewers, neither of them the Founder, must be recorded.

const { z, t, digest } = require("../../src/shared/hq/values");
const { runSystem } = require("../../src/shared/hq/mutation");
const { seedGlobal, seedEntity, TEMPLATES } = require("../../src/modules/hq/seed");
const grants = require("../../src/modules/hq/access/grants");
const { main, readInput, assertTarget } = require("./common");

const SYNTHETIC = "SYN-";

const INPUT = z.strictObject({
  database: z.string().min(1).max(63), environment: t.environment, changeReference: t.label(200, 6),
  // A synthetic company proves a staging release. It has a fixed ID, so the
  // runtime can be limited to it, and it never stands in the way of the real one.
  synthetic: z.literal(true).optional(),
  company: z.strictObject({ id: t.id.optional(), code: t.code, legalName: t.name, country: t.country, currency: t.currency, zone: t.zone, registrationRef: t.reference.optional() }),
  founder: z.strictObject({ accountId: t.id, title: t.name }), alternate: z.strictObject({ accountId: t.id, title: t.name }),
  reviewers: z.array(t.id).length(2), departments: z.union([z.literal("ALL"), z.array(z.string().regex(/^D\d{2}$/))]).optional(),
}).superRefine((v, ctx) => {
  const people = [v.founder.accountId, v.alternate.accountId];
  if (new Set(people).size !== 2) ctx.addIssue({ code: "custom", message: "The alternate must be a different person from the Founder" });
  if (Boolean(v.synthetic) !== v.company.code.startsWith(SYNTHETIC)) ctx.addIssue({ code: "custom", message: `Codes starting with ${SYNTHETIC} are for synthetic companies, and only for them` });
  if (v.synthetic && v.environment !== "STAGING") ctx.addIssue({ code: "custom", message: "A synthetic company exists only in staging" });
  if (!v.synthetic && v.company.id) ctx.addIssue({ code: "custom", message: "Only a synthetic company has a chosen ID" });
  if (new Set(v.reviewers).size !== 2 || v.reviewers.includes(v.founder.accountId)) ctx.addIssue({ code: "custom", message: "Two different reviewers, neither the Founder, are required" });
});

async function bootstrap({ prisma, deps, input: raw, apply = false }) {
  const parsed = INPUT.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`.trim()).join("; ")}`);
  const input = parsed.data;
  await assertTarget(prisma, deps, input);
  const inputHash = digest(input);
  // The real root and each synthetic one are separate; the kind tells them apart.
  const kind = input.synthetic ? "BOOTSTRAP_SYNTHETIC" : "BOOTSTRAP";
  const rival = { parentId: null, ...(input.synthetic ? { code: input.company.code } : { NOT: { code: { startsWith: SYNTHETIC } } }) };
  const done = await prisma.hqTransitionRun.findFirst({ where: { kind, dryRun: false, state: "COMPLETED", ...(input.synthetic ? { inputHash } : {}) } });
  if (done?.inputHash === inputHash) return { ok: true, applied: false, unchanged: true, runId: done.id, counts: done.counts };
  if (done || await prisma.hqEntity.count({ where: rival })) throw new Error("A root company already exists. Bootstrap never replaces it");

  for (const id of new Set([input.founder.accountId, input.alternate.accountId, ...input.reviewers])) {
    const account = await prisma.adminUser.findUnique({ where: { id }, select: { status: true, mfaEnrollment: { select: { enrolledAt: true } } } });
    if (account?.status !== "ACTIVE") throw new Error(`Account ${id} is not an active account`);
    if (!account.mfaEnrollment?.enrolledAt) throw new Error(`Account ${id} has no verified two-factor enrollment`);
    if ([input.founder.accountId, input.alternate.accountId].includes(id) && await prisma.hqAccountLink.count({ where: { adminUserId: id, validTo: null } })) throw new Error(`Account ${id} is already linked to a person`);
  }
  const departments = input.departments === "ALL" ? TEMPLATES.map((d) => d.code) : input.departments || [];
  const plan = { rootCompanies: 1, people: 2, appointments: 2, groupGrants: 2, plannedDepartments: departments.length };
  if (!apply) {
    await prisma.hqTransitionRun.upsert({ where: { kind_inputHash_dryRun: { kind, inputHash, dryRun: true } }, create: { kind, inputHash, dryRun: true, counts: plan, state: "COMPLETED", finishedAt: new Date(), changeReference: input.changeReference, targetEnvironment: input.environment }, update: { counts: plan, finishedAt: new Date() } });
    return { ok: true, applied: false, plan, inputHash };
  }
  return runSystem({ prisma, deps, action: "bootstrap", work: async (hq) => {
    await hq.db.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtextextended('hq:bootstrap', 0))::text");
    if (await hq.db.hqEntity.count({ where: rival })) throw new Error("A root company already exists. Bootstrap never replaces it");
    const run = await hq.create("MIGRATION_RUN", { kind, inputHash, dryRun: false, counts: plan, changeReference: input.changeReference, targetEnvironment: input.environment });
    await seedGlobal(hq.db);
    const { company } = input;
    // The root company is its own group.
    const entityId = company.id || require("node:crypto").randomUUID();
    const groupId = entityId;
    hq.actor = { entityId, personId: null };
    await hq.create("ENTITY", { id: entityId, groupId, code: company.code, legalName: company.legalName, kind: "GROUP", country: company.country, baseCurrency: company.currency, zone: company.zone, registrationRef: company.registrationRef || null, state: "ACTIVE", validFrom: hq.now }, { reason: "Recorded bootstrap" });
    for (const [scopeType, scopeId] of [["ENTITY", entityId], ["GROUP", groupId]]) await hq.db.hqPolicyEpoch.create({ data: { scopeType, scopeId } });
    await seedEntity(hq.db, { entityId, now: hq.now, departments });
    const people = {};
    for (const [key, roleKey] of [["founder", "FOUNDER"], ["alternate", "INDEPENDENT_ALTERNATE"]]) {
      const { accountId, title } = input[key];
      const account = await hq.db.adminUser.findUnique({ where: { id: accountId }, select: { name: true } });
      const person = await hq.create("PERSON", { displayName: account.name, kind: "STAFF", status: "ACTIVE", primaryAccountId: accountId, verifiedAt: hq.now });
      await hq.create("ACCOUNT_LINK", { personId: person.id, adminUserId: accountId, validFrom: hq.now, linkStatus: "VERIFIED" });
      const member = await hq.create("MEMBERSHIP", { personId: person.id, kind: "STAFF", startAt: hq.now, state: "ACTIVE", employmentRef: input.changeReference.slice(0, 80) });
      const office = await hq.create("OFFICE", { title, kind: "EXECUTIVE", founder: key === "founder" });
      const appointment = await hq.create("APPOINTMENT", { memberId: member.id, personId: person.id, officeId: office.id, home: true, startsAt: hq.now, reason: input.changeReference });
      const role = await hq.db.hqRoleVersion.findFirst({ where: { entityId, roleKey, state: "PUBLISHED" } });
      const grant = await grants.issue(hq, { personId: person.id, appointmentId: appointment.id, role, scope: { environment: input.environment, purpose: "Recorded bootstrap", relation: "GROUP", classification: key === "alternate" ? "RESTRICTED" : "CONFIDENTIAL" }, term: { startsAt: hq.now }, purpose: "Recorded bootstrap", reason: input.changeReference, sourceKind: "BOOTSTRAP" });
      people[key] = { personId: person.id, appointmentId: appointment.id, grantId: grant.id };
    }
    await hq.save("MIGRATION_RUN", run, { state: "COMPLETED", finishedAt: hq.now });
    hq.note("bootstrap", { runId: run.id, reviewers: input.reviewers, changeReference: input.changeReference });
    return { ok: true, applied: true, runId: run.id, entityId, groupId, ...people, counts: plan, audit: { resourceType: "MIGRATION_RUN", resourceId: run.id, reasonCode: "BOOTSTRAP" } };
  } });
}

if (require.main === module) main(({ prisma, deps, args }) => bootstrap({ prisma, deps, input: readInput(args.input), apply: args.apply }));
module.exports = { bootstrap, INPUT, SYNTHETIC };
