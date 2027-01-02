"use strict";

// Rollback rehearsal: the previous release runs on the upgraded database,
// then the new one again. Needs the earlier source beside the installed
// packages, so it is run by hand or in a release check, not by `npm test`:
//
//   mkdir -p DIR && git -C ../.. archive BASE services/central-admin-api | tar -x -C DIR --strip-components=2
//   ln -s "$PWD/node_modules" DIR/node_modules
//   node --require ./tests/helpers/network-guard.js tests/hq/rollback.js DIR

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const path = require("node:path");

async function earlier({ calls }) {
  const { createApp } = require(path.join(process.cwd(), "src/app"));
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const server = await new Promise((resolve) => { const s = createApp({ appLogger: quiet }).listen(0, "127.0.0.1", () => resolve(s)); });
  const out = [];
  for (const { name, method = "GET", path: url, token, body } of calls) {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    out.push({ name, status: r.status, text: (await r.text()).slice(0, 200_000) });
  }
  return out;
}

async function main(directory) {
  const { createWorld } = require("./world");
  const w = await createWorld();
  const report = [];
  const note = (name, detail) => { report.push(name); console.log(`ok  ${name}${detail ? ` - ${detail}` : ""}`); };
  const old = (calls) => new Promise((resolve, reject) => {
    const child = fork(__filename, [], { cwd: directory, env: { ...process.env, HQ_ROLLBACK_CHILD: "1", HQ_READS: "false", HQ_WRITES: "false", HQ_WORKER: "false" }, execArgv: ["--require", path.resolve(__dirname, "../helpers/network-guard.js")] });
    child.once("message", (m) => { child.kill(); (m.error ? reject(new Error(m.error)) : resolve(Object.fromEntries(m.map((r) => [r.name, r])))); });
    child.once("error", reject);
    child.once("exit", (code) => code && reject(new Error(`the earlier release exited with ${code}`)));
    child.send({ calls });
  });
  try {
    const { prisma } = w;
    const hr = await w.signIn(await w.account("Hr Super", { tier: "SUPER" }));
    const head = await w.staff("D07", "Hana Head", ["HEAD_OF_DEPARTMENT"], { kind: "HOD" });
    const eze = await w.staff("D07", "Eze Engineer");
    const work = await head.post("/work", { title: "Written by the new release", assigneeId: eze.personId, dueAt: new Date(Date.now() + 864e5).toISOString(), priority: "LOW" });
    const row = await prisma.hqWorkItem.findUnique({ where: { id: work.id } });
    await w.act(w.founder, "POST", `/memberships/${eze.memberId}/suspend`, ["MEMBERSHIP", eze.memberId], { reason: "Synthetic suspension", scope: "GROUP" });
    const before = { grants: await prisma.hqGrant.count({ where: { revokedAt: null } }), audit: await prisma.hqAuditEntry.count(), work: await prisma.hqWorkItem.count() };

    const r = await old([
      { name: "health", path: "/health" }, { name: "accounts", path: "/api/hrm/accounts", token: hr.token }, { name: "tasks", path: "/api/hrm/performance/tasks", token: hr.token },
      { name: "profile", path: "/api/profile/me", token: head.token }, { name: "payslips", path: "/api/hrm/payroll/payslips", token: hr.token }, { name: "suspended", path: "/api/profile/me", token: eze.token },
      { name: "hq", path: "/api/v1/hq/me/home", token: head.token }, { name: "delete", method: "DELETE", path: `/api/hrm/accounts/${eze.accountId}`, token: hr.token },
      { name: "reactivate", method: "PATCH", path: `/api/hrm/accounts/${eze.accountId}/status`, token: hr.token, body: { status: "ACTIVE" } },
    ]);
    for (const name of ["accounts", "tasks", "profile", "payslips"]) assert.equal(r[name].status, 200, `${name} ${r[name].text.slice(0, 300)}`);
    note("the earlier release serves its own pages on the upgraded schema", "accounts, tasks, profile, payslips");
    assert.ok(r.tasks.text.includes("Written by the new release"));
    note("work created in HQ is an ordinary task in the earlier release");
    assert.equal(r.suspended.status, 401);
    note("a session ended by the new release stays ended");
    assert.equal(r.hq.status, 404);
    note("HQ routes do not exist there");
    assert.ok(r.delete.status >= 400, `delete answered ${r.delete.status}`);
    assert.ok(await prisma.adminUser.findUnique({ where: { id: eze.accountId } }));
    note("the database itself refuses the earlier release's account deletion", `HTTP ${r.delete.status}`);
    const again = await w.signIn(eze.accountId);
    const back = await again.raw("GET", "/me/home");
    assert.ok([401, 403].includes(back.status), `status ${back.status}`);
    note("reactivating the login there restores no HQ authority", `reactivation ${r.reactivate.status}, HQ ${back.status} ${back.code}`);
    assert.deepEqual({ grants: await prisma.hqGrant.count({ where: { revokedAt: null } }), audit: await prisma.hqAuditEntry.count(), work: await prisma.hqWorkItem.count() }, before);
    note("no grant, audit entry or work item changed during the rollback");
    assert.equal((await head.get(`/work/${work.id}`)).title, "Written by the new release");
    assert.ok(await prisma.task.findUnique({ where: { id: row.taskId } }));
    await w.worker.drain();
    note("rolling forward continues with the same records and queue");
    console.log(JSON.stringify({ passed: report.length }));
  } finally { await w.close(); }
}

if (process.env.HQ_ROLLBACK_CHILD) process.once("message", (job) => earlier(job).then((r) => process.send(r), (error) => process.send({ error: error.stack })));
else main(path.resolve(process.argv[2])).then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
