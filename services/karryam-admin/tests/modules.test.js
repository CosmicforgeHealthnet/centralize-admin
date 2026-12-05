"use strict";

// Section 6 module reads, end to end through Protocol 1.1 against the
// disposable secure Bridge (real TLS 1.3 mTLS, HMAC v2, Ed25519). For every
// module: valid list/detail, staff/grant/scope denials, filter and
// pagination bounds, missing source, source-blocked collections, DTO shape,
// audit and sensitive-access records.

const test = require("node:test");
const assert = require("node:assert/strict");
const { startBridgeHarness, protocolGet, opensslAvailable, SCOPE } = require("./helpers/bridge-harness");
const { MODULES, collectionsOf, capabilityMap } = require("../src/modules/catalog");
const R = require("../src/bridge/contracts/registry");
const { SECTIONS, MODULE_SECTIONS, readSections } = require("../src/security/sections");
const F = require("./helpers/fixtures");

const skip = (!opensslAvailable() && "openssl unavailable") || F.HQ_CLAIMS_SKIP;
const FAMILIES = ["OwnerResourcesSnapshot", "VendorResourcesSnapshot", "SupportResourcesSnapshot", "TaxiSnapshot"];
const servable = (c) => c.method === "GET" && ["READ_ONLY", "AVAILABLE"].includes(c.matrix_state) && FAMILIES.some((f) => JSON.stringify(c.result_schema).includes("schemas/" + f));
const scopeQuery = (extra = {}) => ({ market: SCOPE.market, organization: SCOPE.organization, zone: SCOPE.zone, tenant: SCOPE.tenant, purpose: "case_review", ...extra });

test("module catalog: every inventory capability belongs to exactly one module and counts match the source", () => {
  const counts = {};
  for (const c of R.CAPABILITIES) counts[c.module] = (counts[c.module] || 0) + 1;
  assert.deepEqual(counts, { platform: 10, support: 23, finance: 1, verification: 25, analytics: 14, marketing: 2, taxi: 24, customer: 20, dispatch: 42, hauling: 28, fleet: 68, media: 3, pricing: 34, vendor: 88, wallet: 80, referral: 34, governance: 23, notification: 16, partner: 10 });
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 545);
  const map = capabilityMap({ bridge: { enabled: false }, enabledCommands: [] });
  assert.equal(map.length, 545);
  assert.equal(new Set(map.map((e) => e.bridge_capability_id)).size, 545);
  // Retired Bridge-local approvals: inventoried, never carried, never a Karryam capability.
  const retired = map.filter((e) => e.kind === "RETIRED");
  assert.equal(retired.length, 26);
  assert.ok(retired.every((e) => e.exposure_state === "RETIRED" && e.karryam_capability_id === null && e.blocker_codes.includes("APPROVAL_MOVED_TO_HQ")));
  assert.ok(retired.every((e) => /^(?:[a-z]+\.command\.approval|hq\.approvals)\.(?:propose|decide)$/.test(e.bridge_capability_id)));
  // Even an enrolled Bridge with every command enabled never carries them.
  const enrolled = capabilityMap({ bridge: { enabled: true, zones: ["z"], tenants: ["t"] }, enabledCommands: R.CAPABILITIES.map((c) => "karryam." + c.id) });
  assert.ok(enrolled.filter((e) => e.kind === "RETIRED").every((e) => e.exposure_state === "RETIRED"));
  // The new referral and verification collections are module reads.
  const collectionIds = (id) => collectionsOf(MODULES.find((m) => m.id === id)).map((c) => c.id);
  for (const id of ["referral.resources.programmes.list", "referral.resources.campaigns.list", "referral.resources.campaigns.detail", "referral.resources.campaign-leaderboards.list"]) assert.ok(collectionIds("referral").includes(id), id);
  for (const id of ["verification.resources.provider-cases.list", "verification.resources.provider-case-documents.detail", "verification.resources.provider-case-history.list", "verification.resources.verification-cases.list", "verification.resources.verification-outcomes.list", "verification.resources.verification-outcomes.detail"]) assert.ok(collectionIds("verification").includes(id), id);
  // Source AVAILABLE never becomes executable here without enrollment and enablement.
  assert.ok(map.filter((e) => e.source_state === "AVAILABLE").every((e) => e.exposure_state !== "AVAILABLE"));
  assert.ok(map.filter((e) => e.kind === "SYNC").every((e) => e.karryam_capability_id === null && e.exposure_state === "INTERNAL_SYNC_ONLY"));
});

for (const module of MODULES.filter((m) => m.read)) {
  const collections = collectionsOf(module);
  const list = collections.find((c) => servable(c) && c.path_params.length === 0);
  const detail = collections.find((c) => servable(c) && c.path_params.length === 1);
  const blocked = collections.find((c) => ["BLOCKED_DEPENDENCY", "DISABLED"].includes(c.matrix_state));

  test(`${module.id}: scoped reads, denials, bounds and audit`, { skip }, async (t) => {
    const h = await startBridgeHarness(t);
    const base = `/resources/${module.read}/`;
    if (list) {
      const ok = await protocolGet(h, base + list.id, scopeQuery({ limit: 2 }));
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      const r = ok.json.result;
      assert.equal(r.module, module.id);
      assert.equal(r.collection_id, list.id);
      assert.equal(r.source.bridge_capability_id, list.id);
      assert.deepEqual(r.scope, { market: SCOPE.market, organization: SCOPE.organization, zone: SCOPE.zone, tenant: SCOPE.tenant });
      assert.ok(["LIVE", "PARTIAL_COVERAGE"].includes(r.quality));
      assert.ok(ok.json.as_of && r.observed_at === ok.json.as_of, "source observation time is reported");
      assert.ok(Array.isArray(r.data.items));
      assert.equal("next_cursor" in r.data, false, "the Bridge cursor never leaves Karryam Admin");
      const call = h.fake.state.requests.at(-1);
      assert.equal(call.capability, list.id);
      assert.deepEqual(call.claims.permissions, [list.permission]);
      assert.deepEqual([call.claims.zone_scopes, call.claims.tenant_scopes], [[SCOPE.zone], [SCOPE.tenant]]);
      assert.ok(h.audit.rows.some((a) => a.outcome === "READ_AUTHORIZED" && a.metadata.bridge_capability === list.id));
      if (!["MINIMIZED_METADATA", "SUPPRESSED_COUNT_METADATA"].includes(list.privacy)) assert.ok(h.accessLog.rows.some((a) => a.capabilityId === list.id && a.outcome === "READ_AUTHORIZED"));

      // Pagination: opaque continuation bound to staff, scope and filters.
      if (r.continuation) {
        const next = await protocolGet(h, base + list.id, scopeQuery({ limit: 2, continuation: r.continuation }));
        assert.equal(next.status, 200, JSON.stringify(next.json));
        assert.ok(h.fake.state.requests.at(-1).url.includes("cursor="));
        const otherFilter = await protocolGet(h, base + list.id, scopeQuery({ limit: 3, continuation: r.continuation }));
        assert.equal(otherFilter.json.error.reason, "CONTINUATION_BINDING_MISMATCH");
        const otherStaff = await protocolGet(h, base + list.id, scopeQuery({ limit: 2, continuation: r.continuation }), { sub: "staff-99" });
        assert.equal(otherStaff.json.error.reason, "CONTINUATION_BINDING_MISMATCH");
        const tampered = await protocolGet(h, base + list.id, scopeQuery({ limit: 2, continuation: r.continuation.slice(0, -4) + "AAAA" }));
        assert.equal(tampered.json.error.reason, "CONTINUATION_INVALID");
      }

      let before = h.fake.state.requests.length;
      // Unauthorized staff / wrong action / no HQ section covering the module.
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { noDelegation: true })).json.error.reason, "DELEGATION_REQUIRED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { action: "product.view" })).json.error.reason, "DELEGATION_ACTION_MISMATCH");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { sections: [] })).json.error.reason, "SECTION_NOT_GRANTED");
      // A capability-level refinement (e.g. notification messages for campaigns) also opens that collection.
      const elsewhere = SECTIONS.filter((x) => !MODULE_SECTIONS[module.id].includes(x) && !readSections(list).includes(x)).map((x) => ({ s: x, m: "EDIT" }));
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { sections: elsewhere })).json.error.reason, "SECTION_NOT_GRANTED", "EDIT elsewhere never opens this module");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ limit: 1 }), { role: "SUPER", sections: [{ s: MODULE_SECTIONS[module.id][0], m: "VIEW" }] })).status, 200, "VIEW on a covering section is enough; the product role is irrelevant");
      before = h.fake.state.requests.length;
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { mfa_at: null })).json.error.reason, "RECENT_MFA_REQUIRED");
      // Cross-market, cross-organization, cross-zone and cross-tenant.
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ market: "NG-ABUJA" }))).json.error.reason, "SCOPE_NOT_ENROLLED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ organization: "other-org" }))).json.error.reason, "SCOPE_NOT_ENROLLED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { scope: { market: ["NG-ABUJA"], organization: [SCOPE.organization], zone: [SCOPE.zone], tenant: [SCOPE.tenant] } })).json.error.reason, "SCOPE_NOT_GRANTED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ tenant: "tenant-b" }))).json.error.reason, "TENANT_NOT_GRANTED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ zone: "abuja-central" }))).json.error.reason, "ZONE_NOT_GRANTED");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery(), { scope: { market: [SCOPE.market], organization: [SCOPE.organization] } })).json.error.reason, "ZONE_NOT_GRANTED", "no zone grant never means every zone");
      // Invalid filters and bounds.
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ sort: "created_at" }))).json.error.reason, "UNKNOWN_OR_UNSUPPORTED_PARAMETER");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ limit: 101 }))).json.error.reason, "LIMIT_OUT_OF_BOUNDS");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ limit: 0 }))).json.error.reason, "LIMIT_OUT_OF_BOUNDS");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ start: "2026-01-01T00:00:00Z", end: "2026-03-01T00:00:00Z" }))).json.error.reason, "TIME_WINDOW_INVALID");
      assert.equal((await protocolGet(h, base + list.id, scopeQuery({ purpose: undefined }))).json.error.reason, "PURPOSE_REQUIRED");
      assert.equal(h.fake.state.requests.length, before, "denials never reach the Bridge");

      // Missing / failing source: honest unavailability, never an empty success.
      h.fake.state.handlers[list.id] = () => ({ status: 503, error: "owner_unavailable" });
      const down = await protocolGet(h, base + list.id, scopeQuery());
      assert.equal(down.status, 503);
      assert.equal(down.json.error.reason, "SOURCE_UNAVAILABLE");
      assert.equal(down.json.result, null);
      h.fake.state.handlers[list.id] = () => ({ status: 503, error: "blocked_policy" });
      assert.equal((await protocolGet(h, base + list.id, scopeQuery())).json.error.reason, "SOURCE_POLICY_UNAVAILABLE");
      h.fake.state.handlers[list.id] = () => ({ status: 403, error: "forbidden" });
      assert.equal((await protocolGet(h, base + list.id, scopeQuery())).json.error.reason, "SOURCE_FORBIDDEN");
      // A response outside the pinned schema is a contract mismatch, not data.
      h.fake.state.handlers[list.id] = ({ res }) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ contract_version: "1.0", product: "karryam", correlation_id: "00000000-0000-4000-8000-000000000001", as_of: new Date().toISOString(), freshness: "LIVE", result: { items: [{ phone: "+2340000000" }] } })); return "HANDLED"; };
      const drift = await protocolGet(h, base + list.id, scopeQuery());
      assert.equal(drift.json.error.reason, "BRIDGE_CONTRACT_MISMATCH");
      delete h.fake.state.handlers[list.id];
    }
    if (detail) {
      const id = detail.path_params[0].format === "uuid" ? "6f1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7" : "ref-1";
      const ok = await protocolGet(h, base + detail.id + "/" + id, scopeQuery());
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.result.kind, "DETAIL");
      assert.ok(h.fake.state.requests.at(-1).url.includes("/" + id + "?"));
      assert.equal((await protocolGet(h, base + detail.id, scopeQuery())).json.error.reason, "COLLECTION_REQUIRES_RESOURCE_ID");
      if (detail.path_params[0].format === "uuid") assert.equal((await protocolGet(h, base + detail.id + "/not-a-uuid", scopeQuery())).json.error.reason, "REQUEST_OUTSIDE_PINNED_CONTRACT");
    }
    if (blocked) {
      const res = await protocolGet(h, base + blocked.id + (blocked.path_params.length ? "/ref-1" : ""), scopeQuery());
      assert.ok([403, 503].includes(res.status));
      assert.ok(["SOURCE_CAPABILITY_DISABLED", "SOURCE_BLOCKED_DEPENDENCY", "SOURCE_DISABLED"].includes(res.json.error.reason), res.json.error.reason);
    }
    // Unknown collection and a collection of another module are both refused.
    assert.equal((await protocolGet(h, base + "made.up.collection", scopeQuery())).json.error.reason, "UNKNOWN_COLLECTION");
    const foreign = R.CAPABILITIES.find((c) => c.kind === "READ" && c.module !== module.id && !(module.related || []).includes(c.id));
    assert.equal((await protocolGet(h, base + foreign.id, scopeQuery())).json.error.reason, "UNKNOWN_COLLECTION");
  });
}

test("finance report collection is served only as a report; legacy media mapping is an ID lookup", { skip }, async (t) => {
  const h = await startBridgeHarness(t);
  assert.equal((await protocolGet(h, "/resources/karryam.finance.read/hq.finance.report", scopeQuery())).json.error.reason, "SERVED_BY_REPORT");
  h.fake.state.handlers["hq.media.legacy-mapping"] = ({ body }) => ({ result: { contract_version: "media.legacy-mapping.v1", legacy_asset_id: body.legacy_asset_id, media_object_id: "media-1", attestation_digest: "a".repeat(64) } });
  const id = "6f1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7";
  const ok = await protocolGet(h, "/resources/karryam.governance.read/hq.media.legacy-mapping/" + id, scopeQuery());
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(h.fake.state.requests.at(-1).body, { legacy_asset_id: id });
  assert.equal((await protocolGet(h, "/resources/karryam.governance.read/hq.media.legacy-mapping", scopeQuery())).json.error.reason, "COLLECTION_REQUIRES_RESOURCE_ID");
});

test("without Bridge enrollment every module read is an explicit blocked dependency (and needs an HQ section first)", async (t) => {
  const m = F.material();
  const app = await F.startApp(F.loadConfig(F.enabledEnv(m)));
  t.after(async () => { await app.close(); m.cleanup(); });
  const client = F.hqClient(app.target, m.hqKey);
  const uri = F.contracts.BASE_PATH + "/resources/karryam.taxi.read/taxi.rides.list?market=NG-LAGOS&organization=karryam-ng&zone=z&tenant=t&purpose=p";
  const res = await client.listResources("karryam.taxi.read", "taxi.rides.list", { market: "NG-LAGOS", organization: "karryam-ng", zone: "z", tenant: "t", purpose: "p" }, { delegation: F.delegation(m, { uri, action: "resource.read" }) });
  if (F.HQ_CLAIMS) {
    assert.equal(res.status, 503);
    assert.equal(res.json.error.reason, "BRIDGE_TRUST_NOT_ENROLLED");
  } else {
    // Without the HQ sections claim nobody holds a section.
    assert.equal(res.status, 403);
    assert.equal(res.json.error.reason, "SECTION_NOT_GRANTED");
  }
  assert.equal(res.json.result, null);
});
