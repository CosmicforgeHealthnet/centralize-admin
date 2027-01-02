"use strict";

// Every older staff and HR route, read from the running code, tried by people
// whose older rights are as broad as possible and whose HQ role is not. A new
// route is included the moment it exists.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { createWorld, steps } = require("./world");

// Routes of a router, with the prefixes its source mounts them under.
function routesOf(file, prefix) {
  const source = fs.readFileSync(require.resolve(file), "utf8");
  const mounts = [...source.matchAll(/^router\.use\("(\/[\w-]+)"/gm)].map((m) => m[1]);
  const nested = [];
  const found = [];
  for (const layer of require(file).stack) {
    const routes = layer.route ? [["", layer]] : layer.handle?.stack ? layer.handle.stack.map((l) => [mounts[nested.length], l]) : [];
    if (!layer.route && layer.handle?.stack) nested.push(layer);
    for (const [mount, l] of routes) {
      assert.ok(l.route || !l.handle?.stack, "a deeper router needs this test to follow it");
      if (l.route) for (const method of Object.keys(l.route.methods)) found.push({ method: method.toUpperCase(), path: `${prefix}${mount}${l.route.path}`.replace(/\/$/, "") });
    }
  }
  assert.equal(nested.length, mounts.length, "every mounted router was read");
  return found;
}

// Not about staff HQ manages: recruitment stays with the older permission.
const OUTSIDE = /^\/api\/hrm\/hiring(\/|$)/;
// The caller's own data, or what the caller leads.
const OWN = /^\/api\/hrm\/[a-z]+\/(me|mine)\//;

test("older staff routes never widen what HQ allows", async (t) => {
  const w = await createWorld({ env: { HQ_ENFORCEMENT: "false" } });
  t.after(() => { process.env.HQ_ENFORCEMENT = "false"; return w.close(); });
  const { prisma } = w;
  const step = steps(t);
  const s = {};
  const routes = [...routesOf("../../src/modules/hrm/hrm.routes", "/api/hrm"), ...routesOf("../../src/modules/admin-users/admin-users.routes", "/api/admin-users")];
  const limited = routes.filter((r) => !OUTSIDE.test(r.path) && !OWN.test(r.path));
  const concrete = (path, id) => path.replace(/:(dept)/g, "FINANCE").replace(/:(\w+)/g, (_m, name) => (["eid", "docId"].includes(name) || path.includes(":employeeId/payslips/:id") && name === "id" ? crypto.randomUUID() : id));
  const all = async (who, id) => {
    const open = [];
    for (let i = 0; i < limited.length; i += 10) await Promise.all(limited.slice(i, i + 10).map(async ({ method, path }) => {
      const r = await who.raw(method, concrete(path, id), { root: true, ...(method === "GET" || method === "DELETE" ? {} : { body: {} }) });
      const code = r.body?.errors?.[0]?.code;
      if (r.status !== 403 || code !== "SCOPE_DENIED") open.push(`${method} ${path} -> ${r.status} ${code || ""}`);
    }));
    return open;
  };

  await step("people with broad older rights and narrow HQ roles exist", async () => {
    s.staff = await w.staff("D11", "Ada Broad");
    s.head = await w.staff("D11", "Hana Head", ["HEAD_OF_DEPARTMENT"], { kind: "HOD" });
    s.super = await w.staff("D11", "Sam Super");
    s.other = await prisma.adminUser.create({ data: { id: crypto.randomUUID(), email: "fin@staff.example.invalid", name: "Fin", password: "x", status: "ACTIVE", tier: "EMPLOYEE", department: "FINANCE", mustChangePassword: false } });
    const sections = [...new Set(limited.map((r) => r.path.split("/")[3]).filter((v) => v && !v.startsWith(":")))];
    for (const who of [s.staff, s.head]) {
      await prisma.adminUser.update({ where: { id: who.accountId }, data: { tier: "ADMIN", department: "HR", twoFactorEnabled: true } });
      for (const section of sections) await prisma.adminSectionGrant.create({ data: { adminUserId: who.accountId, module: "hrm", section, mode: "EDIT", grantedBy: s.other.id, reason: "Synthetic older right" } });
    }
    await prisma.adminUser.update({ where: { id: s.super.accountId }, data: { tier: "SUPER", twoFactorEnabled: true } });
  });

  await step("all of them were found", async () => {
    assert.deepEqual([routes.length, limited.length], [96, 84]);
  });
  await step("without a session none of them answers", async () => {
    const codes = await Promise.all(routes.map(async ({ method, path }) => (await fetch(`${w.origin}${concrete(path, s.other.id)}`, { method })).status));
    assert.deepEqual([...new Set(codes)], [401]);
  });
  await step("with enforcement an employee, a head of another department and a SUPER are refused on every one", async () => {
    process.env.HQ_ENFORCEMENT = "true";
    for (const who of [s.staff, s.head, s.super]) assert.deepEqual(await all(who, s.other.id), [], who.name);
  });
  await step("nobody's record changed", async () => {
    const after = await prisma.adminUser.findUnique({ where: { id: s.other.id } });
    assert.deepEqual([after.status, after.tier, after.department, after.updatedAt.getTime()], ["ACTIVE", "EMPLOYEE", "FINANCE", s.other.updatedAt.getTime()]);
  });
  await step("the older rights alone do reach them, so the refusals above came from HQ", async () => {
    process.env.HQ_ENFORCEMENT = "false";
    const spare = await prisma.adminUser.create({ data: { id: crypto.randomUUID(), email: "spare@staff.example.invalid", name: "Spare", password: "x", status: "ACTIVE", tier: "EMPLOYEE", department: "FINANCE", mustChangePassword: false } });
    assert.equal((await all(s.super, spare.id)).length, limited.length);
  });
});
