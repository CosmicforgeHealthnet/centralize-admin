"use strict";

// The Stage A worker refuses to start unless explicitly enabled with an
// enrolled Bridge and feed configuration.

const test = require("node:test");
const assert = require("node:assert/strict");
const { startWorker, initializeFeed, startupReason } = require("../src/worker/index");
const F = require("./helpers/fixtures");

test("Stage A worker fails closed when the service or the feed is disabled", async (t) => {
  const m = F.material();
  t.after(m.cleanup);
  await assert.rejects(startWorker({}, { logger: () => {} }), (e) => e.reason === "KARRYAM_ADMIN_DISABLED");
  await assert.rejects(startWorker(F.enabledEnv(m), { logger: () => {} }), (e) => e.reason === "KARRYAM_BRIDGE_FEED_DISABLED");
  await assert.rejects(startWorker(F.enabledEnv(m, { KARRYAM_BRIDGE_FEED_ENABLED: "true" }), { logger: () => {} }), (e) => e.reason === "KARRYAM_BRIDGE_FEED_REQUIRES_BRIDGE");
});


test("worker startup retries code-less pg timeouts and records only bounded reasons", async () => {
  const logs = [];
  const waits = [];
  const errors = [
    new Error("Connection terminated due to connection timeout"),
    new Error("Query read timeout"),
  ];
  const consumer = {
    async init() {
      if (errors.length) throw errors.shift();
      return ["partition-fixture"];
    },
  };
  assert.deepEqual(await initializeFeed(consumer, (event) => logs.push(event), async (ms) => waits.push(ms)), ["partition-fixture"]);
  assert.deepEqual(waits, [500, 1500]);
  assert.deepEqual(logs.map(({ reason }) => reason), ["WORKER_DB_CONNECTION_TIMEOUT", "WORKER_DB_QUERY_TIMEOUT"]);
  assert.equal(startupReason(new TypeError("private connection detail")), "WORKER_STARTUP_TYPE_ERROR");
});

test("worker startup preserves permanent failures and stops retrying after three attempts", async () => {
  const permanent = Object.assign(new Error("private connection detail"), { code: "42501" });
  let attempts = 0;
  let waits = 0;
  const wait = async () => { waits += 1; };
  await assert.rejects(initializeFeed({ async init() { attempts += 1; throw permanent; } }, () => {}, wait), (err) => err === permanent);
  assert.equal(attempts, 1);
  assert.equal(waits, 0);

  const transient = Object.assign(new Error(), { code: "ECONNREFUSED" });
  attempts = 0;
  await assert.rejects(initializeFeed({ async init() { attempts += 1; throw transient; } }, () => {}, wait), (err) => err === transient);
  assert.equal(attempts, 3);
  assert.equal(waits, 2);
});
