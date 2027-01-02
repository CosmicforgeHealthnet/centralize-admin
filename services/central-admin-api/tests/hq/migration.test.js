"use strict";

// The populated upgrade from migration 44 to 51, and the service before it
// (Q02, Q03, Q05, Q06).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { start, createDatabase } = require("../helpers/hq-test-harness");
const { steps } = require("./world");

const ROOT = path.resolve(__dirname, "../../prisma/manual-migrations");
const SUFFIX = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8")).migrations.slice(44);

test("upgrading a populated 44-migration database", async (t) => {
  // A 44-era database: the same schema without anything migrations 45-51 add.
  const url = await createDatabase();
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(() => db.end());
  const rows = async (sql, values) => (await db.query(sql, values)).rows;
  const tables = async (like) => (await rows(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE $1 ORDER BY 1`, [like])).map((r) => r.tablename);
  // Two verification tables older than HQ Phase 1 share the prefix and stay.
  const added = SUFFIX.flatMap(({ file }) => [...fs.readFileSync(path.join(ROOT, file), "utf8").matchAll(/^CREATE TABLE "(\w+)"/gm)].map((m) => m[1]));
  const older = (await tables("hq\\_%")).filter((name) => !added.includes(name));
  const full = {
    tables: await tables("hq\\_%"),
    constraints: await rows("SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND (conrelid::regclass::text LIKE 'hq%') ORDER BY 1, 2"),
    indexes: await rows("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'hq\\_%' ORDER BY 1"),
    triggers: await rows("SELECT tgrelid::regclass::text AS t, tgname FROM pg_trigger WHERE NOT tgisinternal AND (tgname LIKE 'TRG\\_hq%' OR tgname = 'TRG_admin_users_retain_history') ORDER BY 1, 2"),
    columns: await rows("SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'hq\\_%' ORDER BY 1, 2"),
  };
  assert.ok(full.tables.length > 80);
  await db.query('DROP TRIGGER "TRG_admin_users_retain_history" ON "admin_users"');
  await db.query(`DROP TABLE ${added.map((n) => `"${n}"`).join(", ")} CASCADE`);
  for (const { f } of await rows("SELECT oid::regprocedure::text AS f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'hq\\_%'")) await db.query(`DROP FUNCTION ${f} CASCADE`);

  // The new API starts on the old database.
  process.env.HQ_TEST_DATABASE_URL = url;
  const h = await start();
  delete process.env.HQ_TEST_DATABASE_URL;
  t.after(() => h.close());
  const { prisma } = h;
  const step = steps(t);
  const s = {};
  const legacy = ["admin_users", "tasks", "payroll_records", "payslips", "admin_section_grants", "LeaveRequest", "admin_documents", "admin_audit_logs"];
  const fingerprint = async () => Object.fromEntries(await Promise.all(legacy.map(async (name) => [name, (await rows(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM "${name}" x`))[0]])));

  await step("the older database holds real-looking history", async () => {
    s.hr = await h.account("Hr Super", { tier: "SUPER" });
    s.ids = [];
    for (let i = 0; i < 12; i += 1) s.ids.push(await h.account(`Old Person ${i}`, { department: ["FINANCE", "MARKETING", null][i % 3], isTeamLead: i === 0 }));
    for (let i = 0; i < 40; i += 1) await prisma.task.create({ data: { title: `Old task ${i}`, assignerId: s.ids[0], assigneeId: i % 5 ? s.ids[i % 12] : null, dueDate: new Date(Date.now() - (i - 20) * 864e5), status: i % 3 ? "IN_PROGRESS" : "COMPLETED" } });
    const pay = await prisma.payrollRecord.create({ data: { adminUserId: s.ids[1], month: 5, year: 2026, totalSalary: 900, totalAllowance: 100, totalBonus: 0, totalDeductions: 200, grossPay: 1000, netPay: 800, status: "PAID" } });
    for (const payrollRecordId of [pay.id, null]) await prisma.payslip.create({ data: { adminUserId: s.ids[1], payrollRecordId, month: 5, year: 2026, basicSalary: 900, allowance: 100, bonus: 0, deductionsJson: {}, netPay: 800 } });
    for (const expiresAt of [null, new Date(Date.now() - 864e5)]) await prisma.adminSectionGrant.create({ data: { adminUserId: s.ids[2], module: "hrm", section: "leaves", mode: "VIEW", grantedBy: s.hr, expiresAt } });
  });
  await step("before the migrations the API keeps working and HQ refuses clearly", async () => {
    s.boss = await h.signIn(s.hr);
    for (const [method, path_] of [["GET", "/me/home"], ["GET", "/work"], ["POST", "/work"]]) {
      const r = await s.boss.fail(method, path_, method === "POST" ? { body: {} } : {});
      assert.deepEqual([r.status, r.code], [503, "POLICY_UNAVAILABLE"]);
    }
    for (const path_ of ["/api/hrm/accounts", "/api/hrm/performance/tasks", "/api/hrm/payroll/payslips", "/api/profile/me"]) assert.equal((await s.boss.raw("GET", path_, { root: true })).status, 200, path_);
    const person = await h.signIn(s.ids[3]);
    assert.equal((await s.boss.raw("PATCH", `/api/hrm/accounts/${s.ids[3]}/status`, { root: true, body: { status: "INACTIVE" } })).status, 200);
    assert.equal((await person.raw("GET", "/api/profile/me", { root: true })).status, 401, "sessions end even before HQ exists");
    assert.equal((await s.boss.raw("DELETE", `/api/hrm/accounts/${s.ids[3]}`, { root: true })).status, 405);
  });
  await step("the worker waits instead of failing when the tables are missing", async () => {
    const { createHqSchema } = require("../../src/modules/hq");
    assert.equal(await createHqSchema({ client: prisma }).isReady(), false);
  });
  await step("a failing migration leaves nothing behind", async () => {
    const sql = fs.readFileSync(path.join(ROOT, SUFFIX[0].file), "utf8");
    await db.query("BEGIN");
    await assert.rejects(db.query(`${sql}\nSELECT 1/0;`));
    await db.query("ROLLBACK");
    assert.deepEqual(await tables("hq\\_%"), older);
  });
  await step("the files apply in order, quickly, and change no older row", async () => {
    s.before = await fingerprint();
    const reader = prisma.$queryRawUnsafe("SELECT count(*) FROM admin_users");
    for (const { file, sha256 } of SUFFIX) {
      const sql = fs.readFileSync(path.join(ROOT, file), "utf8");
      assert.equal(crypto.createHash("sha256").update(sql.replace(/\r/g, "")).digest("hex"), sha256, file);
      const started = Date.now();
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout = '5s'");
      await db.query(sql);
      await db.query("COMMIT");
      t.diagnostic(`${file} ${Date.now() - started} ms`);
    }
    await reader;
    assert.deepEqual(await fingerprint(), s.before);
  });
  await step("the result is identical to a fresh installation", async () => {
    { const now = await tables("hq\\_%"); assert.deepEqual([now.filter((x) => !full.tables.includes(x)), full.tables.filter((x) => !now.includes(x))], [[], []]); }
    const same = async (key, sql) => assert.deepEqual(await rows(sql), full[key], key);
    await same("constraints", "SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND (conrelid::regclass::text LIKE 'hq%') ORDER BY 1, 2");
    await same("indexes", "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'hq\\_%' ORDER BY 1");
    await same("triggers", "SELECT tgrelid::regclass::text AS t, tgname FROM pg_trigger WHERE NOT tgisinternal AND (tgname LIKE 'TRG\\_hq%' OR tgname = 'TRG_admin_users_retain_history') ORDER BY 1, 2");
    await same("columns", "SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'hq\\_%' ORDER BY 1, 2");
    t.diagnostic(`${added.length} new tables, ${full.constraints.length} constraints, ${full.indexes.length} indexes, ${full.triggers.length} triggers`);
  });
  await step("applying a file a second time is refused and changes nothing", async () => {
    for (const { file } of SUFFIX) {
      await db.query("BEGIN");
      await assert.rejects(db.query(fs.readFileSync(path.join(ROOT, file), "utf8")), undefined, file);
      await db.query("ROLLBACK");
    }
    assert.deepEqual(await fingerprint(), s.before);
  });
  await step("the running API picks up the new schema without granting anything", async () => {
    h.deps.schema.reset();
    assert.equal(await h.deps.schema.isReady(), true);
    for (const table of ["hq_persons", "hq_grants", "hq_appointments", "hq_entities"]) assert.equal((await rows(`SELECT count(*)::int AS n FROM "${table}"`))[0].n, 0);
    const r = await s.boss.fail("GET", "/me/home");
    assert.equal(r.status, 403, "a Super account is nobody in HQ until it is appointed");
  });
  await step("history and evidence are protected by the database itself", async () => {
    await assert.rejects(db.query('DELETE FROM "admin_users" WHERE id = $1', [s.ids[1]]));
    const { runSystem } = require("../../src/shared/hq/mutation");
    await runSystem({ prisma, deps: h.deps, action: "test.entry", work: (hq) => hq.note("TEST:1", { checked: true }) });
    assert.equal((await rows('SELECT count(*)::int AS n FROM "hq_audit_entries"'))[0].n, 1);
    await assert.rejects(db.query('UPDATE "hq_audit_entries" SET "action" = \'changed\''));
    await assert.rejects(db.query('DELETE FROM "hq_audit_entries"'));
  });
});
