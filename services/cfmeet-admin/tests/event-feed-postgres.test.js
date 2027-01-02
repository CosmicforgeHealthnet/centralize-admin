"use strict";

// The Stage A event feed end to end against the REAL pinned CF Meet contract
// (no target-contract helper): the disposable secure Bridge serves
// hq.events.feed exactly as cfmeet services/admin-bridge does
// (HqEventPage {items, next_cursor} of HqEvent items, validated against the
// pinned schema before it is sent; the Bridge client validates it again),
// over real TLS 1.3 mTLS, HMAC v2 and Ed25519 assertions. The worker pages by
// next_cursor, verifies each item against its pinned adapter, projects the
// declared payload, persists the cursor and ACKs it; local reports read the
// projections. Runs only with CFMEET_ADMIN_TEST_DATABASE_URL.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { ADMIN_URL, createDisposable } = require("./helpers/pgdb");
const { migrate } = require("../scripts/migrate");
const { createPipelineStore, partitionKeyFor } = require("../src/sync/store");
const { createBridgeConsumer } = require("../src/sync/bridge-consumer");
const { createBridgeClient } = require("../src/bridge/client");
const { PINNED_BRIDGE_CONTRACT } = require("../src/bridge/contracts");
const { startBridgeHarness, protocolGet, opensslAvailable, SCOPE } = require("./helpers/bridge-harness");
const X = require("./helpers/bridge-fixtures");
const F = require("./helpers/fixtures");

const skip = (!ADMIN_URL && "CFMEET_ADMIN_TEST_DATABASE_URL not set") || (!opensslAvailable() && "openssl unavailable");
const KEY = partitionKeyFor(SCOPE);
const feed = { enabled: true, scopes: [SCOPE], consumer: "cfmeet-admin-e2e", subject: "cfmeet-source-sync", role: "hq.cfmeet.read", acr: "workload", purpose: "event-sync", pageSize: 4, pollSeconds: 5, rewindEvents: 20, reconcileSeconds: 300, retentionDays: 7, leaseSeconds: 30 };

test("event feed over the real pinned contract: every adapter, cursor paging, redelivery, quarantine, restart, reports", { skip, timeout: 240000 }, async (t) => {
  assert.equal(PINNED_BRIDGE_CONTRACT.contract_status, "PINNED", "this suite runs against the real pin");
  const d = await createDisposable("cfm_ef");
  t.after(() => d.drop());
  await migrate({ connectionString: d.migrationUrl, runtimeRole: d.runtime });
  const h = await startBridgeHarness(t, { configOverrides: { feed }, deps: { pipeline: createPipelineStore(d.pool(), { serviceInstanceId: F.INSTANCE }) } });
  const worker = (workerId) => {
    const store = createPipelineStore(d.pool(), { serviceInstanceId: F.INSTANCE });
    const c = createBridgeConsumer({ feed, store, bridgeClient: createBridgeClient(h.config.bridge), workerId });
    return c.init().then(() => ({ store, c }));
  };
  const pool = d.pool();
  const q = (sql, params) => pool.query(sql, params).then((r) => r.rows);
  const partition = async () => (await q("SELECT * FROM cfmeet_admin.bridge_feed_partitions WHERE partition_key = $1", [KEY]))[0];
  const feedUrls = (from) => h.fake.state.requests.filter((r) => r.capability === "hq.events.feed").slice(from).map((r) => new URL(r.url, "https://b").searchParams);

  const w1 = await worker("cfmeet-worker-1");
  const published = X.ADAPTERS.map((adapter) => h.fake.publish((n) => X.adapterEvent(adapter, { sequence: n, state: "ACTIVE", version: 1 })));

  await t.test("all 14 adapters are applied across cursor pages; the cursor is persisted and ACKed", async () => {
    const before = h.fake.state.requests.filter((r) => r.capability === "hq.events.feed").length;
    const [r] = await w1.c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.applied, 14);
    assert.equal(r.pages, 4, "page size 4: 4 + 4 + 4 + 2");
    assert.deepEqual(feedUrls(before).map((u) => u.get("cursor")), [null, "4", "8", "12"]);
    assert.equal(h.fake.state.contractViolations.length, 0, "every page matched the pinned HqEventPage schema");
    const p = await partition();
    assert.equal(Number(p.last_sequence), 14);
    assert.equal(Number(p.acked_sequence), 14);
    assert.equal(h.fake.state.consumers[w1.c.consumerName(KEY)], 14, "the Bridge ACK equals the committed cursor");
    const rows = await q("SELECT source_service, entity_type, entity_ref, payload FROM cfmeet_admin.entity_projections WHERE partition_key = $1", [KEY]);
    assert.equal(rows.length, 14);
    for (const [i, adapter] of X.ADAPTERS.entries()) {
      const row = rows.find((x) => x.source_service === adapter.source_service && x.entity_type === adapter.entity_type && x.entity_ref === published[i].subject.id);
      assert.ok(row, adapter.export_type + " / " + adapter.source_service);
      assert.equal(row.payload.state, "ACTIVE");
      assert.deepEqual(Object.keys(row.payload).sort(), Object.keys(adapter.fields).sort());
    }
  });

  await t.test("the same owner event delivered again is applied once and the cursor moves past it", async () => {
    const copy = h.fake.publish((n) => ({ ...JSON.parse(JSON.stringify(published[3])), sequence: n }));
    const [r] = await w1.c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.duplicate, 1);
    assert.equal(r.applied, 0);
    assert.equal(Number((await partition()).last_sequence), copy.sequence);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE partition_key = $1", [KEY]))[0].n, 14);
  });

  await t.test("a restarted worker resumes from the persisted cursor; a newer version updates the projection", async () => {
    const committed = Number((await partition()).last_sequence);
    const account = published[X.ADAPTERS.findIndex((a) => a.export_type === "partner.account.changed.v1")];
    h.fake.publish((n) => X.accountEvent({ sequence: n, ref: account.subject.id, state: "SUSPENDED", version: 2 }));
    const w2 = await worker("cfmeet-worker-2");
    const before = h.fake.state.requests.filter((r) => r.capability === "hq.events.feed").length;
    const [r] = await w2.c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.applied, 1);
    assert.equal(feedUrls(before)[0].get("cursor"), String(committed));
    const [proj] = await q("SELECT entity_version, payload FROM cfmeet_admin.entity_projections WHERE entity_type = 'partner_account' AND entity_ref = $1", [account.subject.id]);
    assert.equal(Number(proj.entity_version), 2);
    assert.equal(proj.payload.state, "SUSPENDED");
  });

  await t.test("reconciliation records the Bridge events.inbox coverage; local reports count the projections", async () => {
    const [rec] = await w1.c.reconcile();
    assert.equal(rec.status, "SUCCEEDED", JSON.stringify(rec));
    assert.equal(rec.details.bridge_events_inbox.coverage, "COMPLETE");
    assert.equal(rec.counts.rewind_duplicates, Math.min(feed.rewindEvents, Number((await partition()).last_sequence)), "the rewind re-reads committed items idempotently (the redelivered copy included)");
    assert.equal(rec.counts.late_applied, 0);
    const report = (id) => protocolGet(h, "/reports/cfmeet.report." + id, { market: SCOPE.market, organization: SCOPE.organization, tenant: SCOPE.tenant, purpose: "support-review" }, { action: "report.read" });
    const accounts = await report("partner_accounts");
    assert.equal(accounts.status, 200, JSON.stringify(accounts.json));
    assert.equal(accounts.json.result.quality, "LIVE", JSON.stringify(accounts.json.result.blockers));
    assert.deepEqual(accounts.json.result.rows.map((x) => [x.state, x.count]), [["SUSPENDED", 1]]);
    const workspaces = await report("partner_workspaces");
    assert.deepEqual(workspaces.json.result.rows.map((x) => [x.state, x.count]), [["ACTIVE", 1]]);
    const queue = await report("verification_queue");
    assert.deepEqual(queue.json.result.rows.map((x) => [x.state, x.count]), [["ACTIVE", 1]]);
  });

  await t.test("an item of a type no adapter pins is quarantined and holds the cursor (fail closed)", async () => {
    const committed = Number((await partition()).last_sequence);
    const unknown = h.fake.publish((n) => X.hqEvent({ sequence: n, type: "partner.payout.changed.v1", producer: "developer-platform", kind: "payout", id: randomUUID() }));
    h.fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-after-hold" }));
    const [r] = await w1.c.tick();
    assert.equal(r.status, "HELD");
    assert.equal(r.reason, "EVENT_TYPE_UNKNOWN");
    const p = await partition();
    assert.equal(Number(p.last_sequence), committed);
    assert.equal(Number(p.hold_sequence), unknown.sequence);
    assert.equal(h.fake.state.consumers[w1.c.consumerName(KEY)], committed, "never ACKed past the hold");
    const [qr] = await q("SELECT reason, event_id, event_type FROM cfmeet_admin.event_quarantine WHERE partition_key = $1", [KEY]);
    assert.deepEqual(qr, { reason: "EVENT_TYPE_UNKNOWN", event_id: unknown.event_id, event_type: "partner.payout.changed.v1" });
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE entity_ref = 'report-after-hold'"))[0].n, 0, "nothing after the hold is applied");
  });
});
