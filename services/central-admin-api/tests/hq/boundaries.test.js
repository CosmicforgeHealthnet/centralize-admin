"use strict";

// Older broad powers and browser sessions at the HQ door: a tier, a section
// grant or a cookie gives nothing that an HQ appointment did not.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps } = require("./world");

test("older powers and browser sessions at the HQ door", async (t) => {
  const w = await createWorld({ env: { HQ_ENFORCEMENT: "true", CORS_ORIGINS: "https://admin.example.invalid" } });
  t.after(() => w.close());
  const { prisma } = w;
  const { operations } = require("../../src/modules/hq/registry");
  const step = steps(t);
  const s = {};
  const powers = (who) => prisma.adminUser.update({ where: { id: who.accountId }, data: { tier: "SUPER", isTeamLead: true, twoFactorEnabled: true } });

  await step("people take their posts", async () => {
    s.plain = await w.staff("D27", "Ada Plain");
    s.super = await w.staff("D27", "Sam Super");
    await powers(s.super);
    for (const section of ["accounts", "employees", "payroll", "documents"]) await prisma.adminSectionGrant.create({ data: { adminUserId: s.super.accountId, module: "hrm", section, mode: "EDIT", grantedBy: s.plain.accountId, reason: "Synthetic older right" } });
    s.outsider = await w.signIn((await prisma.adminUser.create({ data: { id: crypto.randomUUID(), email: "root@staff.example.invalid", name: "Root", password: "x", status: "ACTIVE", tier: "SUPER", twoFactorEnabled: true, mustChangePassword: false } })).id);
  });
  await step("a SUPER tier with every older section adds no HQ power at all", async () => {
    const open = [];
    for (const op of operations) {
      if (op.action.startsWith("self.")) continue;
      const shape = { headers: {}, body: op.method === "GET" ? undefined : {} };
      const path = op.path.replace(/\{\w+\}/g, crypto.randomUUID());
      const [plain, broad] = await Promise.all([s.plain, s.super].map((c) => c.raw(op.method, path, shape)));
      if (plain.status !== broad.status || plain.body?.code !== broad.body?.code) open.push(`${op.method} ${op.path}: ${plain.status} ${plain.body?.code} / ${broad.status} ${broad.body?.code}`);
    }
    assert.deepEqual(open, []);
    const grants = (id) => prisma.hqGrant.count({ where: { personId: id } });
    assert.equal(await grants(s.super.personId), await grants(s.plain.personId));
  });
  await step("a SUPER without an HQ record gets nothing, and cannot make themselves the Founder", async () => {
    for (const [method, path, body] of [["GET", "/departments"], ["GET", "/memberships"], ["POST", "/appointments", {}], ["POST", "/units", {}], ["GET", "/audit"]]) {
      const r = await s.outsider.raw(method, path, { body });
      assert.ok([400, 401, 403, 404].includes(r.status), `${method} ${path} ${r.status}`);
      assert.ok(!r.body?.data, path);
    }
    assert.equal(await prisma.hqAccountLink.count({ where: { adminUserId: s.outsider.accountId } }), 0);
  });
  await step("nobody can appoint a Founder or widen a Founder role through the API", async () => {
    const held = await prisma.hqAppointment.findFirst({ where: { personId: w.founder.personId, state: "ACTIVE" }, include: { officeRef: true } });
    const office = held.officeRef;
    const member = s.super.memberId;
    const before = await prisma.hqAppointment.count({ where: { officeId: office.id } });
    for (const who of [s.super, w.founder, w.alternate]) {
      const r = await who.raw("POST", "/appointments", { body: { memberId: member, officeId: office.id, home: false, term: { startsAt: new Date().toISOString(), endsAt: null }, reason: "Trying to take the office" } });
      assert.ok(r.status >= 400 && r.status < 500, `${who.name} ${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.equal(await prisma.hqAppointment.count({ where: { officeId: office.id } }), before);
  });
  await step("a browser session needs the trusted origin and its own CSRF token for every HQ write", async () => {
    const kept = { mode: process.env.AUTH_SESSION_MODE, cors: process.env.CORS_ORIGINS };
    const { getAuthRuntime } = require("../../src/shared/auth");
    Object.assign(process.env, { AUTH_SESSION_MODE: "dual", CORS_ORIGINS: "https://admin.example.invalid" });
    try {
      const { config } = await getAuthRuntime();
      const { csrfTokenFor } = require("../../src/shared/auth/session.service");
      const session = await prisma.adminSession.findUnique({ where: { id: s.plain.sessionId } });
      const send = (method, path, headers, body) => fetch(`${w.origin}/api/v1/hq${path}`, { method, headers: { cookie: `${config.cookie.accessName}=${s.plain.token}`, "x-hq-entity": w.entityId, "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...headers }, body: body && JSON.stringify(body) });
      const good = { origin: "https://admin.example.invalid", "x-csrf-token": csrfTokenFor(session) };
      const view = { name: "Mine", type: "WORK", filters: {} };
      assert.equal((await send("GET", "/me/home", {})).status, 200);
      for (const headers of [{}, { origin: good.origin }, { ...good, origin: "https://evil.example.invalid" }, { ...good, "x-csrf-token": "wrong" }]) assert.equal((await send("POST", "/me/views", headers, view)).status, 403);
      assert.equal(await prisma.hqSavedView.count({ where: { ownerId: s.plain.personId } }), 0);
      assert.equal((await send("POST", "/me/views", good, view)).status, 201);
    } finally { for (const [key, value] of [["AUTH_SESSION_MODE", kept.mode], ["CORS_ORIGINS", kept.cors]]) if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  await step("a body over the 10 KB limit is refused before anything reads it", async () => {
    const r = await s.plain.raw("POST", "/me/views", { body: { name: "Big", type: "WORK", filters: { q: "x".repeat(10_300) } } });
    assert.deepEqual([r.status, r.code], [413, "PAYLOAD_TOO_LARGE"]);
  });
});
