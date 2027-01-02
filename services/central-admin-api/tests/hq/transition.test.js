"use strict";

// Mapping existing accounts and tasks, seeds and the access comparison
// (Q01, Q04, Q06, Q07).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps } = require("./world");
const DEPARTMENTS = ["FINANCE", "DEVELOPMENT", "CUSTOMER_CARE", "MARKETING", "SOCIAL_MEDIA", "EXECUTIVE", "MANAGEMENT", "HR", "VERIFICATION", "RTC", "TELEMEDICINE", "OPERATIONS", "CF_MEET_OPERATIONS", null];

test("moving existing records into HQ", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  // Loaded after the harness has pointed the database at this test.
  const { reconcile } = require("../../scripts/hq/reconcile");
  const { compare } = require("../../scripts/hq/access-compare");
  const { seed, check } = require("../../scripts/hq/seed");
  const { prisma, deps } = w;
  const step = steps(t);
  const s = { accounts: {} };
  const base = { database: new URL(w.url).pathname.slice(1), environment: "STAGING", changeReference: "CHG-0002 synthetic transition" };
  const run = (extra = {}, options = {}) => reconcile({ prisma, deps, input: { ...base, ...extra }, ...options });
  const snapshot = async () => ({ people: await prisma.hqPerson.count(), members: await prisma.hqEntityMember.count(), offices: await prisma.hqAppointment.count(), grants: await prisma.hqGrant.count(), work: await prisma.hqWorkItem.count(), maps: await prisma.hqLegacyMap.count() });
  const ids = async () => JSON.stringify([await prisma.adminUser.findMany({ select: { id: true }, orderBy: { id: "asc" } }), await prisma.task.findMany({ select: { id: true, title: true, assigneeId: true, assignerId: true, status: true }, orderBy: { id: "asc" } })]);

  await step("older records of every department exist", async () => {
    for (const department of DEPARTMENTS) s.accounts[department] = await w.account(`Old ${department}`, { tier: department === "EXECUTIVE" ? "SUPER" : "EMPLOYEE", isTeamLead: department === "FINANCE", department });
    s.head = await w.staff("D11", "Hana Head", ["CHIEF_OFFICER"], { kind: "HOD" });
    s.known = await w.staff("D11", "Kato Known");
    const task = (title, data) => prisma.task.create({ data: { title, dueDate: new Date(Date.now() + 864e5), assignerId: s.head.accountId, ...data } });
    for (let i = 0; i < 7; i += 1) await task(`Clear ${i}`, { assigneeId: s.known.accountId, assignedDate: new Date(Date.now() + 1000) });
    await task("Done", { assigneeId: s.known.accountId, assignedDate: new Date(Date.now() + 1000), status: "COMPLETED" });
    await task("Before the appointment", { assigneeId: s.known.accountId, assignedDate: new Date(Date.now() - 90 * 864e5) });
    await task("Unknown person", { assigneeId: s.accounts.FINANCE });
    await task("Nobody", {});
    s.before = await ids();
  });
  await step("the wrong target is refused before anything is read", async () => {
    await assert.rejects(run({ database: "another_database" }), /different database/);
    await assert.rejects(run({ environment: "PRODUCTION" }), /serves STAGING/);
    await assert.rejects(run({ decisions: [{ accountId: s.head.accountId, action: "NEW_PERSON", approvedBy: s.head.personId, reason: "Approving myself" }] }), /own account/);
  });
  await step("a dry run counts everything and changes nothing", async () => {
    const before = await snapshot();
    const r = await run();
    assert.equal(r.ok, true);
    assert.equal(r.counts.accounts.PROPOSED, 9);
    assert.equal(r.counts.accounts.UNRESOLVED, 6); // five values without one answer, and the unlinked reviewer
    assert.deepEqual([r.counts.tasks.APPLIED, r.counts.tasks.UNRESOLVED], [8, 3]);
    assert.match(r.counts.inventory.tasks.checksum, /^[0-9a-f]{64}$/);
    assert.deepEqual(await snapshot(), before);
  });
  const decisions = () => ["FINANCE", "HR", "EXECUTIVE"].map((d) => ({ accountId: s.accounts[d], action: "NEW_PERSON", approvedBy: w.alternate.personId, reason: "Identity checked against the personnel file" })).concat({ accountId: s.accounts.RTC, action: "REJECT", approvedBy: w.alternate.personId, reason: "A shared account, not a person" });
  await step("an interrupted run resumes with the same run and no duplicates", async () => {
    let batches = 0;
    await assert.rejects(run({ decisions: decisions() }, { apply: true, batch: 5, onBatch: () => { batches += 1; if (batches === 5) throw new Error("synthetic interruption"); } }), /synthetic/);
    const stopped = await prisma.hqTransitionRun.findFirst({ where: { kind: "RECONCILE", dryRun: false } });
    assert.equal(stopped.state, "INTERRUPTED");
    assert.ok(stopped.lastKey);
    const r = await run({ decisions: decisions() }, { apply: true, batch: 5 });
    assert.equal(r.runId, stopped.id);
    assert.equal(r.resumed, true);
    assert.equal(r.counts.linked, 3);
    assert.equal(r.counts.imported, 8);
    s.after = await snapshot();
  });
  await step("nothing older was altered and no authority was created", async () => {
    assert.equal(await ids(), s.before);
    for (const d of ["FINANCE", "HR", "EXECUTIVE"]) {
      const link = await prisma.hqAccountLink.findFirst({ where: { adminUserId: s.accounts[d] } });
      assert.equal(await prisma.hqAppointment.count({ where: { personId: link.personId } }), 0);
      assert.equal(await prisma.hqGrant.count({ where: { personId: link.personId } }), 0);
      const person = await w.signIn(s.accounts[d]);
      assert.equal((await person.raw("GET", "/me/home")).status, 200);
      for (const path of [`/departments/${w.departments.D11}/staff`, "/departments", "/work", "/grants"]) { const r = await person.raw("GET", path); assert.ok([403, 404].includes(r.status) || r.data?.items?.length === 0, `${d} ${path} ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); }
    }
    assert.equal(await prisma.hqAccountLink.count({ where: { adminUserId: s.accounts.RTC } }), 0);
    const founders = await prisma.hqGrant.count({ where: { scopeRef: { relation: "GROUP" } } });
    assert.equal(founders, 2);
  });
  await step("imported work keeps its task, owner and outcome, and reaches its owner", async () => {
    const work = await prisma.hqWorkItem.findMany({ where: { sourceType: "LEGACY_TASK" } });
    assert.equal(work.length, 8);
    assert.equal(work.filter((x) => x.state === "COMPLETED").length, 1);
    assert.ok(work.every((x) => x.ownerId === s.known.personId && x.departmentId === w.departments.D11 && x.taskId === x.sourceId));
    const mine = await s.known.get("/work?mine=true&limit=100").catch(() => s.known.get("/work?limit=100"));
    assert.ok(mine.items.some((x) => x.title === "Clear 0"));
    assert.equal(await prisma.hqOutbox.count({ where: { type: "work.assigned", aggregateId: { in: work.map((x) => x.id) } } }), 0);
  });
  await step("a second full run changes nothing", async () => {
    const r = await run({ decisions: decisions() }, { apply: true });
    assert.equal(r.ok, true);
    assert.deepEqual([r.counts.linked, r.counts.imported], [0, 0]);
    assert.deepEqual(await snapshot(), s.after);
  });
  await step("a record edited meanwhile is queued again, once", async () => {
    await prisma.adminUser.update({ where: { id: s.accounts.MARKETING }, data: { department: "FINANCE" } });
    await run({ decisions: decisions() }, { apply: true });
    await run({ decisions: decisions() }, { apply: true });
    const maps = await prisma.hqLegacyMap.findMany({ where: { sourceId: s.accounts.MARKETING }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(maps.map((m) => m.proposedTarget.suggestedDepartment), ["D23", "D15"]);
    assert.equal(maps.length, 2);
  });
  await step("the evidence is readable only with the right permission", async () => {
    const { id } = await prisma.hqTransitionRun.findFirst({ where: { kind: "RECONCILE", dryRun: false } });
    assert.equal((await w.alternate.get(`/migration-runs/${id}`)).status, "COMPLETED");
    assert.ok([403, 404].includes((await s.known.fail("GET", `/migration-runs/${id}`)).status));
  });
  await step("the access comparison reports every gain and needs a reviewer for each", async () => {
    await prisma.adminSectionGrant.create({ data: { adminUserId: s.known.accountId, module: "hrm", section: "employees", mode: "VIEW", grantedBy: s.head.accountId } });
    const before = await snapshot();
    const r = await compare({ prisma, deps, ...base, changeReference: undefined });
    assert.equal(r.ok, false);
    assert.ok(r.rows.some((x) => x.accountId === s.head.accountId && x.kind === "EXPANSION" && x.scope === "D11"));
    assert.deepEqual(await snapshot(), before);
    const review = r.rows.filter((x) => x.kind === "EXPANSION").map(({ accountId, probe, scope }) => ({ accountId, probe, scope, reviewer: w.alternate.personId, reason: "Matches the approved appointment" }));
    const accepted = await compare({ prisma, deps, ...base, review, apply: true });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.totals.unreviewed, 0);
    assert.equal(await prisma.hqLegacyMap.count({ where: { runId: accepted.runId } }), accepted.rows.length);
    assert.equal(await prisma.hqGrant.count(), before.grants);
  });
  await step("seeding again inserts nothing and finds no drift", async () => {
    assert.deepEqual(check().problems, []);
    const r = await seed({ prisma, deps, ...base, apply: true });
    assert.equal(r.global.templates.created + r.global.actions.created + r.entities[0].roles.created + r.entities[0].policies.created + r.entities[0].types.created, 0);
    assert.deepEqual([r.global.templates.drift, r.entities[0].roles.drift], [[], []]);
    assert.equal(await prisma.hqDepartmentTemplate.count(), 40);
  });
});
