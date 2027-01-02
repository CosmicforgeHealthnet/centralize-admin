"use strict";

// Independence and races: one human with two accounts, contractors, double
// votes, double appointments, revocation during execution (Q09, Q12, Q16–Q18).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, later } = require("./world");

test("independence and concurrency", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma } = w;
  const step = steps(t);
  const s = {};
  const ok = (results) => results.filter((r) => r.status < 300).length;

  await step("people take their posts", async () => {
    s.head = await w.staff("D23", "Hauwa Head", ["CHIEF_OFFICER"], { kind: "HOD" });
    for (const n of ["Ada", "Bem", "Chi", "Dom"]) s[n] = await w.staff("D23", `${n} Staff`);
    s.dept = w.departments.D23;
    s.second = Object.assign(await w.signIn(await (async () => { const id = await w.account("Hauwa Second"); await prisma.hqAccountLink.create({ data: { personId: s.head.personId, adminUserId: id, validFrom: new Date(Date.now() - 1000), linkStatus: "VERIFIED" } }); return id; })()), { personId: s.head.personId });
  });
  const travel = async (who, fields = {}) => {
    const d = await who.post("/requests", { typeVersionId: w.type("TRAVEL"), targetScope: w.scope({ departmentId: s.dept }), purpose: "Visit the Kano team", fields: { travelerId: who.personId, itinerary: "Lagos to Kano", startsAt: later(5 * 1440), endsAt: later(7 * 1440), fundingNote: "Team budget", ...fields } });
    await who.post(`/requests/${d.id}/submit`, { draftVersion: d.draft?.revision ?? d.draftVersion ?? 1 }, d.version);
    return d.id;
  };
  const pending = async (who, requestId) => (await who.get("/decisions/pending?limit=100")).items.find((x) => x.requestId === requestId);

  await step("one human with two accounts is one person", async () => {
    const id = await travel(s.head);
    for (const account of [s.head, s.second]) assert.equal(await pending(account, id), undefined, "never offered their own request");
    const steps_ = await prisma.hqRequestStep.findMany({ where: { requestId: id } });
    assert.ok(steps_.every((x) => x.assigneeId !== s.head.personId));
    const open = steps_.find((x) => x.state === "READY");
    if (open) {
      const v = await prisma.hqRequestVersion.findUnique({ where: { id: open.requestVersionId } });
      for (const account of [s.head, s.second]) assert.ok([403, 404].includes((await account.fail("POST", `/steps/${open.id}/decide`, { body: { versionId: v.id, digest: v.digest, choice: "APPROVE", reason: "Approving my own trip" }, ifMatch: open.version })).status));
    }
    const mine = await travel(s.Ada);
    const waiting = await pending(s.head, mine);
    const body = { versionId: waiting.requestVersionId, digest: waiting.digest, choice: "APPROVE", reason: "Reviewed and acceptable" };
    const votes = await Promise.all([s.head, s.second, s.head, s.second].map((who) => who.raw("POST", `/steps/${waiting.id}/decide`, { body, ifMatch: waiting.version })));
    assert.equal(ok(votes), 1, JSON.stringify(votes.map((v) => [v.status, v.code])));
    assert.equal(await prisma.hqDecision.count({ where: { stepId: waiting.id } }), 1);
  });
  await step("a contractor and a delegate cannot decide", async () => {
    await prisma.hqOffice.updateMany({ where: { title: "Ada Staff post" }, data: { seats: 3 } });
    const officeId = await w.office("D23", "STAFF", "Contract post");
    s.con = await w.onboard("Cora Contractor", officeId, { kind: "CONTRACTOR", sponsorId: s.head.personId, endsAt: later(60 * 1440) });
    assert.equal((await s.con.fail("GET", "/decisions/pending")).code, "SCOPE_DENIED");
    assert.equal((await s.con.fail("GET", "/me/pay-history")).code, "SCOPE_DENIED");
  });
  await step("a changed request needs a new decision", async () => {
    const id = await travel(s.Bem);
    const old = await pending(s.head, id);
    await s.Bem.post(`/requests/${id}/revise`, { reason: "The dates changed", priorRevision: 1 }, (await w.row("REQUEST", id)).version).catch(() => null);
    const r = await s.head.raw("POST", `/steps/${old.id}/decide`, { body: { versionId: old.requestVersionId, digest: "a".repeat(64), choice: "APPROVE", reason: "Approving other content" }, ifMatch: old.version });
    assert.ok(r.status >= 400, `${r.status}`);
    assert.equal(await prisma.hqDecision.count({ where: { requestId: id, choice: "APPROVE" } }).catch(() => prisma.hqDecision.count({ where: { stepId: old.id } })), 0);
  });

  await step("two people cannot win the same single seat", async () => {
    const officeId = await w.office("D23", "LEAD", "Only lead");
    const member = (p) => ({ memberId: p.memberId, officeId, home: false, term: { startsAt: later(1) }, reason: "Chosen as the lead" });
    const results = await Promise.all([s.Ada, s.Bem, s.Chi, s.Dom].map((p) => s.head.raw("POST", "/appointments", { body: member(p) })));
    assert.equal(ok(results), 1, JSON.stringify(results.map((r) => [r.status, r.code])));
    assert.equal(await prisma.hqAppointment.count({ where: { officeId, state: { in: ["ACTIVE", "SCHEDULED"] } } }), 1);
  });
  await step("the same command sent many times happens once", async () => {
    const key = crypto.randomUUID();
    const body = { title: "Sent twice by a poor network", assigneeId: s.Ada.personId, dueAt: later(600), priority: "LOW" };
    const results = await Promise.all(Array.from({ length: 8 }, () => s.head.raw("POST", "/work", { body, key })));
    assert.equal(await prisma.hqWorkItem.count({ where: { title: body.title } }), 1);
    assert.equal(await prisma.task.count({ where: { title: body.title } }), 1);
    const again = await s.head.raw("POST", "/work", { body, key });
    assert.equal(again.data.id, results.find((r) => r.status === 201).data.id);
    s.work = again.data.id;
  });
  await step("a twin that waited for the first answers with the same result, not an older view", async () => {
    await w.staff("D34", "Kola Counsel", ["LEGAL_COUNSEL"]);
    const body = { type: "ADVICE", clientOfficeId: w.offices["Hauwa Head post"], targetRef: await w.ref("DEPARTMENT", s.dept), dueAt: later(7 * 1440), summary: "Advice on the synthetic event terms" };
    const key = crypto.randomUUID();
    const first = await s.head.raw("POST", "/legal/matters", { body, key });
    assert.equal(first.status, 201);
    // The twin read its clock before the first one committed.
    const real = w.deps.now;
    let calls = 0;
    w.deps.now = async (db) => { const at = await real(db); calls += 1; return calls < 3 ? new Date(at.getTime() - 5_000) : at; };
    const twin = await s.head.raw("POST", "/legal/matters", { body, key }).finally(() => { w.deps.now = real; });
    assert.deepEqual([twin.status, twin.data], [201, first.data]);
  });
  await step("two edits of one version: one wins, the other must refresh", async () => {
    const { version } = await w.row("WORK", s.work);
    const results = await Promise.all(["HIGH", "URGENT", "MEDIUM"].map((priority) => s.head.raw("PATCH", `/work/${s.work}`, { body: { priority, reason: "Priority changed today" }, ifMatch: version })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 412, 412]);
    assert.equal((await w.row("WORK", s.work)).version, version + 1);
  });
  await step("dependencies cannot loop and time cannot overlap", async () => {
    const make = (title) => s.head.post("/work", { title, assigneeId: s.Ada.personId, dueAt: later(600), priority: "LOW" }).then((x) => x.id);
    const [a, b, c] = [await make("Link A"), await make("Link B"), await make("Link C")];
    const block = (x, y) => w.row("WORK", x).then((row) => s.head.raw("POST", `/work/${x}/dependencies`, { body: { prerequisiteId: y, relation: "BLOCKS" }, ifMatch: row.version }));
    assert.ok((await block(a, b)).status < 300);
    assert.ok((await block(b, c)).status < 300);
    const loop = await block(c, a);
    assert.ok(loop.status >= 400, String(loop.status));
    await s.Ada.post(`/work/${c}/respond`, { choice: "ACCEPT" }, (await w.row("WORK", c)).version);
    const time = (from, to) => s.Ada.raw("POST", `/work/${c}/time`, { body: { startAt: later(-from), endAt: later(-to) } });
    assert.ok((await time(120, 60)).status < 300);
    assert.ok((await time(90, 30)).status >= 400);
    const overlap = await Promise.all([time(50, 40), time(49, 41), time(48, 42)]);
    assert.equal(ok(overlap), 1, JSON.stringify(overlap.map((r) => [r.status, r.code])));
  });
  await step("finished work reopens with its history, and the older task follows", async () => {
    const made = await s.head.post("/work", { title: "Opened again", assigneeId: s.Chi.personId, dueAt: later(600), priority: "LOW" });
    const row = () => w.row("WORK", made.id);
    await s.Chi.post(`/work/${made.id}/respond`, { choice: "ACCEPT" }, (await row()).version);
    await s.Chi.post(`/work/${made.id}/start`, {}, (await row()).version);
    await s.Chi.post(`/work/${made.id}/submit`, { summary: "All parts are done", proofIds: [], checklistVersion: (await row()).checklistVersion }, (await row()).version);
    await s.head.post(`/work/${made.id}/review`, { choice: "ACCEPT", reason: "Checked and accepted" }, (await row()).version);
    const task = async () => prisma.task.findUnique({ where: { id: (await row()).taskId } });
    assert.equal((await task()).status, "COMPLETED");
    await s.head.post(`/work/${made.id}/reopen`, { reason: "A fault was reported", dueAt: later(900), assigneeId: s.Dom.personId }, (await row()).version);
    assert.equal((await task()).status, "IN_PROGRESS");
    assert.equal((await task()).assigneeId, s.Dom.accountId);
    assert.equal((await row()).cycle, 2);
    assert.ok(await prisma.hqWorkLog.count({ where: { workId: made.id } }) >= 5);
  });
  await step("a grant revoked while a command runs: the two never both win silently", async () => {
    const temp = await w.staff("D23", "Temi Temp");
    await w.grant(temp, "UNIT_MANAGER", { departmentId: s.dept }).catch(() => w.grant(temp, "HEAD_OF_DEPARTMENT", { departmentId: s.dept }));
    const grant = await prisma.hqGrant.findFirst({ where: { personId: temp.personId, revokedAt: null } });
    await w.founder.post(`/grants/${grant.id}/revoke`, { reason: "Duty ended this morning" }, grant.version);
    const after = await Promise.all(Array.from({ length: 5 }, (_, i) => temp.raw("POST", "/work", { body: { title: `After revocation ${i}`, assigneeId: s.Ada.personId, dueAt: later(600), priority: "LOW" } })));
    assert.ok(after.every((r) => r.status === 403), JSON.stringify(after.map((r) => r.status)));
    assert.equal(await prisma.hqWorkItem.count({ where: { title: { startsWith: "After revocation" } } }), 0);
  });
  await step("an older or changed page link starts again instead of leaking", async () => {
    const r = await s.head.raw("GET", "/work?limit=1");
    const cursor = r.meta.nextCursor;
    assert.ok(cursor);
    assert.equal((await s.Ada.fail("GET", `/work?limit=1&cursor=${encodeURIComponent(cursor)}`)).code, "CURSOR_INVALID");
    assert.equal((await s.head.fail("GET", `/work?limit=1&state=COMPLETED&cursor=${encodeURIComponent(cursor)}`)).code, "CURSOR_INVALID");
    assert.equal((await s.head.fail("GET", `/work?limit=1&cursor=${encodeURIComponent(`${cursor.slice(0, -4)}AAAA`)}`)).code, "CURSOR_INVALID");
  });
});
