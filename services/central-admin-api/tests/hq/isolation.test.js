"use strict";

// The department wall and the refusal of every operation (Q07, Q08, Q11, Q22).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps } = require("./world");
const { populate } = require("./company");

// A minimal value for one JSON schema, so a request passes validation.
function sample(schema, root = schema) {
  if (!schema) return "x";
  if (schema.$ref) return sample(root.$defs?.[schema.$ref.split("/").pop()], root);
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf || schema.oneOf) return sample((schema.anyOf || schema.oneOf)[0], root);
  const type = [schema.type].flat()[0];
  if (type === "object") return Object.fromEntries((schema.required || []).map((k) => [k, k === "endsAt" ? new Date(Date.now() + 2 * 864e5).toISOString() : sample(schema.properties[k], root)]));
  if (type === "array") return Array.from({ length: Math.max(schema.minItems || 0, 0) }, () => sample(schema.items, root));
  if (type === "integer" || type === "number") return Math.max(schema.minimum ?? 1, 1);
  if (type === "boolean") return true;
  if (schema.format === "uuid") return crypto.randomUUID();
  if (schema.format === "date-time") return new Date(Date.now() + 864e5).toISOString();
  if (schema.format === "date") return new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const known = ["NGN", "NG", "Africa/Lagos", "2026-01-01", "09:00", "1000", "a".repeat(64), "WORK", "ABC", "synthetic.value", "synthetic-value", "Synthetic value for a test"];
  const fits = (v) => (!schema.pattern || new RegExp(schema.pattern, "u").test(v)) && v.length >= (schema.minLength || 0) && v.length <= (schema.maxLength || 1e6);
  return (schema.pattern ? known : [...known].reverse()).find(fits) ?? "Synthetic value for a test";
}

test("department wall and refusals", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma } = w;
  const { z } = require("../../src/shared/hq/values");
  const { operations } = require("../../src/modules/hq");
  const resources = require("../../src/shared/hq/resources");
  const step = steps(t);
  const s = {};
  // Everything a command could leave behind.
  const state = async () => JSON.stringify({ events: await prisma.hqOutbox.count(), receipts: await prisma.hqReceipt.count(), allowed: await prisma.hqAuditEntry.count({ where: { decision: "ALLOW" } }) });
  const each = async (items, run, width = 8) => { const queue = [...items]; await Promise.all(Array.from({ length: width }, async () => { while (queue.length) await run(queue.shift()); })); };
  const filled = (op, id = crypto.randomUUID()) => op.path.replace(/\{(\w+)\}/g, (_, k) => (k === "type" ? "WORK" : id));
  const headers = { ifMatch: 1 };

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

  await step("every operation refuses a missing session", async () => {
    await each(operations, async (op) => {
      const response = await fetch(`${w.origin}/api/v1/hq${filled(op)}`, { method: op.method, headers: { "content-type": "application/json" }, ...(op.write ? { body: "{}" } : {}) });
      const body = await response.json();
      assert.equal(response.status, 401, op.id);
      assert.equal(body.code || body.errors?.[0]?.code, "SESSION_REQUIRED", op.id);
      assert.match(response.headers.get("cache-control"), /no-store/, op.id);
    });
  });
  // One synthetic person holding every action, so each rule can be reached.
  await step("every operation refuses unknown fields, missing keys and missing versions", async () => {
    const role = await prisma.hqRoleVersion.create({ data: { entityId: w.entityId, roleKey: "TEST_EVERYTHING", revision: 1, name: "Test only", scopeClass: "ENTITY", assignable: "RESERVED", rationale: "Synthetic test role", state: "DRAFT" } });
    await prisma.hqRoleAction.createMany({ data: require("../../src/modules/hq/actions").all().map((a) => ({ roleVersionId: role.id, actionKey: a.key })) });
    await prisma.hqRoleVersion.update({ where: { id: role.id }, data: { state: "PUBLISHED", effectiveAt: new Date() } });
    const scope = await prisma.hqScope.create({ data: { entityId: w.entityId, environment: "STAGING", classification: "RESTRICTED", purpose: "Synthetic test", relation: "ENTITY", canonicalKey: "test:everything" } });
    // Several people, so the per-person request limit is never the answer.
    const pool = s.company.slice(0, 8).map((c) => c.people[1]);
    for (const person of pool) await prisma.hqGrant.create({ data: { entityId: w.entityId, personId: person.personId, appointmentId: person.appointmentId, roleVersionId: role.id, scopeId: scope.id, sourceKind: "BOOTSTRAP", purpose: "Synthetic test", reason: "Synthetic test", startsAt: new Date(Date.now() - 60_000) } });
    await prisma.hqPerson.updateMany({ where: { id: { in: pool.map((p) => p.personId) } }, data: { policyEpoch: { increment: 1 } } });
    const turns = async (options) => { const clients = await Promise.all(pool.map((p) => w.signIn(p.accountId, options))); let n = 0; return { fail: (...args) => clients[(n += 1) % clients.length].fail(...args) }; };
    s.every = await turns();
    s.stale = await turns({ mfa: false });
    const before = await state();
    await each(operations, async (op) => {
      const query = await s.every.fail(op.method, `${filled(op)}?notAField=1`, op.write ? { body: {}, ...headers } : {});
      assert.equal(query.code, "INVALID_INPUT", op.id);
      if (!op.write) return;
      if (op.hasBody) assert.equal((await s.every.fail(op.method, filled(op), { body: { notAField: 1 }, ...headers })).code, "INVALID_INPUT", op.id);
      assert.equal((await s.every.fail(op.method, filled(op), { body: op.hasBody ? sample(z.toJSONSchema(op.body, { io: "input", unrepresentable: "any" })) : undefined, key: "short", ...headers })).code, "INVALID_INPUT", op.id);
      if (op.match) assert.equal((await s.every.fail(op.method, filled(op), { body: op.hasBody ? {} : undefined })).code, "PRECONDITION_REQUIRED", op.id);
    });
    assert.equal(await state(), before);
  });
  await step("every sensitive operation needs a recent two-factor confirmation", async () => {
    const before = await state();
    const sensitive = operations.filter((o) => o.mfa);
    let reached = 0;
    const missed = [];
    await each(sensitive, async (op) => {
      const body = op.hasBody ? sample(z.toJSONSchema(op.body, { io: "input", unrepresentable: "any" })) : undefined;
      const required = Object.entries(z.toJSONSchema(op.query, { io: "input", unrepresentable: "any" })).find(([k]) => k === "required")?.[1] || [];
      const shape = z.toJSONSchema(op.query, { io: "input", unrepresentable: "any" }).properties || {};
      const query = required.map((k) => `${k}=${encodeURIComponent(k === "from" ? new Date(Date.now() - 864e5).toISOString() : sample(shape[k]))}`).join("&");
      const r = await s.stale.fail(op.method, `${filled(op)}${query ? `?${query}` : ""}`, op.write ? { body, ...headers } : {});
      if (r.code === "INVALID_INPUT") { missed.push(op.id); return; } // a cross-field rule this sample does not meet
      assert.equal(r.code, "MFA_STEP_UP_REQUIRED", `${op.id} ${JSON.stringify(r.body).slice(0, 200)}`);
      reached += 1;
    });
    t.diagnostic(`two-factor rule reached on ${reached} of ${sensitive.length} sensitive operations; input rule came first on: ${missed.join(", ") || "none"}`);
    assert.ok(reached >= sensitive.length * 0.9, `${reached} of ${sensitive.length}`);
    assert.equal(await state(), before);
  });
  await step("every record operation hides an absent record", async () => {
    let reached = 0;
    const missed = [];
    const list = operations.filter((o) => o.resource && o.subject && o.path.includes("{id}"));
    await each(list, async (op) => {
      const body = op.hasBody ? sample(z.toJSONSchema(op.body, { io: "input", unrepresentable: "any" })) : undefined;
      const r = await s.every.fail(op.method, filled(op), op.write ? { body, ...headers } : {});
      if (r.code === "INVALID_INPUT") { missed.push(op.id); return; }
      assert.equal(r.code, "RESOURCE_NOT_FOUND", `${op.id} ${JSON.stringify(r.body).slice(0, 200)}`);
      reached += 1;
    });
    t.diagnostic(`absent record reached on ${reached} of ${list.length} record operations; input rule came first on: ${missed.join(", ") || "none"}`);
    assert.ok(reached >= list.length * 0.9, `${reached} of ${list.length}`);
  });
  await step("every operation outside an employee's own rights is refused", async () => {
    const { BASELINE } = require("../../src/shared/auth/hq-policy");
    const own = new Set([...Object.values(BASELINE).flat(), ...(require("../../src/modules/hq/seed/roles").ROLES.find((r) => r.key === "QUEUE_SPECIALIST").allow)]);
    const before = await state();
    let reached = 0;
    const missed = [];
    await each(operations.filter((o) => !own.has(o.action)), async (op) => {
      const body = op.hasBody ? sample(z.toJSONSchema(op.body, { io: "input", unrepresentable: "any" })) : undefined;
      const r = await s.staff[5 + (reached % 8)].fail(op.method, filled(op), op.write ? { body, ...headers } : {});
      if (r.code === "INVALID_INPUT") { missed.push(op.id); return; }
      assert.equal(r.code, "SCOPE_DENIED", op.id);
      reached += 1;
    });
    t.diagnostic(`role refusal reached on ${reached} operations`);
    assert.ok(reached > 100);
    assert.equal(await state(), before);
  });
});
