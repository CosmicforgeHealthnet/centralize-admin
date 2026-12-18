"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
const dir = path.resolve(__dirname, "../../../services/central-admin-api/prisma/manual-migrations");
const entries = require(path.join(dir, "manifest.json")).migrations.slice(38,40);
const sql = m => fs.readFileSync(path.join(dir, m.file), "utf8");
const check = (m, input = sql(m)) => execFileSync("python3", ["-I", path.join(__dirname, "../ca-verification-reconcile.py"), m.file, m.sha256, "20261218T090000Z-1"], {input,encoding:"utf8",stdio:["pipe","pipe","pipe"]});

test("staging verification baseline verifies every object without marking migrations applied", async t => {
  const db = new Client();
  await db.connect();
  t.after(async () => { await db.query("ROLLBACK"); await db.end(); });
  assert.match((await db.query("SELECT current_database() AS name")).rows[0].name, /^ca_reconcile_test$/);
  await db.query("BEGIN");
  await db.query('CREATE TABLE public.social_manual_migrations(file text primary key, sha256 text); CREATE TYPE public."AuditAction" AS ENUM (\'TEST\')');
  for (const m of entries) {
    await db.query(sql(m));
    assert.throws(() => check(m, sql(m) + "\n-- changed"));
  }
  for (const [i,change] of [
    [0,"ALTER TABLE product_action_requests DROP COLUMN reason"],
    [0,"ALTER TABLE product_action_requests ALTER COLUMN created_at TYPE timestamptz(3)"],
    [1,"ALTER TABLE hq_verification_cases ALTER COLUMN row_version SET DEFAULT 2"],
    [0,'ALTER TABLE product_action_requests DROP CONSTRAINT "CHK_product_action_requests_independent"'],
    [1,'DROP INDEX "UQ_hq_verification_decisions_open"'],
    [1,"ALTER TABLE hq_verification_cases ADD COLUMN unreviewed boolean"],
    [1,'ALTER TYPE "AuditAction" RENAME VALUE \'VERIFICATION_INBOX_SYNCED\' TO \'OLD_EVENT\''],
  ]) {
    await db.query("SAVEPOINT drift");
    await db.query(change);
    await assert.rejects(db.query(check(entries[i])), /schema mismatch|audit events missing/);
    await db.query("ROLLBACK TO drift");
  }
  for (const m of entries) {
    await db.query(check(m));
    await db.query("DROP FUNCTION pg_temp.structure(oid)");
    if (m.order === 39) await db.query("DROP TABLE pg_temp.product_action_requests");
  }
  assert.equal((await db.query("SELECT * FROM public.social_manual_migrations")).rowCount,0);
  assert.equal((await db.query("SELECT * FROM public.ca_verified_baselines")).rowCount,2);
});
