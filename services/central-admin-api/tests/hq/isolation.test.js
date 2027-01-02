"use strict";

// The department wall and the limits of every role (Q07, Q08, Q11, Q22).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps } = require("./world");
const { populate } = require("./company");

test("department wall and refusals", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma } = w;
  const { operations } = require("../../src/modules/hq");
  const resources = require("../../src/shared/hq/resources");
  const step = steps(t);
  const s = {};
  // Everything a command could leave behind.
  const state = async () => JSON.stringify({ events: await prisma.hqOutbox.count(), receipts: await prisma.hqReceipt.count(), allowed: await prisma.hqAuditEntry.count({ where: { decision: "ALLOW" } }) });
  const each = async (items, run, width = 8) => { const queue = [...items]; await Promise.all(Array.from({ length: width }, async () => { while (queue.length) await run(queue.shift()); })); };

  await step("all 40 departments are running", async () => {
    Object.assign(s, await populate(w));
    assert.equal(s.company.length, 40);
    s.heads = await Promise.all(s.company.map(async (c) => Object.assign(await w.signIn(c.head.accountId), c.head)));
    s.staff = await Promise.all(s.company.map(async (c) => Object.assign(await w.signIn(c.people[0].accountId), c.people[0])));
  });

  await step("each head and each employee sees only their own department", async () => {
    await each([...s.heads.map((p) => [p, true]), ...s.staff.map((p) => [p, false])], async ([person, head]) => {
      const mine = person.departmentId;
      for (const path of ["/work?limit=100", "/requests?limit=100", `/units?departmentId=${mine}&limit=100`, "/departments?limit=100", "/decisions/pending?limit=100"]) {
        const r = await person.raw("GET", path);
        if (r.status === 403) { assert.equal(head, false, `${person.name} ${path}`); continue; }
        assert.equal(r.status, 200, `${person.name} ${path} ${JSON.stringify(r.body).slice(0, 200)}`);
        const text = JSON.stringify(r.body);
        for (const other of s.company) if (other.department.id !== mine) assert.ok(!text.includes(`Secret ${other.department.code} `) && !text.includes(other.department.id), `${person.name} ${path} shows ${other.department.code}`);
      }
      if (!head) for (const item of (await person.get("/work?limit=100")).items) assert.equal(item.unitId ?? person.unitId, person.unitId);
      const found = await person.raw("GET", "/search?q=Secret&limit=50");
      assert.equal(found.status, 200, JSON.stringify(found.body).slice(0, 200));
      const codes = new Set([...JSON.stringify(found.body).matchAll(/Secret (D\d\d)/g)].map((m) => m[1]));
      assert.deepEqual([...codes].filter((c) => c !== person.code), [], person.name);
      assert.ok(codes.size > 0, `${person.name} finds their own work`);
    });
  });
  await step("a page costs a bounded number of statements, however many rows it has", async () => {
    const { Client } = require("pg");
    const original = Client.prototype.query;
    const head = s.heads[3];
    for (const path of ["/work", "/requests", "/decisions/pending", `/departments/${head.departmentId}/staff`, "/departments", `/units?departmentId=${head.departmentId}`, "/me/inbox", "/me/home", "/search?q=Secret"]) {
      let count = 0;
      Client.prototype.query = function counted(...args) { count += 1; return original.apply(this, args); };
      try { assert.equal((await head.raw("GET", path)).status, 200, path); } finally { Client.prototype.query = original; }
      assert.ok(count <= 60, `${path} used ${count} statements`);
    }
  });
  await step("a direct link to another department answers as if it did not exist", async () => {
    const next = (i) => s.company[(i + 1) % 40];
    await each(s.company.map((_, i) => i), async (i) => {
      const other = next(i);
      const work = await prisma.hqWorkItem.findFirst({ where: { departmentId: other.department.id } });
      const request = await prisma.hqRequest.findFirst({ where: { departmentId: other.department.id } });
      for (const person of [s.heads[i], s.staff[i]]) {
        for (const path of [`/work/${work.id}`, `/work/${work.id}/timeline`, `/requests/${request.id}`, `/departments/${other.department.id}`, `/departments/${other.department.id}/staff`]) {
          const r = await person.fail("GET", path);
          assert.ok([403, 404].includes(r.status), `${person.name} ${path} ${r.status}`);
          assert.ok(!JSON.stringify(r.body).includes("Secret"));
        }
        const r = await person.fail("POST", `/work/${work.id}/cancel`, { body: { reason: "Not my department" }, ifMatch: 1 });
        assert.ok([403, 404].includes(r.status));
      }
      assert.equal((await prisma.hqWorkItem.findUnique({ where: { id: work.id } })).version, 1);
    });
  });
  await step("every readable record type is refused to an unrelated employee", async () => {
    const outsider = s.staff[22];
    let checked = 0;
    for (const op of operations.filter((o) => o.method === "GET" && o.resource && /^\/[a-z-]+\/\{id\}$/.test(o.path))) {
      const { delegate, tenant } = resources.get(op.resource);
      const rows = await prisma[delegate].findMany({ where: { ...(tenant ? { entityId: w.entityId } : {}) }, take: 3, orderBy: { id: "asc" } });
      for (const row of rows) {
        const shared = row.departmentId === outsider.departmentId || [row.ownerId, row.requesterId, row.personId, row.assigneeId].includes(outsider.personId);
        const r = await outsider.raw("GET", op.path.replace("{id}", row.id));
        if (r.status === 200 && !shared) assert.ok(["REQUEST_TYPE", "TEMPLATE", "ENTITY", "SERVICE", "CALENDAR", "DEPARTMENT"].includes(op.resource) && !JSON.stringify(r.body).includes("Secret"), `${op.id} opened ${op.resource}`);
        checked += 1;
      }
    }
    assert.ok(checked >= 15, `only ${checked} records were checked`);
  });
  await step("the designated Founder sees every department", async () => {
    const seen = new Set();
    for (let cursor = ""; ;) {
      const r = await w.founder.raw("GET", `/departments?limit=100${cursor}`);
      r.data.items.forEach((d) => seen.add(d.code));
      if (!r.meta?.nextCursor) break;
      cursor = `&cursor=${encodeURIComponent(r.meta.nextCursor)}`;
    }
    assert.equal(seen.size, 40);
    const items = [];
    for (let cursor = ""; ;) {
      const r = await w.founder.raw("GET", `/work?limit=100${cursor}`);
      items.push(...r.data.items);
      if (!r.meta?.nextCursor) break;
      cursor = `&cursor=${encodeURIComponent(r.meta.nextCursor)}`;
    }
    for (const { department } of s.company) assert.equal(items.filter((x) => x.departmentId === department.id).length, 6, department.code);
  });

  // Every rule common to all operations is proven in catalogue.test.js.
  await step("every role is refused every operation outside its published actions", async () => {
    const { validRequest } = require("./requests");
    const { BASELINE } = require("../../src/shared/auth/hq-policy");
    const own = new Set(Object.values(BASELINE).flat());
    const roles = await prisma.hqRoleVersion.findMany({ where: { entityId: w.entityId, state: "PUBLISHED" }, include: { roleActionRoleVersionIdList: true }, orderBy: { roleKey: "asc" } });
    assert.equal(roles.length, 19);
    const before = await state();
    const wrong = [];
    let checked = 0;
    let expected = 0;
    for (const [i, role] of roles.entries()) {
      // The second employee of a department holds this role and no other.
      const person = s.company[i].people[1];
      await prisma.hqGrant.updateMany({ where: { personId: person.personId }, data: { revokedAt: new Date() } });
      const { departmentId, unitId } = person;
      const scope = await prisma.hqScope.create({ data: { entityId: w.entityId, environment: "STAGING", classification: "RESTRICTED", purpose: "Synthetic test", relation: role.scopeClass === "UNIT" ? "UNIT" : role.scopeClass === "DEPARTMENT" ? "DEPARTMENT" : "ENTITY", ...(role.scopeClass === "UNIT" ? { departmentId, unitId } : role.scopeClass === "DEPARTMENT" ? { departmentId } : {}), canonicalKey: `test:${role.roleKey}` } });
      await prisma.hqGrant.create({ data: { entityId: w.entityId, personId: person.personId, appointmentId: person.appointmentId, roleVersionId: role.id, scopeId: scope.id, sourceKind: "BOOTSTRAP", purpose: "Synthetic test", reason: "Synthetic test", startsAt: new Date(Date.now() - 60_000) } });
      await prisma.hqPerson.update({ where: { id: person.personId }, data: { policyEpoch: { increment: 1 } } });
      const client = await w.signIn(person.accountId);
      const held = new Set(role.roleActionRoleVersionIdList.map((a) => a.actionKey));
      assert.ok(held.size, role.roleKey);
      const list = operations.filter((o) => !own.has(o.action) && !held.has(o.action));
      expected += list.length;
      await each(list, async (op) => {
        const request = validRequest(op);
        const r = await client.raw(request.method, request.path, op.write ? { body: request.body, ifMatch: 1 } : {});
        if (r.status === 403 && r.code === "SCOPE_DENIED") checked += 1; else wrong.push(`${role.roleKey} ${op.id}: ${r.status} ${r.code}`);
      });
    }
    t.diagnostic(`wrong role: ${checked} of ${expected} role and operation pairs refused`);
    assert.deepEqual(wrong, []);
    assert.equal(checked, expected);
    assert.equal(await state(), before);
  });
});
