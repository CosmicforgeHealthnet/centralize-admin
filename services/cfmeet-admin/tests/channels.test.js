"use strict";

// CF Meet channel verification and moderation (cfmeet ADR 0072, Admin Bridge
// contract 2.1.0) against the REAL pinned contract (no target-contract
// helper): the four reads and five R3 commands are pinned with their exact
// permissions, purposes and approval rule; HQ sends each command with a
// purpose the Bridge accepts, addresses the two-parameter post takedown as
// "<channel_id>:<post_id>", and runs every command only through the
// two-person flow (propose, a different staff member approves, the requester
// runs the same command once).

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const R = require("../src/bridge/contracts/registry");
const SCHEMAS = require("../src/bridge/contracts/cfmeet-bridge-schemas.v1.json").components.schemas;
const { collectionsOf, MODULE_BY_ID, capabilityMap } = require("../src/modules/catalog");
const { commandPurpose, commandPathParams } = require("../src/operations/service");
const { startBridgeHarness, protocolGet, opensslAvailable, SCOPE } = require("./helpers/bridge-harness");
const { memoryApprovals } = require("../src/db/approvals");
const { memoryCertifications } = require("../src/db/certifications");
const { contractRevision } = require("../src/sync/bridge-consumer");
const F = require("./helpers/fixtures");

const skip = !opensslAvailable() && "openssl unavailable";

const READS = {
  "messaging.channel-verifications.list": { permission: "messaging.channel-verifications.read", shape: "SCOPED_PAGE", purposes: ["verification-review", "abuse-review"] },
  "messaging.channel-reports.list": { permission: "messaging.channel-reports.read", shape: "SCOPED_PAGE", purposes: ["abuse-review", "ops-incident", "privacy-request"] },
  "messaging.channels.read": { permission: "messaging.channels.read", shape: "SCOPED", purposes: ["verification-review", "abuse-review"] },
  "messaging.channel-actions.list": { permission: "messaging.channel-actions.read", shape: "SCOPED_WINDOW", purposes: ["verification-review", "abuse-review"] },
};
const COMMANDS = {
  "messaging.channel-verification.decide": { path: "/messaging/channel-verifications/{application_id}/decide", params: ["application_id"], purpose: "verification-review" },
  "messaging.channel-verification.revoke": { path: "/messaging/channels/{channel_id}/verification/revoke", params: ["channel_id"], purpose: "abuse-review" },
  "messaging.channel.moderate": { path: "/messaging/channels/{channel_id}/moderate", params: ["channel_id"], purpose: "abuse-review" },
  "messaging.channel-post.takedown": { path: "/messaging/channels/{channel_id}/posts/{post_id}/takedown", params: ["channel_id", "post_id"], purpose: "abuse-review" },
  "messaging.channel-report.resolve": { path: "/messaging/channel-reports/{report_id}/resolve", params: ["report_id"], purpose: "abuse-review" },
};

test("pinned contract: the channel reads and R3 commands carry their exact permissions, purposes and approval rule", () => {
  // Introduced in 2.1.0; later minor pins are additive (2.2.0: partner portal).
  assert.match(R.summary().contract_version, /^2\.(?:[1-9]|\d{2,})\.\d+$/);
  for (const [id, want] of Object.entries(READS)) {
    const cap = R.capability(id);
    assert.ok(cap, id);
    assert.equal(cap.kind, "READ", id);
    assert.equal(cap.module, "messaging", id);
    assert.equal(cap.matrix_state, "READ_ONLY", id);
    assert.equal(cap.permission, want.permission, id);
    assert.equal(cap.query_shape, want.shape, id);
    assert.deepEqual([...cap.purposes].sort(), [...want.purposes].sort(), id);
    assert.equal(cap.risk, "R1", id);
  }
  for (const [id, want] of Object.entries(COMMANDS)) {
    const cap = R.capability(id);
    assert.ok(cap, id);
    assert.equal(cap.kind, "COMMAND", id);
    assert.equal(cap.method, "POST", id);
    assert.equal(cap.path, want.path, id);
    assert.deepEqual(cap.path_params.map((p) => p.name), want.params, id);
    assert.ok(cap.path_params.every((p) => p.format === "uuid"), id);
    assert.equal(cap.permission, id, "command permission is the capability id");
    assert.equal(cap.risk, "R3", id);
    assert.equal(cap.approval, "TWO_PERSON", id);
    assert.equal(cap.idempotency_required, true, id);
    assert.equal(cap.source_version_required, true, id);
    assert.equal(cap.matrix_state, "AVAILABLE", id);
    assert.ok(cap.feature_flag.includes("ADMIN_BRIDGE_WRITES_ENABLED"), id);
    // The body names no tenant: the owner takes it from the request scope.
    const body = SCHEMAS[cap.request_body.$ref.split("/").pop()];
    assert.ok(!Object.keys(body.properties).includes("tenant_id"), id);
    assert.deepEqual(body.required.slice(0, 3), ["operation_id", "reason_code", "expected_version"], id);
  }
});

test("HQ catalog: channel reads are collections of cfmeet.messaging.read; commands are cfmeet.* R3 with an independent approver, disabled until enabled and certified", () => {
  const messaging = MODULE_BY_ID.get("messaging");
  const collections = collectionsOf(messaging).map((c) => c.id);
  for (const id of Object.keys(READS)) assert.ok(collections.includes(id), id);
  const off = capabilityMap({ bridge: { enabled: false }, enabledCommands: [] });
  for (const id of Object.keys(COMMANDS)) {
    const e = off.find((x) => x.bridge_capability_id === id);
    assert.equal(e.cfmeet_capability_id, "cfmeet." + id);
    assert.equal(e.exposure_state, "DISABLED");
    assert.ok(e.blocker_codes.includes("HIGH_RISK_CERTIFICATION_REQUIRED"));
  }
  const listedOnly = capabilityMap({ bridge: { enabled: true, zones: ["z"], tenants: ["t"] }, enabledCommands: Object.keys(COMMANDS).map((id) => "cfmeet." + id), highRiskCertified: [] });
  for (const id of Object.keys(COMMANDS)) assert.deepEqual(listedOnly.find((x) => x.bridge_capability_id === id).blocker_codes, ["HIGH_RISK_CERTIFICATION_REQUIRED"], "an operator listing alone never enables an R3 command");
});

test("command purpose: the module's purpose unless the capability accepts only others", () => {
  for (const [id, want] of Object.entries(COMMANDS)) assert.equal(commandPurpose(R.capability(id)), want.purpose, id);
  // Without a published purpose list the module purpose stands.
  assert.equal(commandPurpose({ id: "messaging.x.y", module: "messaging", purposes: [] }), "abuse-review");
  assert.equal(commandPurpose({ id: "messaging.x.y", module: "messaging" }), "abuse-review");
  assert.equal(commandPurpose({ id: "operations.switch-on-requests.create", module: "operations", purposes: ["release-request"] }), "release-request");
});

test("command path parameters: one id, or '<uuid>:<uuid>' for an all-UUID pair; anything else is refused", () => {
  const takedown = R.capability("messaging.channel-post.takedown");
  const c = randomUUID();
  const p = randomUUID();
  assert.deepEqual(commandPathParams(takedown, `${c}:${p}`), { channel_id: c, post_id: p });
  for (const bad of [c, `${c}:`, `:${p}`, `${c}:${p}:${p}`, `${c}:post-1`, `${c}/${p}`]) assert.equal(commandPathParams(takedown, bad), null, bad);
  assert.deepEqual(commandPathParams(R.capability("messaging.channel.moderate"), c), { channel_id: c });
  // A pair with a non-UUID parameter stays unsupported (ambiguous split).
  assert.equal(commandPathParams({ path_params: [{ name: "resource_type" }, { name: "resource_id", format: "uuid" }] }, `users:${c}`), null);
});

// ── End to end through the disposable secure Bridge ───────────────

const scopeArrays = { market: [SCOPE.market], organization: [SCOPE.organization], zone: [SCOPE.zone], tenant: [SCOPE.tenant] };
const single = { market: SCOPE.market, organization: SCOPE.organization, zone: SCOPE.zone, tenant: SCOPE.tenant };
const iso = (ms = Date.now()) => new Date(ms).toISOString();

function wrapped(cmdId, sourceId, status, resource) {
  return { operation: { idempotency_key: cmdId, capability_id: sourceId, status: "SUCCEEDED", source_status: status, source_version: "2", settled_at: iso() }, resource };
}

async function harness(t) {
  const ids = Object.keys(COMMANDS).map((id) => "cfmeet." + id);
  const certifications = memoryCertifications(ids.map((capability_id) => ({
    id: randomUUID(), capability_id, risk: "R3", contract_revision: contractRevision(), source_policy_revision: "owner-policy-channels",
    evidence_ref: "cab/2026-11/channels", valid_from: iso(Date.now() - 3600000), expires_at: iso(Date.now() + 30 * 86400000),
  })));
  const governance = { runtimeAvailability: async () => ({ state: "AVAILABLE" }) };
  const h = await startBridgeHarness(t, {
    configOverrides: { enabledCommands: Object.freeze(ids), highRiskCertified: Object.freeze(ids) },
    deps: { certifications, governance, approvals: memoryApprovals() },
  });
  const submit = (cmd, claims = {}) => h.client.submitOperation(cmd, { delegation: h.delegate(F.contracts.BASE_PATH + "/operations", { method: "POST", body: cmd, action: "operation.submit", scope: scopeArrays, ...claims }) });
  const local = (capability_id, params, claims = {}) => {
    const cmd = { command_id: randomUUID(), idempotency_key: "idem-" + randomUUID(), capability_id, target: { type: "approval", id: "approval", expected_version: null }, params, reason_code: "HIGH_RISK_CHANGE", case_reference: null, scope: scopeArrays };
    return submit(cmd, claims).then((res) => ({ res, cmd }));
  };
  const intentOf = (cmd, staff = "staff-17") => F.contracts.digestOf({ capability: cmd.capability_id, target: cmd.target, body: cmd.params.body, scope: single, staff });
  const approve = async (cmd, { approver = "staff-99" } = {}) => {
    const { res, cmd: p } = await local("cfmeet.governance.approval.propose", { capability_id: cmd.capability_id, intent_digest: intentOf(cmd), ttl_seconds: 600, expected_version: cmd.target.expected_version });
    assert.equal(res.json.result && res.json.result.approval.status, "PROPOSED", JSON.stringify(res.json));
    const d = await local("cfmeet.governance.approval.decide", { approval_id: p.command_id, decision: "APPROVE" }, { sub: approver });
    assert.equal(d.res.json.result && d.res.json.result.approval.status, "APPROVED", JSON.stringify(d.res.json));
    return p.command_id;
  };
  const sent = (source) => h.fake.state.requests.filter((r) => r.capability === source);
  return { ...h, submit, approve, sent };
}

function command(sourceId, { targetType, targetId, version, reason, extra = {} }) {
  const id = randomUUID();
  return {
    command_id: id, idempotency_key: "idem-" + randomUUID(), capability_id: "cfmeet." + sourceId,
    target: { type: targetType, id: targetId, expected_version: version },
    params: { body: { operation_id: id, reason_code: reason, expected_version: version, ...extra } },
    reason_code: reason, case_reference: null, scope: scopeArrays,
  };
}

test("verification decide runs only after an independent approval, once, with the verification-review purpose", { skip }, async (t) => {
  const h = await harness(t);
  const caps = (await h.client.getCapabilities()).json.result.capabilities;
  for (const id of Object.keys(COMMANDS)) {
    const cap = caps.find((c) => c.id === "cfmeet." + id);
    assert.equal(cap.state, "AVAILABLE", id);
    assert.equal(cap.risk, "R3", id);
    assert.equal(cap.requires_independent_approval, true, id);
  }
  const app = randomUUID();
  const source = "messaging.channel-verification.decide";
  h.fake.state.handlers[source] = ({ body, params }) => ({ result: wrapped(body.operation_id, source, body.decision === "APPROVE" ? "APPROVED" : "REJECTED", { application_id: params.application_id, channel_id: randomUUID(), verification_state: "APPROVED", verified: true, decided_at: iso() }) });

  const cmd = command(source, { targetType: "cfmeet.channel_verification", targetId: app, version: 1, reason: "NOTABLE_PUBLIC_FIGURE", extra: { decision: "APPROVE" } });
  const bare = await h.submit(cmd);
  assert.equal(bare.json.error.reason, "INDEPENDENT_APPROVAL_REQUIRED");
  assert.equal(h.sent(source).length, 0);

  cmd.params.approval_ref = await h.approve(cmd);
  const ok = await h.submit(cmd);
  assert.equal(ok.json.result.status, "SUCCEEDED", JSON.stringify(ok.json));
  const [req] = h.sent(source);
  const url = new URL(req.url, "https://x");
  assert.equal(url.pathname, R.BRIDGE_BASE + `/messaging/channel-verifications/${app}/decide`);
  assert.equal(url.searchParams.get("purpose"), "verification-review", "the only purpose decide accepts");
  assert.equal(req.idempotencyKey, cmd.command_id);
  assert.deepEqual(req.body, cmd.params.body);
  assert.equal(req.claims.approval.capability, source);
  assert.equal(req.claims.approval.approver_ref, "staff-99");
  assert.deepEqual(req.claims.permissions, [source]);
  // Replayed, never resent.
  assert.equal((await h.submit(cmd)).json.result.replay, true);
  assert.equal(h.sent(source).length, 1);
});

test("post takedown addresses '<channel_id>:<post_id>'; moderate, revoke and resolve run through the same two-person flow", { skip }, async (t) => {
  const h = await harness(t);
  const channel = randomUUID();
  const post = randomUUID();
  const report = randomUUID();
  h.fake.state.handlers["messaging.channel-post.takedown"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "messaging.channel-post.takedown", "TAKEN_DOWN", { channel_id: params.channel_id, post_id: params.post_id, taken_down_at: iso() }) });
  h.fake.state.handlers["messaging.channel.moderate"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "messaging.channel.moderate", body.state, { channel_id: params.channel_id, moderation_state: body.state, moderation_reason: body.reason_code, changed_at: iso() }) });
  h.fake.state.handlers["messaging.channel-verification.revoke"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "messaging.channel-verification.revoke", "REVOKED", { channel_id: params.channel_id, verification_state: "REVOKED", verified: false, changed_at: iso() }) });
  h.fake.state.handlers["messaging.channel-report.resolve"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "messaging.channel-report.resolve", body.resolution, { report_id: params.report_id, channel_id: channel, post_id: null, report_status: body.resolution, resolved_at: iso() }) });

  const cases = [
    { source: "messaging.channel-post.takedown", targetType: "cfmeet.channel_post", targetId: `${channel}:${post}`, path: `/messaging/channels/${channel}/posts/${post}/takedown`, extra: {} },
    { source: "messaging.channel.moderate", targetType: "cfmeet.channel", targetId: channel, path: `/messaging/channels/${channel}/moderate`, extra: { state: "SUSPENDED" } },
    { source: "messaging.channel-verification.revoke", targetType: "cfmeet.channel", targetId: channel, path: `/messaging/channels/${channel}/verification/revoke`, extra: {} },
    { source: "messaging.channel-report.resolve", targetType: "cfmeet.channel_report", targetId: report, path: `/messaging/channel-reports/${report}/resolve`, extra: { resolution: "DISMISSED" } },
  ];
  for (const c of cases) {
    const cmd = command(c.source, { targetType: c.targetType, targetId: c.targetId, version: 3, reason: "POLICY_VIOLATION", extra: c.extra });
    cmd.params.approval_ref = await h.approve(cmd);
    const ok = await h.submit(cmd);
    assert.equal(ok.json.result.status, "SUCCEEDED", c.source + " " + JSON.stringify(ok.json));
    const reqs = h.sent(c.source);
    assert.equal(reqs.length, 1, c.source);
    const url = new URL(reqs[0].url, "https://x");
    assert.equal(url.pathname, R.BRIDGE_BASE + c.path, c.source);
    assert.equal(url.searchParams.get("purpose"), "abuse-review", c.source);
  }

  // A takedown target that is not two UUIDs is refused before anything is recorded or sent.
  const bad = command("messaging.channel-post.takedown", { targetType: "cfmeet.channel_post", targetId: channel, version: 3, reason: "POLICY_VIOLATION" });
  bad.params.approval_ref = randomUUID();
  const refused = await h.submit(bad);
  assert.equal(refused.json.error.reason, "UNSUPPORTED_COMMAND_SHAPE");
  assert.equal(h.sent("messaging.channel-post.takedown").length, 1);
});

test("channel reads: the verification queue, one channel, reports and the action window, each with an accepted purpose", { skip }, async (t) => {
  const h = await harness(t);
  const base = "/resources/cfmeet.messaging.read/";
  const q = (purpose, extra = {}) => ({ ...single, purpose, ...extra });
  const channel = randomUUID();
  h.fake.state.handlers["messaging.channel-verifications.list"] = () => ({ result: { items: [{
    application_id: randomUUID(), tenant_id: randomUUID(), application_scope_id: randomUUID(), environment_id: randomUUID(), channel_id: channel,
    basis: "NOTABLE_PUBLIC_FIGURE", state: "PENDING", decision_reason: null, decided_at: null, created_at: iso(), version: 1, channel_exists: true,
    handle: "acme.news", category: "NEWS", country: "NG", language: "en", follower_count: 1200, post_count: 31, channel_created_at: iso(),
  }], next_cursor: null } });
  h.fake.state.handlers["messaging.channels.read"] = ({ params }) => ({ result: {
    channel_id: params.channel_id, tenant_id: randomUUID(), application_id: randomUUID(), environment_id: randomUUID(), handle: "acme.news", category: "NEWS", country: "NG", language: "en",
    visibility: "PUBLIC", moderation_state: "ACTIVE", moderation_reason: null, moderation_changed_at: null, verified: false, verified_at: null, follower_count: 1200, post_count: 31, open_reports: 2, created_at: iso(), version: 4,
  } });

  h.fake.state.handlers["messaging.channel-reports.list"] = () => ({ result: { items: [{
    report_id: randomUUID(), tenant_id: randomUUID(), application_id: randomUUID(), environment_id: randomUUID(), channel_id: channel, post_id: randomUUID(),
    category: "SPAM", status: "OPEN", resolution: null, resolved_at: null, created_at: iso(), version: 1,
  }], next_cursor: null } });
  h.fake.state.handlers["messaging.channel-actions.list"] = () => ({ result: { items: [], next_cursor: null } });

  const list = await protocolGet(h, base + "messaging.channel-verifications.list", q("verification-review", { limit: 20 }));
  assert.equal(list.status, 200, JSON.stringify(list.json));
  assert.equal(list.json.result.data.items[0].state, "PENDING");
  assert.equal(list.json.result.source.permission, "messaging.channel-verifications.read");

  const one = await protocolGet(h, base + "messaging.channels.read/" + channel, q("abuse-review"));
  assert.equal(one.status, 200, JSON.stringify(one.json));
  assert.equal(one.json.result.data.version, 4);
  assert.equal(new URL(h.fake.state.requests.at(-1).url, "https://x").pathname, R.BRIDGE_BASE + "/messaging/channels/" + channel);

  const reports = await protocolGet(h, base + "messaging.channel-reports.list", q("abuse-review", { limit: 20 }));
  assert.equal(reports.status, 200, JSON.stringify(reports.json));

  const actions = await protocolGet(h, base + "messaging.channel-actions.list", q("abuse-review", { limit: 20 }));
  assert.equal(actions.status, 200, JSON.stringify(actions.json));
  const sentActions = new URL(h.fake.state.requests.at(-1).url, "https://x").searchParams;
  assert.ok(sentActions.get("start") && sentActions.get("end"), "the action history always reads a bounded window");

  // A purpose the capability does not accept is refused by the Bridge, never widened by HQ.
  const wrong = await protocolGet(h, base + "messaging.channel-reports.list", q("verification-review", { limit: 20 }));
  assert.notEqual(wrong.status, 200);
  assert.ok(h.fake.state.denials.includes("PURPOSE_NOT_ALLOWED"));
});
