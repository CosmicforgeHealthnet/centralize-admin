"use strict";

// Stage A worker: CF Meet Admin Bridge HQ event feed -> CF Meet Admin.
//
// The feed is hq.events.feed (GET /hq/events, SCOPED_WINDOW): HqEventPage
// {items, next_cursor}, items in increasing sequence; next_cursor is the
// last sequence of the page when more follow, null when the feed is caught
// up. The cursor HQ sends is the last sequence it has committed, which is
// exactly the partition's persisted last_sequence.
//
//   for each approved feed scope (partition), under a fenced lease:
//     1. retry a pending ACK (committed but not yet acknowledged);
//     2. read bounded pages after the committed cursor, following
//        next_cursor until it is null (at most MAX_PAGES_PER_RUN pages);
//     3. verify each item (pinned adapter for its type and producer,
//        subject kind, declared fields, ordering) and apply it in its own
//        transaction; stop at the first item that cannot be verified or
//        applied (quarantine + hold; never skipped);
//     4. ACK the committed cursor to the Bridge (only after commit);
//     5. publish sync-health observations.
//
// At-least-once transport, exactly-once application: replays are recognised
// by event ID + digest, sequences never regress, projections are
// version-fenced. This worker never calls Headquarters, and its ACK to the
// Bridge never depends on Headquarters being online.

const { randomUUID } = require("node:crypto");
const { verifyEvent, rawDigest, PINNED_ADAPTERS } = require("./bridge-events");
const { partitionKeyFor } = require("./store");
const { PINNED_BRIDGE_CONTRACT } = require("../bridge/contracts");
const R = require("../bridge/contracts/registry");

const SESSION_ROTATE_MS = 120 * 1000;
// The Bridge's consumer name is ^[a-z][a-z0-9._-]{0,63}$ (HqEventAckRequest);
// "<consumer>.p-<20 hex>" stays within it for a consumer of at most 40.
const CONSUMER = /^[a-z][a-z0-9._-]{0,39}$/;
const EVENTS_INBOX_PROJECTION = "events.inbox";
const WINDOW_MS = 31 * 24 * 3600 * 1000 - 5 * 60 * 1000;
const MAX_PAGES_PER_RUN = 20;

function contractRevision() {
  const s = R.summary();
  return require("node:crypto").createHash("sha256").update([PINNED_BRIDGE_CONTRACT.source_commit, s.source_artifacts.openapi_sha256, s.source_artifacts.capability_matrix_sha256].join("|")).digest("hex");
}

function createBridgeConsumer({ feed, store, bridgeClient, workerId = "cfmeet-feed-" + randomUUID().slice(0, 8), now = Date.now, logger = () => {}, hooks = {} }) {
  if (!feed || !feed.enabled) throw new Error("FEED_DISABLED");
  if (!CONSUMER.test(String(feed.consumer))) throw new Error("FEED_CONSUMER_INVALID");
  const revision = contractRevision();
  let session = { id: "feed-" + randomUUID(), startedAt: Math.floor(now() / 1000) };

  // The consumer principal is an operator-approved Bridge service subject.
  // Its session belongs to the authenticated workload, not a human login.
  // Rotate before the staging Bridge's five-minute session limit expires.
  function staffFor(scope) {
    if (now() - session.startedAt * 1000 >= SESSION_ROTATE_MS) session = { id: "feed-" + randomUUID(), startedAt: Math.floor(now() / 1000) };
    return { sub: feed.subject, sessionId: session.id, authTime: session.startedAt, acr: feed.acr, role: feed.role, market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant };
  }

  // The Bridge keeps ONE acknowledged sequence per consumer name, while this
  // worker keeps one cursor per feed scope. Each partition therefore ACKs as
  // its own consumer, so partitions never regress each other's ACK. Partition
  // keys hold characters the Bridge refuses in a consumer name (upper case,
  // ':'), so the name carries a digest of the key.
  function consumerName(key) {
    return feed.consumer + ".p-" + require("node:crypto").createHash("sha256").update(key).digest("hex").slice(0, 20);
  }

  function window() {
    const end = now();
    return { start: new Date(end - WINDOW_MS).toISOString(), end: new Date(end).toISOString() };
  }

  // Only the parameters of the capability's pinned query shape (every CF Meet
  // shape is zone- and tenant-scoped; ACK and projection status are SCOPED).
  function queryFor(capabilityId, scope, limit) {
    const shape = R.SHAPE_PARAMS[R.requireCapability(capabilityId).query_shape];
    const query = { market: scope.market, organization: scope.organization, zone: scope.zone, tenant: scope.tenant, purpose: feed.purpose };
    if (shape.includes("limit")) query.limit = limit;
    if (shape.includes("start")) Object.assign(query, window());
    return query;
  }

  async function init() {
    await store.recordContractRevision({ revision, sourceCommit: PINNED_BRIDGE_CONTRACT.source_commit, openapiSha256: R.summary().source_artifacts.openapi_sha256, matrixSha256: R.summary().source_artifacts.capability_matrix_sha256, capabilityCount: R.CAPABILITIES.length, contractVersion: PINNED_BRIDGE_CONTRACT.contract_version });
    return store.ensurePartitions(feed.scopes, feed.consumer);
  }

  async function ack(scope, key, token, sequence) {
    if (hooks.beforeAck) await hooks.beforeAck({ partitionKey: key, sequence });
    try {
      const consumer = consumerName(key);
      const res = await bridgeClient.call("hq.events.ack", { staff: staffFor(scope), query: queryFor("hq.events.ack", scope, 1), body: { consumer, sequence } });
      if (res.result.consumer !== consumer || res.result.acknowledged_sequence !== sequence) return "ACK_MISMATCH";
    } catch (err) {
      logger({ event: "bridge_ack_failed", partition_key: key, category: err.category || "UNKNOWN" });
      return "ACK_FAILED";
    }
    return (await store.recordAck(key, workerId, token, sequence)) ? "ACKED" : "ACK_NOT_RECORDED";
  }

  async function syncPartition(scope, { trigger = "SCHEDULED" } = {}) {
    const key = partitionKeyFor(scope);
    const lease = await store.acquireLease(key, workerId, feed.leaseSeconds);
    if (!lease) return { partitionKey: key, status: "LEASE_LOST" };
    const token = lease.lease_token;
    const runId = await store.startRun({ stage: "BRIDGE_FEED", trigger, partitionKey: key, workerId, token, contractRevision: revision });
    const counts = { received: 0, applied: 0, stale: 0, duplicate: 0, gap_applied: 0, quarantined: 0, scope_conflict: 0, pages: 0 };
    let status = "SUCCEEDED";
    let errorCode = null;
    let leaseLost = false;
    try {
      if (lease.hold_sequence !== null) { status = "HELD"; errorCode = lease.hold_reason; return { partitionKey: key, status, reason: lease.hold_reason }; }
      let last = Number(lease.last_sequence);
      if (Number(lease.acked_sequence) < last) {
        const outcome = await ack(scope, key, token, last);
        if (outcome !== "ACKED") { status = "PARTIAL"; errorCode = outcome; }
      }
      let cursor = last > 0 ? String(last) : null;
      let seen = last;
      pages: for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
        let res;
        try {
          const query = queryFor("hq.events.feed", scope, feed.pageSize);
          if (cursor !== null) query.cursor = cursor;
          res = await bridgeClient.call("hq.events.feed", { staff: staffFor(scope), query });
        } catch (err) {
          status = counts.applied ? "PARTIAL" : "FAILED";
          errorCode = "BRIDGE_" + (err.category || "UNAVAILABLE");
          await store.recordError(key, errorCode);
          break;
        }
        counts.pages += 1;
        // The page itself was validated against the pinned HqEventPage schema
        // by the Bridge client. next_cursor must be the last item's sequence
        // when more follow; anything else is refused before any item is
        // applied (nothing to quarantine: no item is at fault).
        const { items, next_cursor: nextCursor } = res.result;
        if (nextCursor !== null && (!items.length || nextCursor !== String(items[items.length - 1].sequence))) {
          status = counts.applied ? "PARTIAL" : "FAILED";
          errorCode = "FEED_CURSOR_INVALID";
          await store.recordError(key, errorCode);
          break;
        }
        let previous = last;
        for (const item of items) {
          counts.received += 1;
          const seq = item && item.sequence;
          if (!Number.isSafeInteger(seq) || seq <= previous) {
            const outcome = await store.rejectEvent(key, workerId, token, { event: item, reason: Number.isSafeInteger(seq) ? "SEQUENCE_OUT_OF_ORDER" : "SEQUENCE_INVALID", digest: rawDigest(item), delivery: "FEED" });
            counts.quarantined += 1;
            if (outcome === "LEASE_LOST") leaseLost = true;
            status = leaseLost ? "LEASE_LOST" : "HELD";
            errorCode = "SEQUENCE_ANOMALY";
            break pages;
          }
          seen = Math.max(seen, seq);
          const verified = verifyEvent(item, scope, { now: now() });
          if (!verified.ok) {
            const outcome = await store.rejectEvent(key, workerId, token, { event: item, reason: verified.reason, digest: verified.digest, delivery: "FEED" });
            counts.quarantined += 1;
            if (outcome === "LEASE_LOST") leaseLost = true;
            status = leaseLost ? "LEASE_LOST" : "HELD";
            errorCode = verified.reason;
            break pages;
          }
          if (hooks.beforeCommit) await hooks.beforeCommit({ partitionKey: key, sequence: seq });
          const outcome = await store.applyEvent(key, workerId, token, verified.event, verified, { delivery: "FEED", contractRevision: revision });
          if (outcome === "LEASE_LOST") { leaseLost = true; status = "LEASE_LOST"; errorCode = "FENCING_TOKEN_SUPERSEDED"; break pages; }
          if (outcome === "HELD" || outcome === "QUARANTINED_HELD") { counts.quarantined += outcome === "QUARANTINED_HELD" ? 1 : 0; status = "HELD"; errorCode = "PARTITION_HELD"; break pages; }
          if (outcome === "DUPLICATE") counts.duplicate += 1;
          else if (outcome === "STALE") counts.stale += 1;
          else if (outcome === "GAP_APPLIED") counts.gap_applied += 1;
          else if (outcome === "SCOPE_CONFLICT") { counts.scope_conflict += 1; counts.quarantined += 1; }
          else counts.applied += 1;
          last = seq;
          previous = seq;
          if (hooks.afterCommit) await hooks.afterCommit({ partitionKey: key, sequence: seq, outcome });
        }
        // The highest sequence the Bridge has shown (the head once caught up).
        await store.setHead(key, workerId, token, seen);
        if (nextCursor === null) break;
        cursor = nextCursor;
      }
      // ACK only what is committed, never past a hold or an uncommitted event.
      if (!leaseLost) {
        const p = await store.partition(key);
        if (p && Number(p.last_sequence) > Number(p.acked_sequence)) {
          const outcome = await ack(scope, key, token, Number(p.last_sequence));
          if (outcome !== "ACKED" && status === "SUCCEEDED") { status = "PARTIAL"; errorCode = outcome; }
        }
        await store.publishSyncHealth(key);
      }
      return { partitionKey: key, status, reason: errorCode || undefined, ...counts };
    } finally {
      await store.finishRun(runId, { status, counts, errorCode }).catch(() => {});
      if (!leaseLost) await store.releaseLease(key, workerId, token).catch(() => {});
      if (status !== "SUCCEEDED") logger({ event: "bridge_feed_run", partition_key: key, status, reason: errorCode });
    }
  }

  // Reconciliation: Bridge projection status vs local state, rewind re-read
  // of recently passed sequences (late-visible rows), support-case snapshot
  // backfill for open entity gaps, then re-derivation.
  async function reconcilePartition(scope, { trigger = "SCHEDULED", backfill = "GAPS" } = {}) {
    const key = partitionKeyFor(scope);
    const lease = await store.acquireLease(key, workerId, feed.leaseSeconds);
    if (!lease) return { partitionKey: key, status: "LEASE_LOST" };
    const token = lease.lease_token;
    const runId = await store.startRun({ stage: "RECONCILE", trigger, partitionKey: key, workerId, token, contractRevision: revision });
    const counts = { late_applied: 0, rewind_duplicates: 0, rewind_conflicts: 0, backfilled: 0, backfill_stale: 0, backfill_rejected: 0 };
    const details = { local_cursor: Number(lease.last_sequence), local_acked: Number(lease.acked_sequence), hold_sequence: lease.hold_sequence === null ? null : Number(lease.hold_sequence) };
    let status = "SUCCEEDED";
    let errorCode = null;
    try {
      details.bridge_head = lease.head_sequence === null ? null : Number(lease.head_sequence);
      try {
        // ProjectionStatus {projections: [{name, freshness, coverage, last_event_at,
        // lag_seconds, open_gaps, quarantined}]}: the owner events reach the
        // feed through the Bridge's events.inbox projection, so its coverage
        // is the Bridge-side coverage of every pinned adapter's source.
        const res = await bridgeClient.call("hq.projections.status", { staff: staffFor(scope), query: queryFor("hq.projections.status", scope, 1) });
        const inbox = res.result.projections.find((p) => p.name === EVENTS_INBOX_PROJECTION) || null;
        details.bridge_events_inbox = inbox ? { freshness: inbox.freshness, coverage: inbox.coverage, open_gaps: inbox.open_gaps, quarantined: inbox.quarantined, last_event_at: inbox.last_event_at } : null;
        details.bridge_quarantined = inbox ? inbox.quarantined : null;
        const complete = Boolean(inbox) && inbox.coverage === "COMPLETE" && inbox.open_gaps === 0;
        const sources = [...new Map(PINNED_ADAPTERS.adapters.map((a) => [a.source_service + "|" + a.entity_type, a])).values()].map((a) => ({
          source_service: a.source_service, entity_type: a.entity_type, coverage: complete ? "COMPLETE" : "PARTIAL_COVERAGE",
          open_gaps: inbox && Number.isSafeInteger(inbox.open_gaps) ? inbox.open_gaps : 0, last_backfill_status: "NONE", freshness: inbox ? inbox.freshness : "UNAVAILABLE",
        }));
        details.source_coverage = sources.map((x) => ({ source_service: x.source_service, entity_type: x.entity_type, coverage: x.coverage, open_gaps: x.open_gaps, freshness: x.freshness }));
        await store.recordSourceCoverage(sources, res.asOf || new Date(now()).toISOString());
        if (!inbox) { status = "PARTIAL"; errorCode = "PROJECTION_STATUS_INBOX_MISSING"; }
      } catch (err) {
        status = "PARTIAL";
        errorCode = "PROJECTION_STATUS_" + (err.category || "UNAVAILABLE");
      }

      // Rewind: sequences committed by the Bridge after we passed them.
      const last = Number(lease.last_sequence);
      let cursor = Math.max(0, last - feed.rewindEvents);
      rewind: while (cursor < last) {
        let res;
        try {
          const query = queryFor("hq.events.feed", scope, 100);
          if (cursor > 0) query.cursor = String(cursor);
          res = await bridgeClient.call("hq.events.feed", { staff: staffFor(scope), query });
        } catch (err) { status = "PARTIAL"; errorCode = errorCode || "REWIND_" + (err.category || "UNAVAILABLE"); break; }
        const { items, next_cursor: nextCursor } = res.result;
        for (const item of items) {
          if (!Number.isSafeInteger(item.sequence) || item.sequence > last) break rewind;
          if (item.sequence <= cursor) { status = "PARTIAL"; errorCode = errorCode || "REWIND_SEQUENCE_ANOMALY"; break rewind; }
          cursor = item.sequence;
          const verified = verifyEvent(item, scope, { now: now() });
          if (!verified.ok) { await store.rejectEvent(key, workerId, token, { event: item, reason: verified.reason, digest: verified.digest, delivery: "REWIND" }); counts.rewind_conflicts += 1; continue; }
          const outcome = await store.applyEvent(key, workerId, token, verified.event, verified, { delivery: "REWIND", contractRevision: revision });
          if (outcome === "LEASE_LOST") throw Object.assign(new Error(), { leaseLost: true });
          if (outcome === "LATE_APPLIED" || outcome === "LATE_STALE") counts.late_applied += 1;
          else if (outcome === "DUPLICATE") counts.rewind_duplicates += 1;
          else if (outcome.startsWith("QUARANTINED")) counts.rewind_conflicts += 1;
        }
        if (nextCursor === null || !items.length) break;
      }

      // No snapshot backfill contract exists in the CF Meet Bridge interface
      // v1: open entity gaps are reported, never papered over (coverage stays
      // PARTIAL until a rewind closes them).
      const summary = await store.pipelineSummary();
      const part = summary.partitions.find((p) => p.partition_key === key);
      if (backfill === "FULL" || (part && part.open_gaps > 0)) {
        status = "PARTIAL";
        errorCode = errorCode || "BACKFILL_CONTRACT_NOT_AVAILABLE";
      }
      await store.rederive(key);
      const after = (await store.pipelineSummary()).partitions.find((p) => p.partition_key === key);
      details.open_gaps_after = after ? after.open_gaps : null;
      details.open_quarantine_after = after ? after.open_quarantine : null;
      if (status === "SUCCEEDED" && after && (after.open_gaps > 0 || after.open_quarantine > 0 || after.hold_sequence !== null)) status = "PARTIAL";
      return { partitionKey: key, status, reason: errorCode || undefined, counts, details };
    } catch (err) {
      if (err && err.leaseLost) { status = "LEASE_LOST"; errorCode = "FENCING_TOKEN_SUPERSEDED"; return { partitionKey: key, status }; }
      status = "FAILED";
      errorCode = "RECONCILE_FAILED";
      throw err;
    } finally {
      await store.finishRun(runId, { status, counts, details, errorCode }).catch(() => {});
      if (status !== "LEASE_LOST") await store.releaseLease(key, workerId, token).catch(() => {});
    }
  }

  async function tick(opts) {
    const results = [];
    for (const scope of feed.scopes) results.push(await syncPartition(scope, opts));
    return results;
  }

  async function reconcile(opts) {
    const results = [];
    for (const scope of feed.scopes) results.push(await reconcilePartition(scope, opts));
    return results;
  }

  return { init, tick, reconcile, syncPartition, reconcilePartition, consumerName, workerId, revision };
}

module.exports = { createBridgeConsumer, contractRevision };
