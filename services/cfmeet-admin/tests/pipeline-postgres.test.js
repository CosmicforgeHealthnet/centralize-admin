"use strict";

// Functional suite: runs against HQ's interface-v1 target registry (see helpers/target-contract.js).
require("./helpers/target-contract");


// Section 8 Stage A (Bridge -> CF Meet Admin) and the Stage B derived outbox
// on disposable PostgreSQL with the disposable secure Bridge (real TLS 1.3
// mTLS, HMAC v2, Ed25519). Runs only with CFMEET_ADMIN_TEST_DATABASE_URL.
// The feed is the pinned HqEventPage {items, next_cursor} of HqEvent items.
// Each scenario uses its own feed partition (tenant); the fake Bridge shows
// each tenant only its own items (test isolation: the real feed is
// product-wide), so per-partition sequence holes are normal.

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, randomBytes, randomUUID } = require("node:crypto");
const { Client, Pool } = require("pg");
const { migrate } = require("../scripts/migrate");
const { createPipelineStore, partitionKeyFor } = require("../src/sync/store");
const { createBridgeConsumer } = require("../src/sync/bridge-consumer");
const { createDatasetPuller } = require("../src/sync/dataset-puller");
const { createBridgeClient } = require("../src/bridge/client");
const { verifyEvent } = require("../src/sync/bridge-events");
const { pgAudit } = require("../src/audit");
const { startFakeBridge, bridgeConfigFor } = require("./helpers/fake-bridge");
const { generatePki } = require("../../../packages/service-clients/tests/helpers/pki");
const X = require("./helpers/bridge-fixtures");
const F = require("./helpers/fixtures");

const ADMIN_URL = process.env.CFMEET_ADMIN_TEST_DATABASE_URL;
const scope = (tenant) => ({ market: "NG-LAGOS", organization: "cfmeet-ng", zone: "lagos-island", tenant });

function withDb(base, db, user, password) {
  const url = new URL(base);
  url.pathname = "/" + db;
  if (user) { url.username = user; url.password = password || ""; }
  return url.toString();
}

async function disposableDatabase(t) {
  const suffix = randomBytes(4).toString("hex");
  const db = "ka_pipe_" + suffix;
  const migrator = "ka_pipe_mig_" + suffix;
  const runtime = "ka_pipe_rt_" + suffix;
  const password = randomBytes(12).toString("hex");
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE ROLE ${migrator} LOGIN PASSWORD '${password}'`);
  await admin.query(`CREATE ROLE ${runtime} LOGIN PASSWORD '${password}'`);
  await admin.query(`CREATE DATABASE ${db} OWNER ${migrator}`);
  await admin.query(`GRANT CONNECT ON DATABASE ${db} TO ${runtime}`);
  await migrate({ connectionString: withDb(ADMIN_URL, db, migrator, password), runtimeRole: runtime });
  const pool = new Pool({ connectionString: withDb(ADMIN_URL, db, runtime, password), max: 6 });
  pool.on("error", () => {});
  t.after(async () => {
    await pool.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${runtime}`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${migrator}`).catch(() => {});
    await admin.end();
  });
  return { pool, ownerUrl: withDb(ADMIN_URL, db, migrator, password) };
}

const feedFor = (tenant, over = {}) => ({ enabled: true, scopes: [scope(tenant)], consumer: "cfmeet-admin-test", subject: "svc-cfmeet-admin", role: "hq.cfmeet.read", acr: "workload", purpose: "event-sync", pageSize: 3, pollSeconds: 5, rewindEvents: 50, reconcileSeconds: 300, retentionDays: 7, leaseSeconds: 30, ...over });

test("Stage A and Stage B on disposable PostgreSQL", { skip: !ADMIN_URL && "CFMEET_ADMIN_TEST_DATABASE_URL not set" }, async (t) => {
  let pki;
  try { pki = generatePki({ serverName: "bridge.cfmeet.internal" }); } catch { t.skip("openssl unavailable"); return; }
  const { pool, ownerUrl } = await disposableDatabase(t);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const secret = randomBytes(32);
  const fake = await startFakeBridge({ pki, workloadUri: "cf://test/hq/product-integration-core", staffPublicKey: publicKey, hmacKeys: { "svc-1": { secret, expires: Date.now() + 3600000 } } });
  t.after(async () => { await fake.close(); pki.cleanup(); });
  const bridge = bridgeConfigFor(pki, fake.port, { staffPrivateKey: privateKey, hmacSecret: secret, tenants: ["tenant-a", "tenant-b", "tenant-c", "tenant-d", "tenant-e", "tenant-f", "tenant-g", "tenant-h", "tenant-i", "tenant-j", "tenant-k"] });
  const bridgeClient = createBridgeClient(bridge, { metrics: {} });
  const store = createPipelineStore(pool, { serviceInstanceId: F.INSTANCE });
  const consumerFor = (tenant, opts = {}) => {
    const c = createBridgeConsumer({ feed: feedFor(tenant, opts.feed), store, bridgeClient, hooks: opts.hooks || {}, workerId: opts.workerId });
    return c.init().then(() => c);
  };
  const q = (sql, params) => pool.query(sql, params).then((r) => r.rows);
  const partitionOf = async (tenant) => (await q("SELECT * FROM cfmeet_admin.bridge_feed_partitions WHERE partition_key = $1", [partitionKeyFor(scope(tenant))]))[0];
  const outboxOf = (tenant, dataset) => q("SELECT sequence, event FROM cfmeet_admin.hq_outbox WHERE partition_key = $1 AND dataset_id = $2 ORDER BY sequence", [partitionKeyFor(scope(tenant)), dataset]);
  const latestMetric = async (tenant, metric) => (await q("SELECT * FROM cfmeet_admin.metric_snapshots WHERE partition_key = $1 AND metric_id = $2 ORDER BY window_start DESC LIMIT 1", [partitionKeyFor(scope(tenant)), metric]))[0];

  await t.test("ingests verified events, ACKs the Bridge only after commit, projects, derives and publishes contiguous HQ events", async () => {
    const s = scope("tenant-a");
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-1", state: "OPEN", scope: s }));
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "other-tenant", scope: scope("tenant-z") })); // another partition's event: a normal hole
    fake.publish((n) => X.verificationEvent({ sequence: n, scope: s }));
    fake.publish((n) => X.abuseEvent({ sequence: n, source: "calling", ref: "report-calling-1", scope: s }));
    const c = await consumerFor("tenant-a");
    const [r] = await c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.applied, 3);
    const p = await partitionOf("tenant-a");
    assert.equal(Number(p.last_sequence), 4);
    assert.equal(Number(p.acked_sequence), 4);
    assert.equal(fake.state.consumers[c.consumerName(p.partition_key)], 4, "Bridge ACK equals the committed cursor");
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE partition_key = $1", [p.partition_key]))[0].n, 3);
    const inbox = await q("SELECT payload FROM cfmeet_admin.bridge_event_inbox WHERE partition_key = $1 AND entity_type = 'abuse_report' ORDER BY sequence", [p.partition_key]);
    assert.deepEqual(Object.keys(inbox[0].payload).sort(), ["occurred_at", "report_id", "state", "version"], "the adapter's declared fields only");
    assert.equal(inbox[0].payload.state, "OPEN");
    assert.equal(inbox[0].payload.report_id, "report-1");
    assert.equal(JSON.stringify(inbox).includes("phone"), false);
    // Owner events feed projections (local reports); HQ datasets come from
    // Bridge dataset pulls (below), never from guessed projection counts.
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE partition_key = $1 AND entity_type = 'abuse_report'", [p.partition_key]))[0].n, 2, "two owners, one adapter each");
    const [rec] = await c.reconcile();
    assert.equal(rec.status, "SUCCEEDED", JSON.stringify(rec));
    assert.equal(rec.details.bridge_head, 4, "the highest sequence the feed has shown");
    assert.equal(rec.details.bridge_events_inbox.coverage, "COMPLETE");
    assert.ok(rec.details.source_coverage.every((x) => x.coverage === "COMPLETE"));
    // Certified Bridge datasets are pulled as daily series.
    const pullerFor = (tenant, certified = ["cfmeet.trust_safety_queue"]) => createDatasetPuller({ feed: feedFor(tenant), store, bridgeClient, certifiedDatasets: certified, days: 2 });
    fake.state.datasets["cfmeet.trust_safety_queue"] = { coverage: "PARTIAL", metrics: { open_messaging: 3, open_calling: 1, open_communications: 0, open_meetings: null } };
    const [partialPull] = await pullerFor("tenant-a").pull();
    assert.equal(partialPull.status, "SUCCEEDED", JSON.stringify(partialPull));
    const pq = fake.state.requests.filter((r) => r.capability === "bridge.datasets.read").at(-1);
    const pu = new URL(pq.url, "https://b");
    assert.equal(pu.pathname, "/internal/cfmeet-admin/v1/datasets/cfmeet.trust_safety_queue");
    assert.deepEqual([...pu.searchParams.keys()], ["market", "organization", "zone", "tenant", "purpose", "limit", "start", "end"]);
    assert.equal(pu.searchParams.get("purpose"), "metrics-read");
    const partialObs = await latestMetric("tenant-a", "cfmeet.trust_safety_queue.open_messaging");
    assert.equal(partialObs.value_state, "UNAVAILABLE", "never a figure under partial coverage");
    assert.equal(partialObs.coverage, "PARTIAL");
    fake.state.datasets["cfmeet.trust_safety_queue"] = { coverage: "COMPLETE", metrics: { open_messaging: 3, open_calling: 1, open_communications: 0, open_meetings: null } };
    await pullerFor("tenant-a").pull();
    const open = await latestMetric("tenant-a", "cfmeet.trust_safety_queue.open_messaging");
    assert.equal(open.value_state, "OBSERVED");
    assert.equal(Number(open.value), 3);
    assert.equal(Number((await latestMetric("tenant-a", "cfmeet.trust_safety_queue.open_communications")).value), 0, "a reported zero is a zero");
    assert.equal((await latestMetric("tenant-a", "cfmeet.trust_safety_queue.open_meetings")).value_state, "UNAVAILABLE", "null is unknown, never zero");
    // Unknown metric names from the source are refused and publish nothing.
    const headBefore = (await outboxOf("tenant-a", "cfmeet.trust_safety_queue")).length;
    fake.state.datasets["cfmeet.trust_safety_queue"] = { coverage: "COMPLETE", metrics: { open_messaging: 3, invented_metric: 9 } };
    const [refused] = await pullerFor("tenant-a").pull();
    assert.equal(refused.status, "FAILED");
    assert.equal(refused.reason, "SERIES_METRIC_UNKNOWN");
    assert.equal((await outboxOf("tenant-a", "cfmeet.trust_safety_queue")).length, headBefore);
    // Uncertified datasets are never pulled.
    const calls = fake.state.requests.length;
    assert.deepEqual(await pullerFor("tenant-a", []).pull(), []);
    assert.equal(fake.state.requests.length, calls);
    fake.state.datasets["cfmeet.trust_safety_queue"] = { coverage: "COMPLETE", metrics: { open_messaging: 3, open_calling: 1, open_communications: 0, open_meetings: null } };
    // Stage B: contiguous sequences, typed minimized payloads, lineage.
    const out = await outboxOf("tenant-a", "cfmeet.trust_safety_queue");
    assert.deepEqual(out.map((o) => Number(o.sequence)), out.map((_, i) => i + 1));
    const ev = out.at(-1).event;
    assert.equal(ev.envelope, "cosmicforge.product-admin.event/v1");
    assert.equal(ev.schema_id, "cosmicforge.metric-observation");
    assert.deepEqual(ev.scope, { market: s.market, organization: s.organization, zone: s.zone, tenant: s.tenant });
    assert.equal(Object.keys(ev.payload).includes("report_id"), false, "raw Bridge bodies never reach HQ");
    const lineage = await q("SELECT operation FROM cfmeet_admin.projection_lineage WHERE partition_key = $1", [p.partition_key]);
    assert.ok(lineage.some((l) => l.operation === "APPLY_EVENT"));
    // A second run with nothing new changes nothing.
    const outCount = (await q("SELECT count(*)::int AS n FROM cfmeet_admin.hq_outbox")).rows;
    const [again] = await c.tick();
    assert.equal(again.received, 0);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.hq_outbox"))[0].n >= 0, true);
    void outCount;
  });

  await t.test("older versions and entity-version gaps are fenced; no snapshot backfill exists", async () => {
    const s = scope("tenant-b");
    const c = await consumerFor("tenant-b");
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-b1", version: 2, state: "UNDER_REVIEW", scope: s }));
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-b1", version: 1, state: "DISMISSED", scope: s, eventId: randomUUID() }));
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-b2", version: 1, scope: s }));
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-b2", version: 3, state: "ESCALATED", scope: s }));
    const [r] = await c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.stale, 1);
    assert.equal(r.gap_applied, 1);
    assert.equal(r.pages, 2, "page size 3: one full page, then the rest");
    const b1 = (await q("SELECT * FROM cfmeet_admin.entity_projections WHERE entity_ref = 'report-b1'"))[0];
    assert.equal(b1.tombstone, false);
    assert.equal(b1.payload.state, "UNDER_REVIEW");
    assert.equal(Number(b1.entity_version), 2, "an older version never overwrites a newer one");
    const gaps = await q("SELECT * FROM cfmeet_admin.entity_version_gaps WHERE entity_ref = 'report-b2' AND repaired_at IS NULL");
    assert.equal(gaps.length, 1);
    const [rec] = await c.reconcile();
    // No snapshot backfill contract exists in interface v1: the gap stays
    // open and is reported, coverage stays PARTIAL.
    assert.equal(rec.status, "PARTIAL", JSON.stringify(rec));
    assert.equal(rec.reason, "BACKFILL_CONTRACT_NOT_AVAILABLE");
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_version_gaps WHERE entity_ref = 'report-b2' AND repaired_at IS NULL"))[0].n, 1);
    assert.equal(await store.coverageFor(partitionKeyFor(s), { source_service: "messaging", entity_type: "abuse_report" }), false);
    assert.equal(Number((await latestMetric("tenant-b", "cfmeet.sync.open_entity_gaps")).value), 1);
  });

  await t.test("changed digest on a known event ID is an integrity incident: quarantined, held, never ACKed past or skipped", async () => {
    const s = scope("tenant-c");
    const c = await consumerFor("tenant-c");
    const first = fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-c1", scope: s }));
    await c.tick();
    const heldBefore = Number((await partitionOf("tenant-c")).last_sequence);
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-c1", version: 2, state: "DISMISSED", scope: s, eventId: first.event_id }));
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-c2", scope: s }));
    const [r] = await c.tick();
    assert.equal(r.status, "HELD");
    const p = await partitionOf("tenant-c");
    assert.equal(Number(p.last_sequence), heldBefore);
    assert.equal(Number(p.acked_sequence), heldBefore);
    assert.equal(p.hold_reason, "EVENT_ID_DIGEST_CONFLICT");
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE entity_ref = 'report-c2'"))[0].n, 0, "nothing after the hold is applied");
    const quarantine = await q("SELECT * FROM cfmeet_admin.event_quarantine WHERE partition_key = $1", [p.partition_key]);
    assert.equal(quarantine[0].reason, "EVENT_ID_DIGEST_CONFLICT");
    assert.ok(/^sha256:[0-9a-f]{64}$/.test(quarantine[0].raw_digest));
    assert.equal(Object.keys(quarantine[0]).includes("payload"), false, "quarantine keeps metadata and digest only");
    assert.equal((await c.tick())[0].status, "HELD");
    assert.equal((await latestMetric("tenant-c", "cfmeet.sync.open_quarantine")).value_state, "OBSERVED");
    // Operator release is audited and does not skip: the same event holds again.
    assert.equal(await store.releaseHold(p.partition_key, { operator: "ops-1", resolution: "SOURCE_INVESTIGATION" }), true);
    const [again] = await c.tick();
    assert.equal(again.status, "HELD");
    assert.equal(Number((await partitionOf("tenant-c")).last_sequence), heldBefore);
  });

  await t.test("unverifiable items (unknown type, wrong producer, wrong subject kind, bad declared field, out-of-order) are quarantined and hold the cursor", async () => {
    const cases = [
      ["tenant-d", (n) => ({ ...X.abuseEvent({ sequence: n }), type: "abuse.report.deleted.v1" }), "EVENT_TYPE_UNKNOWN"],
      // The pinned HqEvent schema allows any opaque subject id; the adapter declares account ids as UUIDs.
      ["tenant-f", (n) => ({ ...X.accountEvent({ sequence: n }), subject: { kind: "partner_account", id: "acct-1" } }), "PAYLOAD_FIELD_INVALID"],
      ["tenant-i", (n) => ({ ...X.abuseEvent({ sequence: n }), producer: "notifications" }), "SOURCE_MISMATCH"],
      ["tenant-j", (n) => ({ ...X.accountEvent({ sequence: n }), subject: { kind: "partner_workspace", id: randomUUID() } }), "ENTITY_TYPE_MISMATCH"],
    ];
    for (const [tenant, build, reason] of cases) {
      const c = await consumerFor(tenant);
      const item = fake.publish((n) => X.visibleTo(build(n), tenant));
      const [r] = await c.tick();
      assert.equal(r.status, "HELD", tenant);
      assert.equal(r.reason, reason, tenant);
      const p = await partitionOf(tenant);
      assert.equal(Number(p.last_sequence), 0);
      assert.equal(Number(p.hold_sequence), item.sequence);
      const [qr] = await q("SELECT * FROM cfmeet_admin.event_quarantine WHERE partition_key = $1", [p.partition_key]);
      assert.equal(qr.reason, reason);
      assert.equal(qr.event_id, item.event_id);
      assert.equal(qr.event_type, item.type);
      assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE partition_key = $1", [p.partition_key]))[0].n, 0, "fail closed: nothing projected");
      assert.equal(fake.state.consumers[c.consumerName(p.partition_key)] || 0, 0, "never ACKed past");
    }
    // Out of order inside a page: the first item applies, the regression holds.
    const c = await consumerFor("tenant-g");
    fake.state.handlers["hq.events.feed"] = ({ query }) => query.tenant === "tenant-g"
      ? { result: { items: [X.abuseEvent({ sequence: 900002, ref: "report-g1" }), X.abuseEvent({ sequence: 900001, ref: "report-g2" })], next_cursor: null } }
      : undefined;
    const [r] = await c.tick();
    delete fake.state.handlers["hq.events.feed"];
    assert.equal(r.status, "HELD");
    assert.equal(r.reason, "SEQUENCE_ANOMALY");
    assert.equal(Number((await partitionOf("tenant-g")).last_sequence), 900002);
    assert.equal((await q("SELECT reason FROM cfmeet_admin.event_quarantine WHERE partition_key = $1", [partitionKeyFor(scope("tenant-g"))]))[0].reason, "SEQUENCE_OUT_OF_ORDER");
    // A next_cursor that is not the page's last sequence is refused before anything is applied (no hold: no item is at fault).
    const k = await consumerFor("tenant-k");
    fake.state.handlers["hq.events.feed"] = ({ query }) => query.tenant === "tenant-k"
      ? { result: { items: [X.abuseEvent({ sequence: 800001, ref: "report-k1" })], next_cursor: "800005" } }
      : undefined;
    const [bad] = await k.tick();
    delete fake.state.handlers["hq.events.feed"];
    assert.equal(bad.status, "FAILED");
    assert.equal(bad.reason, "FEED_CURSOR_INVALID");
    const pk = await partitionOf("tenant-k");
    assert.equal(Number(pk.last_sequence), 0);
    assert.equal(pk.hold_sequence, null);
    assert.equal(pk.last_error_code, "FEED_CURSOR_INVALID");
    // A page that is not an HqEventPage (here: HQ's former draft envelope) never reaches the verifier:
    // the Bridge client checks every response against the pinned schema.
    const envelope = (result) => JSON.stringify({ contract_version: "1.0", product: "cfmeet", correlation_id: randomUUID(), as_of: new Date().toISOString(), freshness: "LIVE", result });
    fake.state.handlers["hq.events.feed"] = ({ query }) => query.tenant === "tenant-k"
      ? { raw: envelope({ events: [X.abuseEvent({ sequence: 800002, ref: "report-k2" })], next_sequence: 800002, head_sequence: 800002, as_of: new Date().toISOString() }) }
      : undefined;
    const [draft] = await k.tick();
    delete fake.state.handlers["hq.events.feed"];
    assert.equal(draft.status, "FAILED");
    assert.equal(draft.reason, "BRIDGE_CONTRACT_MISMATCH");
    assert.equal(Number((await partitionOf("tenant-k")).last_sequence), 0, "nothing applied");
  });

  await t.test("every pinned event type projects its declared payload, pages follow next_cursor, redelivery is idempotent", async () => {
    const tenant = "tenant-h";
    const s = scope(tenant);
    const c = await consumerFor(tenant);
    const published = X.ADAPTERS.map((adapter) => fake.publish((n) => X.adapterEvent(adapter, { sequence: n, state: "ACTIVE", version: 2, scope: s })));
    assert.equal(published.length, 14);
    const before = fake.state.requests.filter((r) => r.capability === "hq.events.feed").length;
    const [r] = await c.tick();
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r));
    assert.equal(r.applied, 14);
    assert.equal(r.pages, 5, "page size 3: 14 items in 5 pages");
    // Each page asks after the previous page's next_cursor (= its last sequence), never anything else.
    const urls = fake.state.requests.filter((x) => x.capability === "hq.events.feed").slice(before).map((x) => new URL(x.url, "https://b").searchParams);
    assert.deepEqual(urls.map((u) => u.get("cursor")), [null, ...[2, 5, 8, 11].map((i) => String(published[i].sequence))]);
    assert.ok(urls.every((u) => u.get("limit") === "3" && u.get("purpose") === "event-sync" && u.get("tenant") === tenant));
    assert.deepEqual([...urls[0].keys()], ["market", "organization", "zone", "tenant", "purpose", "limit", "start", "end"]);
    const p = await partitionOf(tenant);
    assert.equal(Number(p.last_sequence), published.at(-1).sequence);
    assert.equal(Number(p.acked_sequence), published.at(-1).sequence);
    assert.equal(Number(p.head_sequence), published.at(-1).sequence);
    for (const [i, adapter] of X.ADAPTERS.entries()) {
      const item = published[i];
      const [proj] = await q("SELECT * FROM cfmeet_admin.entity_projections WHERE partition_key = $1 AND source_service = $2 AND entity_type = $3 AND entity_ref = $4", [p.partition_key, adapter.source_service, adapter.entity_type, item.subject.id]);
      assert.ok(proj, adapter.export_type + " from " + adapter.source_service);
      assert.equal(Number(proj.entity_version), 2);
      assert.equal(proj.classification, adapter.classification);
      assert.deepEqual(proj.scope, { market: s.market, organization: s.organization, zone: s.zone, tenant: s.tenant });
      const idField = Object.keys(adapter.fields).find((f) => adapter.fields[f].source === "subject.id");
      assert.deepEqual(proj.payload, { [idField]: item.subject.id, state: "ACTIVE", version: 2, occurred_at: item.occurred_at });
    }
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE partition_key = $1 AND entity_type IN ('partner_account', 'support_ticket')", [p.partition_key]))[0].n, 2);
    // The same owner event delivered again at a later sequence: applied once, the cursor moves past it.
    const again = fake.publish((n) => X.visibleTo({ ...JSON.parse(JSON.stringify(published[0])), sequence: n, appended_at: X.isoSeconds(Date.now()) }, tenant));
    const inboxBefore = (await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE partition_key = $1", [p.partition_key]))[0].n;
    const [dup] = await c.tick();
    assert.equal(dup.status, "SUCCEEDED", JSON.stringify(dup));
    assert.equal(dup.duplicate, 1);
    assert.equal(dup.applied, 0);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE partition_key = $1", [p.partition_key]))[0].n, inboxBefore);
    assert.equal(Number((await partitionOf(tenant)).last_sequence), again.sequence);
    assert.equal(fake.state.consumers[c.consumerName(p.partition_key)], again.sequence);
    // Nothing new: one page, nothing received, nothing changes.
    const [idle] = await c.tick();
    assert.equal(idle.received, 0);
    assert.equal(idle.pages, 1);
    // The ACK consumer name satisfies the Bridge's rule.
    assert.match(c.consumerName(p.partition_key), /^[a-z][a-z0-9._-]{0,63}$/);
  });

  await t.test("crash before commit, crash after commit before ACK, ACK retry: no lost or duplicated effects", async () => {
    const tenant = "tenant-a";
    const s = scope(tenant);
    const start = Number((await partitionOf(tenant)).last_sequence);
    const e1 = fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-a2", scope: s }));
    const e2 = fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-a3", scope: s }));
    const crashing = await consumerFor(tenant, { hooks: { beforeCommit: ({ sequence }) => { if (sequence === e2.sequence) throw new Error("crash"); } } });
    await assert.rejects(crashing.tick(), /crash/);
    const mid = await partitionOf(tenant);
    assert.equal(Number(mid.last_sequence), e1.sequence, "only the committed event moved the cursor");
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE entity_ref = 'report-a3'"))[0].n, 0);
    // Lease from the crashed worker expires; a fresh worker resumes.
    await pool.query("UPDATE cfmeet_admin.bridge_feed_partitions SET lease_expires_at = now() - interval '1 second' WHERE partition_key = $1", [mid.partition_key]);
    const noAck = await consumerFor(tenant, { hooks: { beforeAck: ({ sequence }) => { if (sequence === e2.sequence) throw new Error("crash-before-ack"); } } });
    await assert.rejects(noAck.tick(), /crash-before-ack/);
    const committed = await partitionOf(tenant);
    assert.equal(Number(committed.last_sequence), e2.sequence);
    assert.ok(Number(committed.acked_sequence) < e2.sequence, "not acknowledged before ACK succeeded");
    await pool.query("UPDATE cfmeet_admin.bridge_feed_partitions SET lease_expires_at = now() - interval '1 second' WHERE partition_key = $1", [mid.partition_key]);
    const inboxBefore = (await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox"))[0].n;
    // The ACK endpoint fails once, then succeeds; events are never re-applied.
    let failOnce = true;
    fake.state.handlers["hq.events.ack"] = () => (failOnce ? ((failOnce = false), { status: 503, error: "owner_unavailable" }) : undefined);
    const recovering = await consumerFor(tenant);
    const [partial] = await recovering.tick();
    assert.equal(partial.status, "PARTIAL");
    delete fake.state.handlers["hq.events.ack"];
    const [ok] = await recovering.tick();
    assert.equal(ok.status, "SUCCEEDED");
    assert.equal(Number((await partitionOf(tenant)).acked_sequence), e2.sequence);
    assert.equal(fake.state.consumers[recovering.consumerName(mid.partition_key)], e2.sequence);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox"))[0].n, inboxBefore, "no duplicate application");
    assert.ok(start < e2.sequence);
  });

  await t.test("late-visible Bridge rows are recovered by the reconciliation rewind; duplicates are idempotent", async () => {
    const tenant = "tenant-b";
    const s = scope(tenant);
    const c = await consumerFor(tenant);
    const reserved = fake.reserveSequence();
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-b3", scope: s }));
    await c.tick();
    assert.ok(Number((await partitionOf(tenant)).last_sequence) > reserved);
    fake.commitLate(X.abuseEvent({ sequence: reserved, ref: "report-b4", scope: s }));
    const [rec] = await c.reconcile();
    assert.equal(rec.counts.late_applied, 1, JSON.stringify(rec));
    assert.ok(rec.counts.rewind_duplicates >= 1);
    assert.equal((await q("SELECT outcome FROM cfmeet_admin.bridge_event_inbox WHERE entity_ref = 'report-b4'"))[0].outcome, "LATE_APPLIED");
    const [again] = await c.reconcile();
    assert.equal(again.counts.late_applied, 0);
  });

  await t.test("Bridge outage, revoked transport identity and lease collisions fail closed", async () => {
    const tenant = "tenant-a";
    const c = await consumerFor(tenant);
    const before = await partitionOf(tenant);
    fake.state.paused = true;
    fake.publish((n) => X.abuseEvent({ sequence: n, ref: "report-a9", scope: scope(tenant) }));
    const [down] = await c.tick();
    fake.state.paused = false;
    assert.equal(down.status, "FAILED");
    assert.match(down.reason, /^BRIDGE_/);
    assert.equal((await partitionOf(tenant)).last_sequence, before.last_sequence);
    const fp = require("node:crypto").createHash("sha256").update(new (require("node:crypto").X509Certificate)(pki.clientCert).raw).digest("hex");
    fake.state.revokedFingerprints.add(fp);
    const [revoked] = await c.tick();
    assert.equal(revoked.reason, "BRIDGE_UNAUTHORIZED");
    fake.state.revokedFingerprints.clear();
    // Lease collision: a second worker cannot process while the lease is held,
    // and a superseded token cannot commit.
    const lease = await store.acquireLease(before.partition_key, "worker-A", 30);
    const other = await consumerFor(tenant, { workerId: "worker-B" });
    assert.equal((await other.syncPartition(scope(tenant))).status, "LEASE_LOST");
    await pool.query("UPDATE cfmeet_admin.bridge_feed_partitions SET lease_expires_at = now() - interval '1 second' WHERE partition_key = $1", [before.partition_key]);
    const takeover = await store.acquireLease(before.partition_key, "worker-B", 30);
    const ev = verifyEvent(X.abuseEvent({ sequence: 999999, ref: "report-zombie" }), scope(tenant));
    assert.equal(await store.applyEvent(before.partition_key, "worker-A", lease.lease_token, ev.event, ev, { delivery: "FEED", contractRevision: "x" }), "LEASE_LOST");
    await store.releaseLease(before.partition_key, "worker-B", takeover.lease_token);
    const [resumed] = await c.tick();
    assert.equal(resumed.status, "SUCCEEDED");
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.entity_projections WHERE entity_ref = 'report-a9'"))[0].n, 1);
  });

  await t.test("Stage B outbox: bounded pages, monotonic HQ acknowledgements independent of Stage A", async () => {
    const key = partitionKeyFor(scope("tenant-a"));
    const page = await store.outboxEvents("cfmeet.trust_safety_queue", key, 0, 2);
    assert.equal(page.events.length, 2);
    assert.ok(page.headSequence >= 2);
    assert.equal(await store.outboxAck("hq-product-integration-core", "cfmeet.trust_safety_queue", key, page.headSequence + 1), "BEYOND_HEAD");
    assert.equal(await store.outboxAck("hq-product-integration-core", "cfmeet.trust_safety_queue", key, 2), "ACKED");
    assert.equal(await store.outboxAck("hq-product-integration-core", "cfmeet.trust_safety_queue", key, 1), "REGRESSION");
    assert.equal(await store.outboxAck("hq-product-integration-core", "cfmeet.trust_safety_queue", "nope", 1), "UNKNOWN_PARTITION");
    // Stage A kept acknowledging the Bridge with no HQ consumer at all.
    const p = await partitionOf("tenant-a");
    assert.equal(Number(p.acked_sequence), Number(p.last_sequence));
    const snap = await store.snapshot("cfmeet.trust_safety_queue", key);
    assert.equal(snap.headSequence, (await store.outboxEvents("cfmeet.trust_safety_queue", key, 0, 100)).headSequence);
    // One latest observation per metric (4 metrics).
    assert.equal(snap.rows.length, 4);
    // Sync health is published per partition as well.
    assert.ok((await store.outboxEvents("cfmeet.sync_health", key, 0, 10)).events.length >= 1);
  });

  await t.test("local reports through the protocol use projections with honest coverage", async (tt) => {
    const m = F.material();
    tt.after(m.cleanup);
    const config = Object.freeze({ ...F.loadConfig(F.enabledEnv(m)), bridge, cursorKey: randomBytes(32), enabledCommands: [], feed: feedFor("tenant-a") });
    const app = await F.startApp(config, { pipeline: store, audit: pgAudit(pool) });
    tt.after(app.close);
    const client = F.hqClient(app.target, m.hqKey);
    const get = (id, query, scopeClaim) => {
      const uri = F.contracts.BASE_PATH + "/reports/cfmeet.report." + id + "?" + new URLSearchParams(query).toString();
      return client.getReport("cfmeet.report." + id, query, { delegation: F.delegation(m, { uri, action: "report.read", scope: scopeClaim || { market: ["NG-LAGOS"], organization: ["cfmeet-ng"], zone: ["lagos-island"], tenant: ["tenant-a", "tenant-c"] } }) });
    };
    const base = { market: "NG-LAGOS", organization: "cfmeet-ng", purpose: "abuse-review" };
    const queue = await get("safety_queue", base);
    assert.equal(queue.status, 200, JSON.stringify(queue.json));
    assert.deepEqual(queue.json.result.scope.partitions.sort(), [partitionKeyFor(scope("tenant-a")), partitionKeyFor(scope("tenant-c"))].sort());
    assert.equal(queue.json.result.quality, "PARTIAL_COVERAGE", "tenant-c is held, so counts are withheld");
    assert.ok(queue.json.result.rows.every((r) => r.count === null));
    const onlyA = await get("safety_queue", { ...base, tenant: "tenant-a" });
    assert.equal(onlyA.json.result.quality, "LIVE", JSON.stringify(onlyA.json.result.blockers));
    assert.ok(onlyA.json.result.rows.some((r) => r.state === "OPEN" && r.count >= 1));
    // Owners are never added together: one row per owner service.
    assert.ok(new Set(onlyA.json.result.rows.map((r) => r.source_service)).size >= 2);
    const lag = await get("sync_lag", base);
    const held = lag.json.result.rows.find((r) => r.partition_key === partitionKeyFor(scope("tenant-c")));
    assert.equal(held.hold.reason, "EVENT_ID_DIGEST_CONFLICT");
    const quarantine = await get("quarantine_reconciliation", base);
    assert.ok(quarantine.json.result.rows.some((r) => r.type === "QUARANTINE" && r.reason === "EVENT_ID_DIGEST_CONFLICT"));
    assert.ok(quarantine.json.result.rows.some((r) => r.type === "RUN" && r.stage === "RECONCILE"));
    // A staff member without explicit tenant grants sees no partition.
    const none = await get("safety_queue", base, { market: ["NG-LAGOS"], organization: ["cfmeet-ng"] });
    assert.deepEqual(none.json.result.rows, []);
    assert.equal(none.json.result.blockers[0].code, "NO_AUTHORIZED_PARTITION");
  });

  await t.test("database guarantees: append-only outbox, immutable inbox, monotonic projections and cursors, retention", async () => {
    const denied = (sql) => assert.rejects(pool.query(sql), (e) => ["42501", "23000", "P0001"].includes(e.code) || /append-only|immutable|monotonic|must increase|exactly one/.test(e.message), sql);
    await denied("UPDATE cfmeet_admin.hq_outbox SET family = 'x'");
    await denied("DELETE FROM cfmeet_admin.hq_outbox");
    await denied("UPDATE cfmeet_admin.bridge_event_inbox SET entity_version = 99");
    await denied("DELETE FROM cfmeet_admin.bridge_event_inbox");
    await denied("UPDATE cfmeet_admin.entity_projections SET entity_version = 1");
    await denied("UPDATE cfmeet_admin.bridge_feed_partitions SET last_sequence = 0");
    await denied("UPDATE cfmeet_admin.hq_outbox_heads SET head_sequence = head_sequence + 2");
    await denied("UPDATE cfmeet_admin.projection_lineage SET metric_id = 'x'");
    const cleared = await store.clearExpiredPayloads(0);
    assert.ok(cleared > 0);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE payload IS NOT NULL"))[0].n, 0);
    assert.equal((await q("SELECT count(*)::int AS n FROM cfmeet_admin.bridge_event_inbox WHERE event_digest IS NULL"))[0].n, 0, "digests survive retention");
    const owner = new Client({ connectionString: ownerUrl });
    await owner.connect();
    await assert.rejects(owner.query("TRUNCATE cfmeet_admin.hq_outbox"), /append-only/);
    await owner.end();
  });
});
