"use strict";

// The older HR and admin endpoints: no deletion, no surviving session, no
// bypass of HQ, no unproven payment (Q08, Q11, Q14).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, later } = require("./world");

test("older entry points", async (t) => {
  const w = await createWorld({ env: { HQ_ENFORCEMENT: "false" } });
  t.after(() => w.close());
  const { prisma } = w;
  const s = {};
  const step = steps(t);
  const account = (name, data = {}) => prisma.adminUser.create({ data: { id: crypto.randomUUID(), email: `${name}@staff.example.invalid`, name, password: "x", status: "ACTIVE", tier: "EMPLOYEE", mustChangePassword: false, ...data } });
  const call = (who, method, path, body) => who.raw(method, path, { root: true, body });
  const code = (r) => r.body?.errors?.[0]?.code;
  const enforce = (on) => { process.env.HQ_ENFORCEMENT = String(on); };
  t.after(() => enforce(false));

  await step("people exist on both sides", async () => {
    s.hr = await w.signIn((await account("super", { tier: "SUPER", twoFactorEnabled: true })).id);
    s.exec = await w.signIn((await account("exec", { tier: "EXECUTIVE", department: "HR" })).id);
    s.admin = await w.signIn((await account("devadmin", { tier: "ADMIN", department: "DEVELOPMENT", twoFactorEnabled: true })).id);
    s.dev = await account("dev", { department: "DEVELOPMENT" });
    s.fin = await account("fin", { department: "FINANCE" });
    s.head = await w.staff("D11", "Hana Head", ["CHIEF_OFFICER"], { kind: "HOD" });
    for (const n of ["One", "Two", "Three", "Four"]) s[n] = await w.staff("D11", `Staff ${n}`, ["QUEUE_SPECIALIST"]);
  });

  await step("an account cannot be deleted by any role or route", async () => {
    await prisma.task.create({ data: { title: "Keep me", assigneeId: s.dev.id, assignerId: s.fin.id, dueDate: new Date() } });
    const r = await call(s.hr, "DELETE", `/api/hrm/accounts/${s.dev.id}`);
    assert.equal(r.status, 405);
    assert.equal(code(r), "RETENTION_PROTECTED");
    assert.equal((await call(s.admin, "DELETE", `/api/hrm/accounts/${s.dev.id}`)).status, 403);
    assert.equal(await prisma.task.count({ where: { assigneeId: s.dev.id } }), 1);
    await assert.rejects(prisma.adminUser.delete({ where: { id: s.dev.id } }));
    assert.ok(await prisma.adminUser.findUnique({ where: { id: s.dev.id } }));
  });

  const routes = {
    One: ["PATCH", (id) => `/api/hrm/accounts/${id}/status`, { status: "INACTIVE" }],
    Two: ["PUT", (id) => `/api/hrm/accounts/${id}`, { status: "INACTIVE" }],
    Three: ["PUT", (id) => `/api/hrm/employees/${id}/employment`, { status: "INACTIVE" }],
    Four: ["PATCH", (id) => `/api/admin-users/${id}/deactivate`, {}],
  };
  await step("deactivation through every route ends sessions and HQ authority at once", async () => {
    for (const [name, [method, path, body]] of Object.entries(routes)) {
      const person = s[name];
      assert.ok((await person.get("/me/home")));
      const r = await call(s.hr, method, path(person.accountId), body);
      assert.equal(r.status, 200, `${name} ${JSON.stringify(r.body)}`);
      assert.equal((await person.fail("GET", "/me/home")).status, 401, name);
      assert.equal(await prisma.adminSession.count({ where: { adminUserId: person.accountId, revokedAt: null } }), 0);
      assert.equal(await prisma.hqGrant.count({ where: { personId: person.personId, revokedAt: null } }), 0);
      assert.equal((await prisma.hqEntityMember.findUnique({ where: { id: person.memberId } })).state, "SUSPENDED");
      assert.equal((await prisma.hqPerson.findUnique({ where: { id: person.personId } })).status, "SUSPENDED");
    }
  });
  await step("an open live connection ends with the session", async () => {
    const { EventEmitter } = require("node:events");
    const SupportChat = require("../../src/websocket/supportChat.socket");
    const { socketAccess } = require("../../src/websocket/socket-access");
    // The real class and access rule, on connections without a network.
    const io = Object.assign(new EventEmitter(), { sockets: new Map(), use(fn) { this.admit = fn; } });
    const chat = new SupportChat(io, { access: socketAccess({ client: prisma }) });
    chat.initialize();
    t.after(() => clearInterval(chat.recheck));
    const connect = (who) => new Promise((resolve, reject) => {
      const socket = Object.assign(new EventEmitter(), { id: crypto.randomUUID(), rooms: new Set(["room"]), handshake: { auth: { token: who.token }, headers: {} }, use(fn) { this.guard = fn; }, disconnect() { io.sockets.delete(this.id); this.closed = true; } });
      io.admit(socket, (error) => { if (error) return reject(error); io.sockets.set(socket.id, socket); io.emit("connection", socket); return resolve(socket); });
    });
    const leaver = await w.signIn((await account("liveleaver", { tier: "ADMIN" })).id);
    const stays = await connect(s.admin);
    const ends = await connect(leaver);
    await chat.closeEnded();
    assert.deepEqual([stays.closed, ends.closed], [undefined, undefined]);
    const r = await call(s.hr, "PATCH", `/api/admin-users/${leaver.accountId}/deactivate`, {});
    assert.equal(r.status, 200);
    let passed = false;
    const late = ends.guard([], () => { passed = true; });
    await late;
    assert.deepEqual([passed, ends.closed], [false, true], "nothing more is accepted");
    await assert.rejects(connect(leaver), /Invalid token/);
    io.sockets.set(ends.id, Object.assign(ends, { closed: false }));
    await chat.closeEnded("room");
    assert.deepEqual([stays.closed, ends.closed], [undefined, true], "nothing more is delivered");
  });
  await step("invalid input on the older pages is a clear refusal, not a server error", async () => {
    const r = await call(s.hr, "PATCH", `/api/admin-users/${s.dev.id}`, { tier: "KING" });
    assert.deepEqual([r.status, r.body.errors[0].field], [400, "tier"]);
    assert.equal((await call(s.hr, "POST", `/api/admin-users/${s.dev.id}/reset-password`, {})).status, 400);
  });
  await step("reactivating the login does not restore HQ access", async () => {
    for (const [method, path, body] of [["PATCH", "/api/hrm/accounts/:id/status", { status: "ACTIVE" }], ["PUT", "/api/hrm/accounts/:id", { status: "ACTIVE" }], ["PUT", "/api/hrm/employees/:id/employment", { status: "ACTIVE" }], ["PATCH", "/api/admin-users/:id/activate", {}]]) {
      const r = await call(s.hr, method, path.replace(":id", s.One.accountId), body);
      assert.equal(r.status, 409, path);
      assert.equal(code(r), "HQ_RESTORE_REQUIRED");
    }
    assert.equal((await call(s.hr, "POST", `/api/hrm/accounts/${s.One.accountId}/invite`)).status, 409);
  });
  await step("people without HQ records keep working as before", async () => {
    assert.equal((await call(s.hr, "PATCH", `/api/hrm/accounts/${s.fin.id}/status`, { status: "INACTIVE" })).status, 200);
    assert.equal((await call(s.hr, "PATCH", `/api/hrm/accounts/${s.fin.id}/status`, { status: "ACTIVE" })).status, 200);
  });
  await step("a Mail outage leaves a durable retry, not open access", async () => {
    const { setMailApplication } = require("../../src/shared/mail/mail-lifecycle");
    setMailApplication({ services: { admin: { offboardForAccountLifecycle: async () => { throw new Error("synthetic outage"); } } } });
    const leaver = await account("leaver", { department: "FINANCE" });
    assert.equal((await call(s.hr, "PATCH", `/api/hrm/accounts/${leaver.id}/status`, { status: "INACTIVE" })).status, 200);
    const event = await prisma.hqOutbox.findFirst({ where: { type: "account.mail.offboard", aggregateId: leaver.id } });
    assert.equal(event.state, "PENDING");
    await w.worker.drain();
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: event.id } })).state, "PENDING");
    let closed = null;
    setMailApplication({ services: { admin: { offboardForAccountLifecycle: async (id) => { closed = id; return {}; } } } });
    await prisma.hqOutbox.update({ where: { id: event.id }, data: { nextAt: new Date(Date.now() - 1000) } });
    await w.worker.drain();
    assert.equal(closed, leaver.id);
    assert.equal((await prisma.hqOutbox.findUnique({ where: { id: event.id } })).state, "DONE");
    setMailApplication(undefined);
  });

  await step("an Admin account stays inside its own department", async () => {
    const list = await call(s.admin, "GET", "/api/admin-users?limit=100");
    assert.ok(list.data.users.length && list.data.users.every((u) => u.department === "DEVELOPMENT"));
    assert.equal((await call(s.admin, "GET", `/api/admin-users/${s.fin.id}`)).status, 404);
    for (const [method, path, body] of [["PATCH", "", { position: "Changed" }], ["PATCH", "/deactivate", {}], ["PATCH", "/activate", {}], ["POST", "/reset-password", { newPassword: "Str0ng!Passw0rd" }]]) assert.equal((await call(s.admin, method, `/api/admin-users/${s.fin.id}${path}`, body)).status, 404, path);
    for (const tier of ["SUPER", "EXECUTIVE"]) assert.equal((await call(s.admin, "PATCH", `/api/admin-users/${s.dev.id}`, { tier })).status, 403);
    assert.equal((await call(s.exec, "PUT", `/api/hrm/employees/${s.exec.accountId || s.dev.id}/employment`, { tier: "SUPER" })).status, 403);
    assert.equal((await prisma.adminUser.findUnique({ where: { id: s.dev.id } })).tier, "EMPLOYEE");
  });
  await step("a password reset ends every session", async () => {
    const dev = await w.signIn(s.dev.id);
    assert.equal((await call(s.admin, "POST", `/api/admin-users/${s.dev.id}/reset-password`, { newPassword: "Str0ng!Passw0rd" })).status, 200);
    assert.equal(await prisma.adminSession.count({ where: { adminUserId: s.dev.id, revokedAt: null } }), 0);
    assert.equal((await call(dev, "GET", "/api/profile/me")).status, 401);
  });
  await step("a tier alone does not open another person's documents", async () => {
    assert.equal((await call(s.admin, "GET", `/api/hrm/documents/${s.fin.id}`)).status, 403);
    assert.equal((await call(s.admin, "GET", "/api/hrm/documents/employees")).status, 403);
    assert.equal((await call(s.hr, "GET", `/api/hrm/documents/${s.fin.id}`)).status, 200);
  });

  await step("with enforcement on, HQ limits apply as well as the older ones", async () => {
    enforce(true);
    for (const [method, path, body] of [
      ["PUT", `/api/hrm/accounts/${s.head.accountId}`, { tier: "ADMIN" }], ["PUT", `/api/hrm/employees/${s.head.accountId}/employment`, { department: "FINANCE" }], ["PATCH", `/api/admin-users/${s.head.accountId}`, { tier: "ADMIN" }],
      ["POST", `/api/hrm/accounts/${s.head.accountId}/grants`, { module: "hrm", section: "accounts", mode: "VIEW" }], ["PUT", `/api/hrm/accounts/${s.head.accountId}/grants/sync`, { grants: [{ module: "hrm", section: "accounts", mode: "VIEW" }] }],
    ]) {
      const r = await call(s.hr, method, path, body);
      assert.equal(r.status, 409, `${path} ${JSON.stringify(r.body)}`);
      assert.equal(code(r), "HQ_MANAGED");
    }
    assert.equal((await call(s.hr, "PUT", `/api/hrm/employees/${s.dev.id}/employment`, { position: "Engineer" })).status, 200);
    // A head of department with an older company-wide permission gets the smaller of the two.
    await prisma.adminUser.update({ where: { id: s.head.accountId }, data: { tier: "ADMIN", department: "DEVELOPMENT" } });
    for (const section of ["accounts", "employees", "documents"]) await prisma.adminSectionGrant.create({ data: { adminUserId: s.head.accountId, module: "hrm", section, mode: "VIEW", grantedBy: s.hr.accountId || s.dev.id, reason: "Synthetic as agreed" } });
    assert.equal((await call(s.head, "GET", "/api/hrm/accounts")).status, 403);
    assert.equal((await call(s.head, "GET", "/api/admin-users")).status, 403);
    assert.equal((await call(s.head, "GET", `/api/hrm/employees/${s.dev.id}`)).status, 403);
    assert.equal((await call(s.head, "GET", `/api/hrm/employees/${s.head.accountId}`)).status, 200);
    enforce(false);
    assert.equal((await call(s.head, "GET", "/api/hrm/accounts")).status, 200);
  });

  await step("a payslip says paid only with matching proof, everywhere", async () => {
    const now = new Date();
    const [month, year] = [now.getUTCMonth() + 1, now.getUTCFullYear()];
    const payroll = await prisma.payrollRecord.create({ data: { adminUserId: s.dev.id, month, year, totalSalary: 900, totalAllowance: 100, totalBonus: 0, totalDeductions: 200, grossPay: 1000, netPay: 800, status: "PAID" } });
    const slip = await prisma.payslip.create({ data: { adminUserId: s.dev.id, payrollRecordId: payroll.id, month, year, basicSalary: 900, allowance: 100, bonus: 0, deductionsJson: {}, netPay: 800, paymentDate: now } });
    const orphan = await prisma.payslip.create({ data: { adminUserId: s.fin.id, month, year, basicSalary: 10, allowance: 0, bonus: 0, deductionsJson: {}, netPay: 10 } });
    const read = async () => {
      const list = (await call(s.hr, "GET", "/api/hrm/payroll/payslips?limit=100")).data;
      const rows = list.data || list;
      const detail = (await call(s.hr, "GET", `/api/hrm/payroll/${s.dev.id}/payslips/${slip.id}`)).data;
      const report = (await call(s.hr, "GET", "/api/hrm/payroll/report/download"));
      const line = (report.buffer || Buffer.from(String(report.text))).toString().split("\n").find((l) => l.includes(s.dev.email));
      const stats = (await call(s.hr, "GET", "/api/hrm/payroll/stats")).data;
      return { row: rows.find((r) => r.id === slip.id), orphan: rows.find((r) => r.id === orphan.id), detail, line, stats };
    };
    let v = await read();
    assert.deepEqual([v.row.status, v.row.recordedStatus, v.row.paymentState, v.row.currency], ["UNKNOWN", "PAID", "UNKNOWN", null]);
    assert.deepEqual([v.orphan.status, v.orphan.recordedStatus], ["UNKNOWN", null]);
    assert.equal(v.detail.status, "UNKNOWN");
    assert.match(v.line, /,UNKNOWN,PAID,/);
    assert.deepEqual([v.stats.paidPayroll, v.stats.recordedPaidPayroll], [0, 800]);
    const proof = (data) => prisma.hqPayEvidence.create({ data: { entityId: w.entityId, payslipId: slip.id, payrollRecordId: payroll.id, adminUserId: s.dev.id, sourceRef: crypto.randomUUID(), sourceKind: "BANK_STATEMENT", currency: "NGN", amount: 800, result: "CONFIRMED", verifiedBy: w.founder.personId, verifiedAt: now, ...data } });
    await proof({});
    v = await read();
    assert.deepEqual([v.row.status, v.detail.status, v.row.currency, v.stats.paidPayroll], ["PAID", "PAID", "NGN", 800]);
    assert.match(v.line, /,PAID,PAID,NGN/);
    await proof({ result: "REVERSED" });
    v = await read();
    assert.deepEqual([v.row.status, v.detail.status, v.stats.paidPayroll], ["DISPUTED", "DISPUTED", 0]);
    for (let i = 0; i < 2; i += 1) await w.worker.schedule(["payConflicts"]);
    const issues = await prisma.hqExceptionCase.findMany({ where: { kind: "PAY_EVIDENCE_CONFLICT" } });
    assert.equal(issues.length, 1);
    // No amount in anything readable; random IDs, the digest and times may hold any digits.
    const { id, entityId, resourceId, ownerId, fingerprint, ...readable } = issues[0];
    assert.ok(!/800/.test(JSON.stringify(readable, (_k, v) => (/^\d{4}-\d\d-\d\dT/.test(v) ? undefined : v))), JSON.stringify(readable));
  });
  await step("a report never carries a live spreadsheet formula", async () => {
    await prisma.adminUser.update({ where: { id: s.dev.id }, data: { name: "=HYPERLINK(\"http://x\")" } });
    const report = await call(s.hr, "GET", "/api/hrm/payroll/report/download");
    assert.ok(!/(^|,|")=HYPERLINK/m.test((report.buffer || Buffer.from(String(report.text))).toString()));
  });
  await step("work cancelled in HQ leaves the older task pages", async () => {
    const made = await s.head.post("/work", { title: "Cancelled item", assigneeId: s.head.personId, dueAt: later(600), priority: "LOW" }).catch(() => null)
      || await s.head.post("/work", { title: "Cancelled item", assigneeId: (s.five = await w.staff("D11", "Staff Five")).personId, dueAt: later(600), priority: "LOW" });
    const titles = async () => JSON.stringify((await call(s.hr, "GET", "/api/hrm/performance/tasks?limit=100")).body);
    assert.ok((await titles()).includes("Cancelled item"));
    await w.act(s.head, "POST", `/work/${made.id}/cancel`, ["WORK", made.id], { reason: "No longer needed" });
    assert.ok(!(await titles()).includes("Cancelled item"));
  });
  await step("the legacy access script changes nothing for people managed in HQ", async () => {
    const { planReconciliation } = require("../../scripts/hr/reconcile-department-access");
    const person = { id: "a", status: "ACTIVE", department: "MARKETING", tier: "EMPLOYEE", isTeamLead: false };
    const inherited = planReconciliation({ accounts: [person], grants: [] }).report[0].inherited[0].split(":");
    const grants = [{ id: "g", adminUserId: "a", module: inherited[0], section: inherited.slice(1, -1).join(":"), mode: inherited.at(-1), expiresAt: null }];
    assert.equal(planReconciliation({ accounts: [person], grants }).redundant.length, 1);
    const plan = planReconciliation({ accounts: [person], grants, managed: new Set(["a"]) });
    assert.equal(plan.redundant.length, 0);
    assert.ok(plan.report[0].flags.includes("MANAGED_IN_HQ"));
  });
});
