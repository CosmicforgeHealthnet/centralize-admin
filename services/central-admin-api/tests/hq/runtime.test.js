"use strict";

// The scripts that set up and prove the HQ runtime of an environment.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { secretFrom } = require("../../src/shared/config/secret-file");
const { ensureKeys } = require("../../scripts/hq/runtime-keys");
const { backup } = require("../../scripts/hq/evidence-backup");
const { verify, storeWorks } = require("../../scripts/hq/verify-runtime");
const { verifySchema } = require("../../scripts/release/verify-schema");
const { loadHqConfig } = require("../../src/modules/hq/hq.config");
const { createWorld, steps } = require("./world");

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "hq-runtime-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test("a secret comes from the variable or an owner-only file", (t) => {
  const file = path.join(temp(t), "key");
  fs.writeFileSync(file, "h1:value\n", { mode: 0o400 });
  assert.equal(secretFrom({ KEY_FILE: file }, "KEY"), "h1:value");
  assert.equal(secretFrom({ KEY: "direct", KEY_FILE: file }, "KEY"), "direct");
  assert.equal(secretFrom({}, "KEY"), "");
  fs.chmodSync(file, 0o644);
  assert.throws(() => secretFrom({ KEY_FILE: file }, "KEY"), /only its owner/);
  assert.throws(() => secretFrom({ KEY_FILE: `${file}-missing` }, "KEY"));
});

test("keys are made once, kept, and never printed or replaced", (t) => {
  const dir = path.join(temp(t), "keys");
  const first = ensureKeys(dir);
  assert.deepEqual(first.map((k) => [k.name, k.created]), [["evidence", true], ["mfa", true]]);
  const stored = fs.readFileSync(path.join(dir, "evidence"), "utf8").trim();
  assert.ok(!JSON.stringify(first).includes(stored.split(":")[1]));
  assert.equal(fs.statSync(path.join(dir, "evidence")).mode & 0o777, 0o400);
  const again = ensureKeys(dir);
  assert.deepEqual(again.map((k) => [k.created, k.keys]), first.map((k) => [false, k.keys]));
  assert.equal(loadHqConfig({ HQ_EVIDENCE_ENCRYPTION_KEYS_FILE: path.join(dir, "evidence") }).evidence.keys, stored);
  fs.chmodSync(path.join(dir, "mfa"), 0o600); fs.writeFileSync(path.join(dir, "mfa"), "k1:short");
  assert.throws(() => ensureKeys(dir), /damaged; it was not replaced/);
  assert.equal(fs.readFileSync(path.join(dir, "mfa"), "utf8"), "k1:short");
});

test("the evidence copy is daily, complete and limited", (t) => {
  const [from, to] = [temp(t), temp(t)];
  fs.writeFileSync(path.join(from, "object"), "encrypted");
  const day = (n) => new Date(Date.UTC(2026, 0, n));
  assert.equal(backup({ from, to, now: day(1) }).made, true);
  assert.equal(backup({ from, to, now: day(1) }).made, false);
  for (let n = 2; n <= 9; n += 1) backup({ from, to, keep: 7, now: day(n) });
  const kept = fs.readdirSync(to).sort();
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [7, "evidence-20260103.tar", "evidence-20260109.tar"]);
  const restored = temp(t);
  execFileSync("tar", ["-xf", path.join(to, kept.at(-1)), "-C", restored]);
  assert.equal(fs.readFileSync(path.join(restored, "object"), "utf8"), "encrypted");
  assert.equal(fs.statSync(path.join(to, kept[0])).mode & 0o077, 0);
});

test("the staging switches serve only a named company and hold no secret", () => {
  const text = fs.readFileSync(path.resolve(__dirname, "../../../../infrastructure/hq/staging-runtime.env"), "utf8");
  const env = Object.fromEntries(text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("=")));
  const config = loadHqConfig(env);
  assert.equal(config.environment, "STAGING");
  assert.ok(!config.writes || config.cohort.length, "writing for every company needs an approved one first");
  assert.equal(config.worker, config.writes, "a command without a worker would wait for ever");
  assert.ok(Object.keys(env).every((k) => /^HQ_/.test(k) && !/KEY|SECRET|TOKEN|PASSWORD|URL/.test(k)));
});

test("a deployed release proves itself", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma, deps } = w;
  const step = steps(t);
  const on = { ...deps, config: { ...deps.config, worker: true, revision: "rev-b" } };
  const check = (over = {}) => verify({ prisma, deps: on, revision: "rev-b", waitMs: 0, checkStore: async () => "READY", ...over });

  await step("a switched-off worker is reported as such, not as working", async () => {
    assert.deepEqual(await verify({ prisma, deps: { ...on, config: { ...on.config, worker: false } }, revision: "rev-b", waitMs: 0 }), { ok: false, applicable: false, reason: "HQ_WORKER is off" });
  });
  await step("a worker of another release does not count", async () => {
    const { createHqWorker } = require("../../src/modules/hq/worker");
    const old = createHqWorker({ deps: { ...on, config: { ...on.config, revision: "rev-a" } }, workerId: "old" });
    await old.beat("RUNNING"); await old.observe();
    const r = await check();
    assert.deepEqual([r.ok, r.worker], [false, null]);
  });
  await step("this release's worker counts once it has observed its dependencies", async () => {
    const { createHqWorker } = require("../../src/modules/hq/worker");
    const worker = createHqWorker({ deps: on, workerId: "new" });
    await worker.beat("RUNNING");
    assert.equal((await check()).ok, false);
    await worker.observe();
    const r = await check();
    assert.deepEqual([r.ok, r.missing], [true, []], JSON.stringify(r));
    assert.equal((await check({ checkStore: async () => "MISMATCH" })).ok, false);
    // The same release deployed again: only the worker started since then counts.
    const restarted = new Date(Date.now() + 1);
    assert.deepEqual(await check({ startedAfter: restarted }).then((x) => [x.ok, x.worker]), [false, null]);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    const again = createHqWorker({ deps: on, workerId: "again" });
    await again.beat("RUNNING"); await again.observe();
    assert.equal((await check({ startedAfter: restarted })).ok, true);
  });
  await step("the store check writes, reads and removes a real object", async () => {
    assert.equal(await storeWorks(deps.storage), "READY");
    assert.equal(await storeWorks({ available: false }), "NOT_CONFIGURED");
    assert.equal(await storeWorks({ ...deps.storage, available: true, health: async () => ({ ok: true }), put: async () => { throw Object.assign(new Error("x"), { code: "ENOSPC" }); } }), "FAILED:ENOSPC");
  });
  await step("the schema check finds a missing receipt, a changed checksum and a missing table", async () => {
    const { migrations } = require("../../prisma/manual-migrations/manifest.json");
    const ledger = migrations.filter((m) => m.order >= 27).map(({ file, sha256 }) => ({ file, sha256 }));
    const query = (rows, hide) => async (sql) => {
      if (sql.includes("social_manual_migrations")) return rows;
      if (sql.includes("to_regclass")) return [{ present: false }];
      return (await prisma.$queryRawUnsafe(sql)).filter((r) => r.tablename !== hide);
    };
    assert.deepEqual((await verifySchema(query(ledger))).problems, []);
    const last = ledger.at(-1).file;
    assert.deepEqual((await verifySchema(query(ledger.slice(0, -1)))).problems, [`${last}: not recorded`]);
    assert.deepEqual((await verifySchema(query(ledger.map((r) => (r.file === last ? { ...r, sha256: crypto.randomBytes(32).toString("hex") } : r))))).problems, [`${last}: recorded with another checksum`]);
    assert.deepEqual((await verifySchema(query(ledger, "hq_outbox"))).problems, ["table hq_outbox is missing"]);
  });
  await step("a synthetic company is marked, staging-only and apart from the real one", async () => {
    const { bootstrap } = require("../../scripts/hq/bootstrap");
    const ids = [];
    for (const name of ["Syn One", "Syn Two", "Syn Three"]) ids.push(await w.account(name));
    const database = (await prisma.$queryRaw`SELECT current_database() AS name`)[0].name;
    const input = (over = {}, company = {}) => ({ database, environment: "STAGING", changeReference: "TEST-SYNTHETIC", synthetic: true, company: { id: crypto.randomUUID(), code: "SYN-TEST", legalName: "Synthetic", country: "NG", currency: "NGN", zone: "Africa/Lagos", ...company }, founder: { accountId: ids[0], title: "Founder" }, alternate: { accountId: ids[1], title: "Alternate" }, reviewers: [ids[1], ids[2]], ...over });
    const run = (i) => bootstrap({ prisma, deps, input: i, apply: true });
    await assert.rejects(run(input({}, { code: "REAL" })), /are for synthetic companies/);
    await assert.rejects(run(input({ environment: "PRODUCTION" })), /only in staging/);
    await assert.rejects(run(input({ synthetic: undefined }, { code: "REAL" })), /chosen ID/);
    const first = input();
    assert.equal((await run(first)).applied, true);
    assert.equal((await run(first)).unchanged, true);
    await assert.rejects(run(input()), /already exists/);
    assert.equal(await prisma.hqEntity.count({ where: { code: "SYN-TEST", groupId: first.company.id } }), 1);
  });
});
