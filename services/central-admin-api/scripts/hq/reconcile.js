#!/usr/bin/env node
"use strict";

// Maps existing accounts and tasks onto HQ records.
//
//   node scripts/hq/reconcile.js --input=reconcile.json            dry run
//   node scripts/hq/reconcile.js --input=reconcile.json --apply
//
// Input: { database, environment, changeReference, entityCode?, decisions?: [
//   { accountId, action: "NEW_PERSON" | "LINK_PERSON" | "REJECT", personId?,
//     kind?: "STAFF" | "CONTRACTOR" | "TRAINEE", approvedBy, reason } ] }
//
// Every account gets a review suggestion. Only a named, reviewed decision
// links one; names and contact data are never matched. Linking creates no
// office, role or permission: those are given in HQ. Tasks follow the home
// department their assignee held when the task was assigned, or wait in the
// unresolved queue. Accounts, tasks and their IDs are never changed.

const { z, t, digest } = require("../../src/shared/hq/values");
const { runSystem } = require("../../src/shared/hq/mutation");
const { bumpEpoch } = require("../../src/shared/auth/hq-actor");
const { LEGACY } = require("../../src/modules/hq/seed/templates");
const { assertTarget, readInput, main } = require("./common");
require("../../src/modules/hq");

const BATCH = 200;
const PASSES = 3;
const DECISION = z.strictObject({
  accountId: t.legacyId, action: z.enum(["NEW_PERSON", "LINK_PERSON", "REJECT"]), personId: t.id.optional(),
  kind: z.enum(["STAFF", "CONTRACTOR", "TRAINEE"]).default("STAFF"), approvedBy: t.id, reason: t.reason,
}).refine((d) => (d.action === "LINK_PERSON") === Boolean(d.personId), { message: "personId belongs to LINK_PERSON only" });
const INPUT = z.strictObject({
  database: z.string().min(1).max(80), environment: z.enum(["STAGING", "PRODUCTION"]), changeReference: t.label(200),
  entityCode: z.string().min(1).max(40).optional(), decisions: z.array(DECISION).max(5000).default([]),
}).superRefine((v, ctx) => { if (new Set(v.decisions.map((d) => d.accountId)).size !== v.decisions.length) ctx.addIssue({ code: "custom", message: "Each account may have one decision" }); });

// Counts and checksums of identifier sets. No personal data leaves.
async function inventory(prisma) {
  const sets = {
    accounts: "admin_users", teamLinks: "team_members", grants: "admin_section_grants", tasks: "tasks", leave: "LeaveRequest", payroll: "payroll_records", payslips: "payslips", documents: "admin_documents",
  };
  const out = {};
  for (const [name, table] of Object.entries(sets)) {
    const [exists] = await prisma.$queryRawUnsafe(`SELECT to_regclass('"${table}"') IS NOT NULL AS ok`);
    if (!exists.ok) { out[name] = null; continue; }
    const [row] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS count, encode(sha256(convert_to(coalesce(string_agg("id"::text, ',' ORDER BY "id"::text COLLATE "C"), ''), 'UTF8')), 'hex') AS checksum FROM "${table}"`);
    out[name] = row;
  }
  const group = async (sql) => Object.fromEntries((await prisma.$queryRawUnsafe(sql)).map((r) => [r.key, r.count]));
  out.accountStatus = await group('SELECT "status"::text AS key, count(*)::int AS count FROM "admin_users" GROUP BY 1');
  out.accountDepartment = await group('SELECT coalesce("department"::text, \'NONE\') AS key, count(*)::int AS count FROM "admin_users" GROUP BY 1');
  out.grantState = await group('SELECT CASE WHEN "revokedAt" IS NOT NULL THEN \'REVOKED\' WHEN "expiresAt" <= now() THEN \'EXPIRED\' ELSE \'ACTIVE\' END AS key, count(*)::int AS count FROM "admin_section_grants" GROUP BY 1');
  return out;
}

// A review candidate. Leadership, tier and product access are only listed.
function suggest(account, linked) {
  const rule = account.department ? LEGACY[account.department] : null;
  const flags = [];
  if (account.isTeamLead) flags.push("TEAM_LEAD_NOT_COPIED");
  if (["SUPER", "EXECUTIVE", "ADMIN"].includes(account.tier)) flags.push("TIER_NOT_COPIED");
  if (account.status !== "ACTIVE") flags.push("ACCOUNT_NOT_ACTIVE");
  const target = { kind: "PERSON", suggestedDepartment: rule?.suggest || null, alternatives: rule?.alternatives || [], flags };
  if (linked) return { result: "UNCHANGED", reason: "Already linked to a verified person", target, targetId: linked };
  if (!rule) return { result: "UNRESOLVED", reason: "No department is recorded. A person must review the duties", target };
  return { result: rule.suggest ? "PROPOSED" : "UNRESOLVED", reason: rule.note, target };
}

async function reconcile({ prisma, deps, input: raw, apply = false, onBatch = null, batch = BATCH }) {
  const parsed = INPUT.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`.trim()).join("; ")}`);
  const input = parsed.data;
  await assertTarget(prisma, deps, input);
  const entity = await prisma.hqEntity.findFirst({ where: input.entityCode ? { code: input.entityCode } : { parentId: null } });
  if (!entity) throw new Error("No company exists yet. Run the recorded bootstrap first");
  const decisions = new Map(input.decisions.map((d) => [d.accountId, d]));
  for (const id of new Set(input.decisions.map((d) => d.approvedBy))) {
    if (!await prisma.hqEntityMember.count({ where: { entityId: entity.id, personId: id, state: "ACTIVE" } })) throw new Error(`Reviewer ${id} is not an active member of this company`);
    const own = await prisma.hqAccountLink.findMany({ where: { personId: id, validTo: null }, select: { adminUserId: true } });
    if (own.some((l) => decisions.get(l.adminUserId)?.approvedBy === id)) throw new Error("A reviewer cannot decide their own account");
  }

  const inputHash = digest({ ...input, entityId: entity.id });
  const key = { kind: "RECONCILE", inputHash, dryRun: !apply };
  const counts = { inventory: await inventory(prisma), accounts: {}, tasks: {}, linked: 0, imported: 0 };
  const system = (action, work) => runSystem({ prisma, deps, action, entityId: entity.id, work });
  let run = await prisma.hqTransitionRun.findUnique({ where: { kind_inputHash_dryRun: key } });
  const resumed = run?.state === "RUNNING" || run?.state === "INTERRUPTED" ? run.lastKey : null;
  const fresh = { state: "RUNNING", finishedAt: null, lastKey: resumed, counts: resumed ? run.counts : counts };
  run = run ? await prisma.hqTransitionRun.update({ where: { id: run.id }, data: fresh }) : await prisma.hqTransitionRun.create({ data: { ...key, ...fresh, changeReference: input.changeReference, targetEnvironment: input.environment } });
  const totals = run.counts;
  const add = (bucket, result) => { bucket[result] = (bucket[result] || 0) + 1; };

  // One version of one source row is mapped once, whoever runs it again.
  async function record(hq, tally, seen, { sourceType, sourceId, versionKey, result, reason, target, targetId = null, approvedBy = null }) {
    add(tally, result);
    if (!apply || seen.has(`${sourceId}:${versionKey}`)) return;
    await hq.db.hqLegacyMap.create({ data: { entityId: entity.id, sourceType, sourceId, versionKey, proposedTarget: target, targetId, result, reason: reason.slice(0, 500), approvedBy, runId: run.id } });
  }
  const mapped = async (db, sourceType, ids) => new Map((await db.hqLegacyMap.findMany({ where: { sourceType, sourceId: { in: ids } }, orderBy: { createdAt: "asc" } })).map((m) => [`${m.sourceId}:${m.versionKey}`, m]));

  async function accounts(hq, where, tally) {
    const rows = await hq.db.adminUser.findMany({ where, orderBy: { id: "asc" }, take: batch, select: { id: true, name: true, department: true, tier: true, status: true, isTeamLead: true } });
    const links = new Map((await hq.db.hqAccountLink.findMany({ where: { adminUserId: { in: rows.map((r) => r.id) }, validTo: null } })).map((l) => [l.adminUserId, l]));
    const seen = await mapped(hq.db, "ACCOUNT", rows.map((r) => r.id));
    for (const account of rows) {
      const decision = decisions.get(account.id);
      const versionKey = digest({ department: account.department, tier: account.tier, status: account.status, isTeamLead: account.isTeamLead, decision: decision || null }).slice(0, 32);
      const known = seen.get(`${account.id}:${versionKey}`);
      if (known) { add(tally, known.result === "APPLIED" ? "UNCHANGED" : known.result); continue; }
      const link = links.get(account.id);
      let outcome = suggest(account, link?.linkStatus === "VERIFIED" ? link.personId : null);
      if (decision && !link) {
        if (decision.action === "REJECT") outcome = { ...outcome, result: "REJECTED", reason: decision.reason };
        else if (account.status !== "ACTIVE") outcome = { ...outcome, result: "UNRESOLVED", reason: "The account is not active. Nothing was linked" };
        else {
          outcome = { ...outcome, result: "APPLIED", reason: decision.reason, targetId: apply ? await connect(hq, account, decision) : null };
          totals.linked += 1;
        }
      }
      await record(hq, tally, seen, { sourceType: "ACCOUNT", sourceId: account.id, versionKey, approvedBy: decision?.approvedBy || null, ...outcome });
    }
    return rows;
  }

  // A verified person with an active membership and no office: they reach
  // their own records only, until HQ appoints them.
  async function connect(hq, account, decision) {
    let personId = decision.personId;
    if (personId) {
      const person = await hq.db.hqPerson.findUnique({ where: { id: personId } });
      if (person?.status !== "ACTIVE") throw new Error(`Person ${personId} is not an active verified person`);
    } else {
      personId = (await hq.create("PERSON", { displayName: account.name, kind: decision.kind, status: "ACTIVE", primaryAccountId: account.id, verifiedBy: decision.approvedBy, verifiedAt: hq.now })).id;
    }
    await hq.create("ACCOUNT_LINK", { personId, adminUserId: account.id, validFrom: hq.now, linkStatus: "VERIFIED", verifiedBy: decision.approvedBy });
    if (!await hq.db.hqEntityMember.count({ where: { personId, entityId: entity.id, state: { not: "ENDED" } } })) await hq.create("MEMBERSHIP", { personId, kind: decision.kind, startAt: hq.now, state: "ACTIVE", employmentRef: input.changeReference.slice(0, 80) });
    await bumpEpoch(hq.db, { personIds: [personId] });
    return personId;
  }

  async function tasks(hq, where, tally) {
    const rows = await hq.db.task.findMany({ where: { ...where, hqWorkItemTaskId: null }, orderBy: { id: "asc" }, take: batch });
    const people = [...new Set(rows.flatMap((r) => [r.assigneeId, r.assignerId]).filter(Boolean))];
    const links = new Map((await hq.db.hqAccountLink.findMany({ where: { adminUserId: { in: people }, linkStatus: "VERIFIED", validTo: null } })).map((l) => [l.adminUserId, l.personId]));
    const terms = await hq.db.hqAppointment.findMany({ where: { entityId: entity.id, home: true, personId: { in: [...links.values()] } }, include: { officeRef: { select: { departmentId: true, unitId: true } } } });
    const active = new Set((await hq.db.hqEntityMember.findMany({ where: { entityId: entity.id, personId: { in: [...links.values()] }, state: "ACTIVE" }, select: { personId: true } })).map((m) => m.personId));
    const seen = await mapped(hq.db, "TASK", rows.map((r) => r.id));
    for (const task of rows) {
      const owner = links.get(task.assigneeId);
      const assigner = links.get(task.assignerId);
      const then = terms.filter((a) => a.personId === owner && a.officeRef.departmentId && a.startsAt <= task.assignedDate && (!a.endsAt || a.endsAt > task.assignedDate));
      const departments = new Set(then.map((a) => a.officeRef.departmentId));
      const why = !task.assigneeId ? "The task has no assignee" : !owner ? "The assignee has no verified HQ person yet" : !assigner ? "The person who assigned it has no verified HQ person yet" : departments.size !== 1 ? "The assignee's department when it was assigned is not recorded" : null;
      const versionKey = digest({ status: task.status, assigneeId: task.assigneeId, updatedAt: task.updatedAt, why }).slice(0, 32);
      const known = seen.get(`${task.id}:${versionKey}`);
      if (known) { add(tally, known.result); continue; }
      const target = { kind: "WORK", departmentId: why ? null : [...departments][0] };
      if (why) { await record(hq, tally, seen, { sourceType: "TASK", sourceId: task.id, versionKey, result: "UNRESOLVED", reason: why, target }); continue; }
      let targetId = null;
      if (apply) {
        const done = task.status === "COMPLETED";
        const present = active.has(owner);
        const unitId = new Set(then.map((a) => a.officeRef.unitId)).size === 1 ? then[0].officeRef.unitId : null;
        // No one is told about work they already had.
        const work = await hq.create("WORK", { taskId: task.id, title: task.title, description: task.description, departmentId: target.departmentId, unitId, ownerId: done || present ? owner : null, assignerId: assigner, projectId: task.projectId, state: done ? "COMPLETED" : present ? "ASSIGNED" : "NEEDS_ASSIGNMENT", dueAt: task.dueDate, completedAt: done ? task.updatedAt : null, overdueNotifiedAt: hq.now, sourceType: "LEGACY_TASK", sourceId: task.id });
        targetId = work.id;
      }
      totals.imported += 1;
      await record(hq, tally, seen, { sourceType: "TASK", sourceId: task.id, versionKey, result: "APPLIED", reason: "Assignee and department at the task date are verified", target, targetId });
    }
    return rows;
  }

  const order = [["ACCOUNT", accounts, "accounts"], ["TASK", tasks, "tasks"]];
  try {
    for (let pass = 1, since = null; pass <= PASSES; pass += 1) {
      const started = new Date();
      let touched = 0;
      for (const [name, step, bucket] of order) {
        const [stage, at] = pass === 1 && resumed ? resumed.split(/:(.*)/s) : [];
        if (stage === "TASK" && name === "ACCOUNT") continue;
        let after = stage === name ? at : "";
        for (;;) {
          const rows = await system("reconcile", async (hq) => {
            const tally = pass === 1 ? totals[bucket] : {};
            const got = await step(hq, { id: { gt: after }, ...(since ? { updatedAt: { gte: since } } : {}) }, tally);
            if (got.length) await hq.db.hqTransitionRun.update({ where: { id: run.id }, data: { lastKey: `${name}:${got.at(-1).id}`, counts: totals } });
            return got;
          });
          if (!rows.length) break;
          touched += rows.length;
          after = rows.at(-1).id;
          if (onBatch) await onBatch({ stage: name, after });
          if (rows.length < batch) break;
        }
      }
      // Rows edited while this pass ran are read again.
      if (pass > 1 && !touched) break;
      since = started;
      if (!apply) break;
    }
  } catch (error) {
    await prisma.hqTransitionRun.update({ where: { id: run.id }, data: { state: "INTERRUPTED" } }).catch(() => {});
    throw error;
  }
  const holds = {
    unresolved: (totals.accounts.UNRESOLVED || 0) + (totals.tasks.UNRESOLVED || 0),
    membersWithoutOffice: await prisma.hqEntityMember.count({ where: { entityId: entity.id, state: "ACTIVE", appointmentMemberIdList: { none: { state: "ACTIVE" } } } }),
  };
  const after = await inventory(prisma);
  const kept = ["accounts", "tasks"].every((n) => after[n].count >= totals.inventory[n].count);
  await prisma.hqTransitionRun.update({ where: { id: run.id }, data: { state: kept ? "COMPLETED" : "FAILED", finishedAt: new Date(), lastKey: null, watermark: new Date().toISOString(), counts: { ...totals, holds } } });
  return { ok: kept, applied: apply, runId: run.id, resumed: Boolean(resumed), counts: { ...totals, holds } };
}

if (require.main === module) main(({ prisma, deps, args }) => reconcile({ prisma, deps, input: readInput(args.input), apply: args.apply }));
module.exports = { reconcile, suggest, inventory, INPUT };
