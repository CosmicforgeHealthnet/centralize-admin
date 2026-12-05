"use strict";

// CF Meet Partner Portal controls (cfmeet ADR 0075, Admin Bridge contract
// 2.2.0) against the REAL pinned contract (no target-contract helper):
//  - the partner account, sign-up, support desk, status page and changelog
//    capabilities and verification.case.request-info are pinned with their
//    exact permissions, purposes, risk and approval rule;
//  - HQ sends each command with a purpose the Bridge accepts;
//  - suspend / restore / close (R3, TWO_PERSON) run only through propose, a
//    different staff member approves, the requester runs the same command
//    once; sign-out, ticket replies, state changes, status incidents, the
//    changelog and request-info (R2) are sent directly;
//  - every command stays disabled until an operator enables it (and, for
//    R3, until a high-risk certification is in force);
//  - the two new event adapters and the declared-field form are accepted by
//    the projections, and partner accounts have a local report.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const R = require("../src/bridge/contracts/registry");
const SCHEMAS = require("../src/bridge/contracts/cfmeet-bridge-schemas.v1.json").components.schemas;
const { collectionsOf, MODULE_BY_ID, capabilityMap, manifestCapabilities } = require("../src/modules/catalog");
const { REPORTS, reportCapabilities } = require("../src/modules/reports");
const { commandPurpose, commandPathParams } = require("../src/operations/service");
const { verifyEvent, declaredPayload, checkField, ADAPTERS, adapterKey } = require("../src/sync/bridge-events");
const { startBridgeHarness, protocolGet, opensslAvailable, SCOPE } = require("./helpers/bridge-harness");
const { memoryApprovals } = require("../src/db/approvals");
const { memoryCertifications } = require("../src/db/certifications");
const { contractRevision } = require("../src/sync/bridge-consumer");
const F = require("./helpers/fixtures");

const skip = !opensslAvailable() && "openssl unavailable";

const PARTNER_PURPOSES = ["support-review", "abuse-review", "ops-incident"];
const READS = {
  "partners.accounts.search": { permission: "partners.accounts.read", shape: "SCOPED_SEARCH", purposes: PARTNER_PURPOSES, params: [], contact: true },
  "partners.accounts.read": { permission: "partners.accounts.read", shape: "SCOPED", purposes: PARTNER_PURPOSES, params: ["account_id"] },
  "partners.account-security-events.list": { permission: "partners.account-security-events.read", shape: "SCOPED_PAGE", purposes: PARTNER_PURPOSES, params: ["account_id"] },
  "partners.sign-ups.list": { permission: "partners.sign-ups.read", shape: "SCOPED_WINDOW", purposes: PARTNER_PURPOSES, params: [] },
  "partners.tickets.list": { permission: "partners.tickets.read", shape: "SCOPED_PAGE", purposes: ["support-review"], params: [] },
  "partners.tickets.read": { permission: "partners.tickets.read", shape: "SCOPED", purposes: ["support-review"], params: ["ticket_id"] },
};
const COMMANDS = {
  "partners.account.state.change": { path: "/partners/accounts/{account_id}/state", params: ["account_id"], risk: "R3", approval: "TWO_PERSON", purpose: "support-review", required: ["operation_id", "reason_code", "expected_version", "state"] },
  "partners.account.sign-out": { path: "/partners/accounts/{account_id}/sign-out", params: ["account_id"], risk: "R2", approval: "NONE", purpose: "support-review", required: ["operation_id"] },
  "partners.ticket.reply": { path: "/partners/tickets/{ticket_id}/reply", params: ["ticket_id"], risk: "R2", approval: "NONE", purpose: "support-review", required: ["operation_id", "expected_version", "text"] },
  "partners.ticket.state.change": { path: "/partners/tickets/{ticket_id}/state", params: ["ticket_id"], risk: "R2", approval: "NONE", purpose: "support-review", required: ["operation_id", "reason_code", "expected_version", "state"] },
  "partners.status-incident.record": { path: "/partners/status-incidents", params: [], risk: "R2", approval: "NONE", purpose: "ops-incident", required: ["operation_id", "title", "impact"] },
  "partners.status-incident.update": { path: "/partners/status-incidents/{incident_id}", params: ["incident_id"], risk: "R2", approval: "NONE", purpose: "ops-incident", required: ["operation_id", "expected_version"] },
  "partners.changelog.publish": { path: "/partners/changelog", params: [], risk: "R2", approval: "NONE", purpose: "support-review", required: ["operation_id", "kind", "title", "text"] },
  "verification.case.request-info": { path: "/verification/cases/{case_id}/request-info", params: ["case_id"], risk: "R2", approval: "NONE", purpose: "verification-review", required: ["operation_id", "expected_version", "note"] },
};

const versionAtLeast = (v, min) => {
  const a = v.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

test("pinned contract: partner portal reads and commands carry their exact permissions, shapes, purposes, risk and approval rule", () => {
  assert.ok(versionAtLeast(R.summary().contract_version, "2.2.0"), R.summary().contract_version);
  for (const [id, want] of Object.entries(READS)) {
    const cap = R.capability(id);
    assert.ok(cap, id);
    assert.equal(cap.kind, "READ", id);
    assert.equal(cap.module, "partners", id);
    assert.equal(cap.owner, "developer-platform", id);
    assert.equal(cap.matrix_state, "READ_ONLY", id);
    assert.equal(cap.permission, want.permission, id);
    assert.equal(cap.query_shape, want.shape, id);
    assert.deepEqual(cap.path_params.map((p) => p.name), want.params, id);
    assert.deepEqual([...cap.purposes].sort(), [...want.purposes].sort(), id);
    assert.equal(cap.risk, "R1", id);
    assert.equal(cap.contact_search, !!want.contact, id);
  }
  for (const [id, want] of Object.entries(COMMANDS)) {
    const cap = R.capability(id);
    assert.ok(cap, id);
    assert.equal(cap.kind, "COMMAND", id);
    assert.equal(cap.method, "POST", id);
    assert.equal(cap.path, want.path, id);
    assert.deepEqual(cap.path_params.map((p) => p.name), want.params, id);
    assert.equal(cap.permission, id, "command permission is the capability id");
    assert.equal(cap.risk, want.risk, id);
    assert.equal(cap.approval, want.approval, id);
    assert.equal(cap.idempotency_required, true, id);
    assert.equal(cap.matrix_state, "AVAILABLE", id);
    assert.ok(cap.feature_flag.includes("ADMIN_BRIDGE_WRITES_ENABLED"), id);
    const body = SCHEMAS[cap.request_body.$ref.split("/").pop()];
    assert.deepEqual([...body.required].sort(), [...want.required].sort(), id);
    assert.equal(body.additionalProperties, false, id);
  }
  // No partner account schema carries an address: only the masked one.
  const account = SCHEMAS.PartnerAccount;
  assert.ok(account.properties.email_masked);
  assert.ok(!Object.keys(account.properties).some((k) => /^email$|address/.test(k)));
  // request-info: note is what the partner is asked; at most 500 characters at the source.
  assert.equal(SCHEMAS.VerificationRequestInfoRequest.properties.note.maxLength, 500);
});

test("command purpose: partner commands use support-review, status incidents ops-incident (the only one accepted), request-info verification-review", () => {
  for (const [id, want] of Object.entries(COMMANDS)) {
    const cap = R.capability(id);
    assert.equal(commandPurpose(cap), want.purpose, id);
    assert.ok(cap.purposes.includes(want.purpose), id + " purpose accepted by the Bridge");
  }
  // Commands without a path parameter address nothing; single-parameter ones the target id.
  assert.deepEqual(commandPathParams(R.capability("partners.status-incident.record"), "new"), {});
  const account = randomUUID();
  assert.deepEqual(commandPathParams(R.capability("partners.account.state.change"), account), { account_id: account });
});

test("HQ catalog: partner reads are collections of cfmeet.partners.read; every command is disabled by default and R3 needs certification", () => {
  const partners = MODULE_BY_ID.get("partners");
  const collections = collectionsOf(partners).map((c) => c.id);
  for (const id of Object.keys(READS)) assert.ok(collections.includes(id), id);
  assert.ok(collectionsOf(MODULE_BY_ID.get("verification")).every((c) => c.id !== "verification.case.request-info"));

  const off = { bridge: { enabled: false }, enabledCommands: [] };
  const map = capabilityMap(off);
  for (const id of Object.keys(COMMANDS)) {
    const e = map.find((x) => x.bridge_capability_id === id);
    assert.equal(e.cfmeet_capability_id, "cfmeet." + id, id);
    assert.equal(e.exposure_state, "DISABLED", id);
    assert.ok(e.blocker_codes.includes("BRIDGE_TRUST_NOT_ENROLLED"), id);
  }
  const { commands } = manifestCapabilities(off);
  const stateChange = commands.find((c) => c.id === "cfmeet.partners.account.state.change");
  assert.equal(stateChange.requires_independent_approval, true);
  assert.ok(stateChange.blockers.some((b) => b.code === "HIGH_RISK_CERTIFICATION_REQUIRED"));
  for (const id of Object.keys(COMMANDS).filter((x) => x !== "partners.account.state.change")) {
    assert.equal(commands.find((c) => c.id === "cfmeet." + id).requires_independent_approval, false, id);
  }

  // Enrolled but not listed: disabled. Listed: R2 available, R3 still needs its certification.
  const enrolled = { bridge: { enabled: true, zones: ["z"], tenants: ["t"] }, enabledCommands: [], highRiskCertified: [] };
  for (const id of Object.keys(COMMANDS)) assert.deepEqual(capabilityMap(enrolled).find((x) => x.bridge_capability_id === id).blocker_codes.slice(0, 1), ["COMMAND_NOT_ENABLED"], id);
  const listed = { ...enrolled, enabledCommands: Object.keys(COMMANDS).map((id) => "cfmeet." + id) };
  const listedMap = capabilityMap(listed);
  assert.deepEqual(listedMap.find((x) => x.bridge_capability_id === "partners.account.state.change").blocker_codes, ["HIGH_RISK_CERTIFICATION_REQUIRED"]);
  assert.equal(listedMap.find((x) => x.bridge_capability_id === "partners.account.sign-out").exposure_state, "AVAILABLE");
  assert.equal(listedMap.find((x) => x.bridge_capability_id === "verification.case.request-info").exposure_state, "AVAILABLE");
});

// ── Events and reports ────────────────────────────────────────────

const ACCOUNT_ADAPTER = ADAPTERS.get(adapterKey("developer-platform", "partner.account.changed.v1"));
const TICKET_ADAPTER = ADAPTERS.get(adapterKey("developer-platform", "partner.ticket.changed.v1"));

test("event adapters: partner.account.changed.v1 and partner.ticket.changed.v1 are pinned from the Developer Platform with declared fields", () => {
  assert.ok(ACCOUNT_ADAPTER && TICKET_ADAPTER);
  assert.equal(ACCOUNT_ADAPTER.entity_type, "partner_account");
  assert.equal(TICKET_ADAPTER.entity_type, "support_ticket");
  assert.deepEqual(Object.keys(ACCOUNT_ADAPTER.fields).sort(), ["account_id", "occurred_at", "state", "version"]);
  assert.deepEqual(Object.keys(TICKET_ADAPTER.fields).sort(), ["occurred_at", "state", "ticket_id", "version"]);
  // Every pinned adapter declares its fields from 2.2.0 (none is empty any more).
  for (const a of ADAPTERS.values()) assert.ok(Object.keys(a.fields).length > 0, a.source_service + " " + a.export_type);
});

test("declared fields: values are checked by type, pattern, format and minimum; a declared field is required unless nullable", () => {
  const f = ACCOUNT_ADAPTER.fields;
  assert.equal(checkField(f.account_id, randomUUID()), true);
  assert.equal(checkField(f.account_id, "not-a-uuid"), false);
  assert.equal(checkField(f.account_id, null), false, "required");
  assert.equal(checkField(f.state, "SUSPENDED"), true);
  assert.equal(checkField(f.state, "suspended"), false);
  assert.equal(checkField(f.version, 3), true);
  assert.equal(checkField(f.version, 0), false);
  assert.equal(checkField(f.version, 1.5), false);
  assert.equal(checkField(f.version, "3"), false);
  assert.equal(checkField(f.occurred_at, "2026-12-04T10:00:00Z"), true);
  assert.equal(checkField(f.occurred_at, "yesterday"), false);
  assert.equal(checkField({ type: ["string", "null"], pattern: "^[A-Z]{2}$", source: "state" }, null), true, "nullable");
  // HQ's former draft form ({kind, required}) is no longer a field: refused.
  assert.equal(checkField({ kind: "OPAQUE_NULLABLE" }, null), false);
  assert.equal(checkField({ kind: "ENUM", required: true, enum: ["A"] }, "A"), false);
});

// A real hq.events.feed item (HqEvent).
function feedItem(over = {}) {
  const now = new Date(Math.floor(Date.now() / 1000) * 1000 - 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { sequence: 1, event_id: randomUUID(), type: "partner.account.changed.v1", producer: "developer-platform", subject: { kind: "partner_account", id: randomUUID() }, state: "SUSPENDED", version: 2, occurred_at: now, appended_at: now, ...over };
}

test("projections accept partner account and ticket items with their declared payload; anything else is quarantined", () => {
  const partition = { ...SCOPE };
  const item = feedItem();
  const ok = verifyEvent(item, partition);
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(ok.payload, { account_id: item.subject.id, state: "SUSPENDED", version: 2, occurred_at: item.occurred_at });
  assert.equal(ok.event.entity_type, "partner_account");
  assert.equal(ok.event.entity_ref, item.subject.id);

  const ticket = feedItem({ type: "partner.ticket.changed.v1", subject: { kind: "support_ticket", id: randomUUID() }, state: "WAITING_ON_CF_MEET", version: 4 });
  const t = verifyEvent(ticket, partition);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual(t.payload, { ticket_id: ticket.subject.id, state: "WAITING_ON_CF_MEET", version: 4, occurred_at: ticket.occurred_at });

  const e = feedItem();
  assert.equal(verifyEvent({ ...e, state: "gone" }, partition).reason, "PAYLOAD_FIELD_INVALID");
  assert.equal(verifyEvent({ ...e, subject: { kind: "partner_account", id: "acct-1" } }, partition).reason, "PAYLOAD_FIELD_INVALID", "account ids are UUIDs");
  assert.equal(verifyEvent({ ...e, email: "a@b.c" }, partition).reason, "EVENT_SHAPE_INVALID", "the item is closed");
  assert.equal(verifyEvent({ ...e, producer: "messaging" }, partition).reason, "SOURCE_MISMATCH");
  assert.equal(verifyEvent({ ...e, subject: { kind: "partner_workspace", id: e.subject.id } }, partition).reason, "ENTITY_TYPE_MISMATCH");
});

test("declaredPayload maps an hq.events.feed item through each field's source member", () => {
  const account = randomUUID();
  const item = { sequence: 9, event_id: randomUUID(), type: "partner.account.changed.v1", producer: "developer-platform", subject: { kind: "partner_account", id: account }, state: "CLOSED", version: 5, occurred_at: "2026-12-04T10:00:00Z", appended_at: "2026-12-04T10:00:01Z" };
  assert.deepEqual(declaredPayload(ACCOUNT_ADAPTER, item), { account_id: account, state: "CLOSED", version: 5, occurred_at: "2026-12-04T10:00:00Z" });
  // A missing member maps to null (then refused as missing by verifyEvent), never invented.
  assert.equal(declaredPayload(ACCOUNT_ADAPTER, { ...item, subject: {} }).account_id, null);
  // An adapter field without a declared source maps nothing (never guessed).
  assert.equal(declaredPayload({ fields: { state: { kind: "ENUM", required: true, enum: ["A"] } } }, item), null);
  assert.equal(declaredPayload({ fields: {} }, item), null);
});

test("partner_accounts is a LOCAL report over partner.account.changed.v1 projections, blocked until the feed is enabled", () => {
  const r = REPORTS.find((x) => x.id === "partner_accounts");
  assert.ok(r);
  assert.equal(r.kind, "LOCAL");
  assert.deepEqual(r.sources, [{ source_service: "developer-platform", entity_type: "partner_account" }]);
  assert.deepEqual(r.fields, ["state"]);
  // Every field the report groups by is declared by the pinned adapter.
  for (const field of r.fields) assert.ok(ACCOUNT_ADAPTER.fields[field], field);
  const off = reportCapabilities({ bridge: { enabled: false }, feed: { enabled: false } }).find((c) => c.id === "cfmeet.report.partner_accounts");
  assert.equal(off.state, "BLOCKED_DEPENDENCY");
  assert.equal(off.blockers[0].code, "BRIDGE_FEED_NOT_ENABLED");
  assert.equal(reportCapabilities({ bridge: { enabled: false }, feed: { enabled: true } }).find((c) => c.id === "cfmeet.report.partner_accounts").state, "READ_ONLY");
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
  const certifications = memoryCertifications([{
    id: randomUUID(), capability_id: "cfmeet.partners.account.state.change", risk: "R3", contract_revision: contractRevision(), source_policy_revision: "owner-policy-partners",
    evidence_ref: "cab/2026-12/partner-portal", valid_from: iso(Date.now() - 3600000), expires_at: iso(Date.now() + 30 * 86400000),
  }]);
  const governance = { runtimeAvailability: async () => ({ state: "AVAILABLE" }) };
  const h = await startBridgeHarness(t, {
    configOverrides: { enabledCommands: Object.freeze(ids), highRiskCertified: Object.freeze(["cfmeet.partners.account.state.change"]) },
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

function command(sourceId, { targetType, targetId, version = null, reason, body = {} }) {
  const id = randomUUID();
  const b = { operation_id: id, ...body };
  if (version !== null) b.expected_version = version;
  if (reason) b.reason_code = reason;
  return {
    command_id: id, idempotency_key: "hq." + id, capability_id: "cfmeet." + sourceId,
    target: { type: targetType, id: targetId, expected_version: version },
    params: { body: b },
    reason_code: reason || "PARTNER_SUPPORT", case_reference: null, scope: scopeArrays,
  };
}

test("suspend a partner account runs only after an independent approval, once, with the support-review purpose", { skip }, async (t) => {
  const h = await harness(t);
  const caps = (await h.client.getCapabilities()).json.result.capabilities;
  const state = caps.find((c) => c.id === "cfmeet.partners.account.state.change");
  assert.equal(state.state, "AVAILABLE");
  assert.equal(state.requires_independent_approval, true);
  assert.equal(caps.find((c) => c.id === "cfmeet.partners.account.sign-out").requires_independent_approval, false);

  const account = randomUUID();
  const source = "partners.account.state.change";
  h.fake.state.handlers[source] = ({ body, params }) => ({ result: wrapped(body.operation_id, source, body.state, { account_id: params.account_id, state: body.state }) });
  const cmd = command(source, { targetType: "cfmeet.partner_account", targetId: account, version: 4, reason: "ABUSE_CONFIRMED", body: { state: "SUSPENDED" } });
  const bare = await h.submit(cmd);
  assert.equal(bare.json.error.reason, "INDEPENDENT_APPROVAL_REQUIRED");
  assert.equal(h.sent(source).length, 0);

  cmd.params.approval_ref = await h.approve(cmd);
  const ok = await h.submit(cmd);
  assert.equal(ok.json.result.status, "SUCCEEDED", JSON.stringify(ok.json));
  const [req] = h.sent(source);
  const url = new URL(req.url, "https://x");
  assert.equal(url.pathname, R.BRIDGE_BASE + `/partners/accounts/${account}/state`);
  assert.equal(url.searchParams.get("purpose"), "support-review");
  assert.equal(req.idempotencyKey, cmd.command_id);
  assert.deepEqual(req.body, cmd.params.body);
  assert.equal(req.claims.approval.capability, source);
  assert.equal(req.claims.approval.approver_ref, "staff-99");
  assert.equal((await h.submit(cmd)).json.result.replay, true);
  assert.equal(h.sent(source).length, 1);
});

test("sign-out, ticket reply and state, status incidents, changelog and request-info are sent directly once with their accepted purpose", { skip }, async (t) => {
  const h = await harness(t);
  const account = randomUUID();
  const ticket = randomUUID();
  const incident = randomUUID();
  const ticketResource = (params, state) => ({ ticket_id: params.ticket_id, number: "CFM-000042", workspace_id: randomUUID(), state, priority: "HIGH", category: "API", message_id: randomUUID(), updated_at: iso() });
  const incidentResource = (id, status) => ({ incident_id: id, status, impact: "DEGRADED", started_at: iso(), resolved_at: null, updated_at: iso() });
  h.fake.state.handlers["partners.account.sign-out"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "partners.account.sign-out", "SIGNED_OUT", { account_id: params.account_id, sessions_ended: 3 }) });
  h.fake.state.handlers["partners.ticket.reply"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "partners.ticket.reply", "WAITING_ON_PARTNER", ticketResource(params, "WAITING_ON_PARTNER")) });
  h.fake.state.handlers["partners.ticket.state.change"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "partners.ticket.state.change", body.state, ticketResource(params, body.state)) });
  h.fake.state.handlers["partners.status-incident.record"] = ({ body }) => ({ result: wrapped(body.operation_id, "partners.status-incident.record", "INVESTIGATING", incidentResource(incident, "INVESTIGATING")) });
  h.fake.state.handlers["partners.status-incident.update"] = ({ body, params }) => ({ result: wrapped(body.operation_id, "partners.status-incident.update", body.status, incidentResource(params.incident_id, body.status)) });
  h.fake.state.handlers["partners.changelog.publish"] = ({ body }) => ({ result: wrapped(body.operation_id, "partners.changelog.publish", "PUBLISHED", { entry_id: randomUUID(), kind: body.kind, published_at: iso() }) });

  const cases = [
    { source: "partners.account.sign-out", cmd: command("partners.account.sign-out", { targetType: "cfmeet.partner_account", targetId: account, reason: "ACCOUNT_COMPROMISE_SUSPECTED" }), path: `/partners/accounts/${account}/sign-out`, purpose: "support-review" },
    { source: "partners.ticket.reply", cmd: command("partners.ticket.reply", { targetType: "cfmeet.support_ticket", targetId: ticket, version: 3, reason: "PARTNER_SUPPORT_REPLY", body: { text: "We have restored your key.\nPlease retry.", internal_note: false } }), path: `/partners/tickets/${ticket}/reply`, purpose: "support-review" },
    { source: "partners.ticket.reply", cmd: command("partners.ticket.reply", { targetType: "cfmeet.support_ticket", targetId: ticket, version: 4, reason: "PARTNER_SUPPORT_NOTE", body: { text: "Checked logs; escalate to platform.", internal_note: true } }), path: `/partners/tickets/${ticket}/reply`, purpose: "support-review" },
    { source: "partners.ticket.state.change", cmd: command("partners.ticket.state.change", { targetType: "cfmeet.support_ticket", targetId: ticket, version: 5, reason: "ISSUE_RESOLVED", body: { state: "RESOLVED" } }), path: `/partners/tickets/${ticket}/state`, purpose: "support-review" },
    { source: "partners.status-incident.record", cmd: command("partners.status-incident.record", { targetType: "cfmeet.status_incident", targetId: "new", reason: "STATUS_INCIDENT", body: { title: "Elevated API errors", impact: "DEGRADED", status: "INVESTIGATING", components: ["api"] } }), path: "/partners/status-incidents", purpose: "ops-incident" },
    { source: "partners.status-incident.update", cmd: command("partners.status-incident.update", { targetType: "cfmeet.status_incident", targetId: incident, version: 1, reason: "STATUS_INCIDENT", body: { status: "RESOLVED" } }), path: `/partners/status-incidents/${incident}`, purpose: "ops-incident" },
    { source: "partners.changelog.publish", cmd: command("partners.changelog.publish", { targetType: "cfmeet.changelog_entry", targetId: "new", reason: "CHANGELOG_ENTRY", body: { kind: "FEATURE", title: "Webhook retries", text: "Webhooks now retry for 24 hours." } }), path: "/partners/changelog", purpose: "support-review" },
  ];
  for (const c of cases) {
    const before = h.sent(c.source).length;
    const ok = await h.submit(c.cmd);
    assert.equal(ok.json.result.status, "SUCCEEDED", c.source + " " + JSON.stringify(ok.json));
    const reqs = h.sent(c.source);
    assert.equal(reqs.length, before + 1, c.source);
    const req = reqs.at(-1);
    const url = new URL(req.url, "https://x");
    assert.equal(url.pathname, R.BRIDGE_BASE + c.path, c.source);
    assert.equal(url.searchParams.get("purpose"), c.purpose, c.source);
    assert.equal(req.idempotencyKey, c.cmd.command_id, c.source);
    assert.deepEqual(req.body, c.cmd.params.body, c.source);
    assert.equal(req.claims.approval, undefined, c.source + ": no approval claim on an R2 command");
  }

  // A body field the source contract does not know is refused before anything is sent.
  const bad = command("partners.ticket.reply", { targetType: "cfmeet.support_ticket", targetId: ticket, version: 6, reason: "PARTNER_SUPPORT_REPLY", body: { text: "x", attachment: "y" } });
  const before = h.sent("partners.ticket.reply").length;
  assert.equal((await h.submit(bad)).json.error.reason, "BODY_DOES_NOT_MATCH_SOURCE_CONTRACT");
  assert.equal(h.sent("partners.ticket.reply").length, before);
});

test("request-info asks the partner for more information on a go-live case, directly, with verification-review", { skip }, async (t) => {
  const h = await harness(t);
  const caseId = "cfmeet:PARTNER_GO_LIVE:" + randomUUID();
  const source = "verification.case.request-info";
  let seen = null;
  h.fake.state.handlers[source] = ({ body, params }) => {
    seen = params;
    // The case after the command (pinned VerificationCaseDetail): still CLAIMED, one version on.
    const detail = {
      case_id: params.case_id, product: "cfmeet", kind: "PARTNER_GO_LIVE", subject_ref: randomUUID(), state: "CLAIMED", version: body.expected_version + 1,
      assignee_ref: "hq:staff-17", submitted_at: iso(Date.now() - 86400000), updated_at: iso(), evidence: [], approvals_required: 2, partner_tenant_id: randomUUID(),
      details: { requested_capabilities: ["MEETINGS_API"], approved_capabilities: [] },
    };
    const v = R.validateResult(R.capability(source), wrapped(body.operation_id, source, "CLAIMED", detail));
    assert.ok(v.valid !== false, JSON.stringify(v.errors || v));
    return { result: wrapped(body.operation_id, source, "CLAIMED", detail) };
  };
  const cmd = command(source, { targetType: "cfmeet.verification_case", targetId: caseId, version: 2, reason: "INFO_REQUESTED", body: { note: "Please describe how recordings are stored." } });
  cmd.case_reference = caseId;
  const ok = await h.submit(cmd);
  assert.equal(ok.json.result.status, "SUCCEEDED", JSON.stringify(ok.json));
  const [req] = h.sent(source);
  assert.equal(seen.case_id, caseId);
  assert.equal(new URL(req.url, "https://x").searchParams.get("purpose"), "verification-review");
  assert.equal(req.claims.approval, undefined);
  // The note is required by the source contract.
  const noNote = command(source, { targetType: "cfmeet.verification_case", targetId: caseId, version: 3, reason: "INFO_REQUESTED" });
  noNote.case_reference = caseId;
  assert.equal((await h.submit(noNote)).json.error.reason, "BODY_DOES_NOT_MATCH_SOURCE_CONTRACT");
});

test("partner reads: an email search, one account, its security events as a nested list, sign-ups in a window, the support inbox and one ticket", { skip }, async (t) => {
  const h = await harness(t);
  const base = "/resources/cfmeet.partners.read/";
  const q = (purpose, extra = {}) => ({ ...single, purpose, ...extra });
  const account = randomUUID();
  const ticket = randomUUID();
  const accountRow = (over = {}) => ({ account_id: account, email_masked: "a***@e***.com", company_name: "Acme Ltd", country: "NG", state: "ACTIVE", workspaces: 2, active_sessions: 1, created_at: iso(), last_sign_in_at: iso(), version: 3, ...over });
  const ticketRow = { ticket_id: ticket, number: "CFM-000042", workspace_id: randomUUID(), subject: "Webhook failures", category: "API", priority: "HIGH", state: "OPEN", project_id: null, environment_id: null, request_ref: null,
    opened_by_kind: "PARTNER", opened_by_ref: account, created_at: iso(), updated_at: iso(), last_message_at: iso(), resolved_at: null, closed_at: null, version: 2 };
  h.fake.state.handlers["partners.accounts.search"] = () => ({ result: { items: [accountRow()], next_cursor: null } });
  h.fake.state.handlers["partners.accounts.read"] = () => ({ result: accountRow() });
  h.fake.state.handlers["partners.account-security-events.list"] = () => ({ result: { items: [{ event_id: randomUUID(), event_type: "SIGN_IN", occurred_at: iso() }], next_cursor: null } });
  h.fake.state.handlers["partners.sign-ups.list"] = () => ({ result: { items: [accountRow()], next_cursor: null } });
  h.fake.state.handlers["partners.tickets.list"] = () => ({ result: { items: [ticketRow], next_cursor: null } });
  h.fake.state.handlers["partners.tickets.read"] = () => ({ result: { ...ticketRow, messages: [
    { message_id: randomUUID(), author_kind: "PARTNER", author_ref: "partner:" + account, text: "Our webhooks fail since 09:00.", internal_note: false, created_at: iso() },
    { message_id: randomUUID(), author_kind: "STAFF", author_ref: "hq:staff-17", text: "Checking delivery logs.", internal_note: true, created_at: iso() },
  ], messages_truncated: false } });

  const search = await protocolGet(h, base + "partners.accounts.search", q("support-review", { q: "ada@acme.example", limit: 20 }));
  assert.equal(search.status, 200, JSON.stringify(search.json));
  assert.equal(search.json.result.data.items[0].email_masked, "a***@e***.com");
  assert.equal(new URL(h.fake.state.requests.at(-1).url, "https://x").searchParams.get("q"), "ada@acme.example");

  const one = await protocolGet(h, base + "partners.accounts.read/" + account, q("support-review"));
  assert.equal(one.status, 200, JSON.stringify(one.json));
  assert.equal(one.json.result.data.version, 3);

  const events = await protocolGet(h, base + "partners.account-security-events.list", q("support-review", { parent: account, limit: 50 }));
  assert.equal(events.status, 200, JSON.stringify(events.json));
  assert.equal(new URL(h.fake.state.requests.at(-1).url, "https://x").pathname, R.BRIDGE_BASE + `/partners/accounts/${account}/security-events`);

  const signUps = await protocolGet(h, base + "partners.sign-ups.list", q("support-review", { limit: 50, start: iso(Date.now() - 7 * 86400000), end: iso() }));
  assert.equal(signUps.status, 200, JSON.stringify(signUps.json));
  const sentWindow = new URL(h.fake.state.requests.at(-1).url, "https://x").searchParams;
  assert.ok(sentWindow.get("start") && sentWindow.get("end"));

  const inbox = await protocolGet(h, base + "partners.tickets.list", q("support-review", { limit: 50 }));
  assert.equal(inbox.status, 200, JSON.stringify(inbox.json));
  const thread = await protocolGet(h, base + "partners.tickets.read/" + ticket, q("support-review"));
  assert.equal(thread.status, 200, JSON.stringify(thread.json));
  assert.equal(thread.json.result.data.messages[1].internal_note, true);
  assert.equal(thread.json.result.source.privacy, "PERSONAL");

  // Tickets accept only support-review: the Bridge refuses another purpose, HQ never widens it.
  const wrong = await protocolGet(h, base + "partners.tickets.list", q("abuse-review", { limit: 50 }));
  assert.notEqual(wrong.status, 200);
  assert.ok(h.fake.state.denials.includes("PURPOSE_NOT_ALLOWED"));
});
