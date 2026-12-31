"use strict";

// HQ control of commands (plan C2/C4) against the disposable secure Bridge
// (real TLS 1.3 mTLS, HMAC v2, Ed25519). The governed pipeline is driven
// directly with verified-delegation objects, so these tests do not depend on
// the shared delegation package already carrying the new HQ claims:
//
//   - HQ sections decide who may run a command (EDIT on a covering section);
//   - R3/R4 commands need the HQ approval claim: requester, independent
//     approver, exact command digest, unexpired, a section the requester
//     edits, single use (durable consumption with the intent);
//   - the approval travels as the staff-assertion claim hq_approval and the
//     source body's approval_id is the HQ approval ID;
//   - there are no local approval commands and no certification gate.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startBridgeHarness, opensslAvailable, SCOPE } = require("./helpers/bridge-harness");
const { createOperations } = require("../src/operations/service");
const { createBridgeClient } = require("../src/bridge/client");
const { buildCatalog } = require("../src/protocol/catalog");
const { commandAllowlist } = require("../src/config");
const F = require("./helpers/fixtures");

const skip = !opensslAvailable() && "openssl unavailable";
const CAP = "karryam.hq.exports.create"; // R3, POST /hq/exports (platform section)
const SOURCE = "hq.exports.create";
const OWNER_CAP = "karryam.wallet.command.submit"; // R3 owner command, finance section
const R2_CAP = "karryam.customer.review.submit"; // R2, customers section
const scopeArrays = { market: [SCOPE.market], organization: [SCOPE.organization], zone: [SCOPE.zone], tenant: [SCOPE.tenant] };
const sections = (...pairs) => pairs.map(([s, m]) => ({ s, m }));

function exportCommand({ rowLimit = 500, approvalId = "" } = {}) {
  return {
    command_id: randomUUID(), idempotency_key: "idem-" + randomUUID(), capability_id: CAP,
    target: { type: "export", id: "export-request", expected_version: 3 },
    params: { body: { approval_id: approvalId, row_limit: rowLimit } },
    reason_code: "REGULATOR_REQUEST", case_reference: "case-77", scope: scopeArrays,
  };
}

async function harness(t, { clock } = {}) {
  const now = clock ? () => clock.ms : Date.now;
  const h = await startBridgeHarness(t);
  // Staging default: every source command the Bridge offers is carried.
  const config = Object.freeze({ ...h.config, enabledCommands: commandAllowlist("*", h.config.bridge, "test") });
  const service = createOperations({ config, catalog: buildCatalog(config), operations: h.operations, bridgeClient: createBridgeClient(config.bridge), now });
  h.fake.state.handlers[SOURCE] = () => ({ result: { export_id: randomUUID(), row_count: 42, download_token: "A".repeat(43), expires_at: new Date(Date.now() + 600000).toISOString(), plaintext_sha256: "b".repeat(64) } });
  const nowS = () => Math.floor(now() / 1000);
  const delegation = (over = {}) => ({ sub: "staff-17", sid: "session-17", mfa_at: nowS() - 10, action: "operation.submit", scope: scopeArrays, role: "karryam.ops.viewer", sections: sections(["platform", "EDIT"], ["finance", "EDIT"], ["customers", "EDIT"]), ...over });
  const hqApproval = (cmd, over = {}) => ({ id: randomUUID(), requester: "staff-17", approver: "staff-99", approved_at: nowS() - 30, expires_at: nowS() + 3600, command_digest: F.contracts.digestOf(cmd), section: "platform", ...over });
  const submit = async (cmd, over = {}) => {
    try {
      const out = await service.submit({ body: cmd, delegation: delegation(over), service: { serviceId: F.SERVICE_ID }, correlationId: randomUUID(), requestId: randomUUID() });
      return { result: out.body.result };
    } catch (err) {
      if (!(err instanceof F.contracts.ProtocolError)) throw err;
      return { error: { code: err.code, reason: err.reason } };
    }
  };
  const dispatched = (id = SOURCE) => h.fake.state.requests.filter((r) => r.capability === id);
  return { ...h, config, service, submit, hqApproval, dispatched, nowS };
}

test("staging '*' carries every AVAILABLE/BLOCKED_POLICY source command; R3/R4 are exposed and need an HQ approval", { skip }, async (t) => {
  const h = await harness(t);
  const catalog = buildCatalog(h.config);
  const ids = catalog.capabilities.map((c) => c.id);
  assert.equal(ids.some((id) => id.startsWith("karryam.governance.approval.")), false, "no local approval commands");
  const exp = catalog.capabilities.find((c) => c.id === CAP);
  assert.equal(exp.state, "AVAILABLE");
  assert.equal(exp.requires_independent_approval, true);
  assert.deepEqual(exp.request_schema.properties, { body: { type: "object" } }, "approvals are never a parameter");
  assert.equal(catalog.capabilities.find((c) => c.id === "karryam.pricing.policy.activate").state, "AVAILABLE", "R4 too");
  assert.equal(catalog.capabilities.find((c) => c.id === "karryam.bridge.operations.submit").state, "DISABLED", "source-disabled stays disabled");
  assert.equal(catalog.capabilities.find((c) => c.id === "karryam.media.case.grant.issue").state, "DISABLED", "READ_ONLY matrix commands are not wildcarded");
});

test("an approved R3 command executes once with hq_approval in the staff assertion and the HQ approval ID in the body", { skip }, async (t) => {
  const h = await harness(t);
  // Without an approval: refused before anything is recorded or sent.
  assert.equal((await h.submit(exportCommand())).error.reason, "HQ_APPROVAL_REQUIRED");
  assert.equal(h.operations.byId.size, 0);

  const cmd = exportCommand();
  const approval = h.hqApproval(cmd);
  const ok = await h.submit(cmd, { approval });
  assert.equal(ok.result && ok.result.status, "SUCCEEDED", JSON.stringify(ok));
  assert.equal(ok.result.approval_ref, approval.id);
  const [sent] = h.dispatched();
  assert.equal(sent.claims.sub, "staff-17", "the requesting staff identity reaches the Bridge");
  assert.deepEqual(sent.claims.roles, ["hq_staff"]);
  assert.deepEqual(sent.claims.permissions, ["hq.exports.create"], "only the permissions of the exact capability");
  assert.deepEqual(sent.claims.hq_approval, {
    approval_id: approval.id, requester_ref: "staff-17", approver_ref: "staff-99",
    approved_at: new Date(approval.approved_at * 1000).toISOString().replace(".000Z", "Z"), expires_at: new Date(approval.expires_at * 1000).toISOString().replace(".000Z", "Z"),
    command_digest: approval.command_digest,
  });
  assert.deepEqual(sent.body, { ...cmd.params.body, approval_id: approval.id }, "source approval_id is the HQ approval ID");
  assert.equal(JSON.stringify(ok).includes("A".repeat(43)), false, "download token never in the receipt");
  assert.equal(h.operations.consumed.get(approval.id).operation_id, cmd.command_id, "consumption recorded with the intent");
  const recorded = h.audit.rows.find((r) => r.operation_id === cmd.command_id && r.outcome === "OPERATION_RECORDED");
  assert.equal(recorded.metadata.hq_approval_id, approval.id);
  assert.equal(recorded.metadata.hq_approver, "staff-99");

  // Retry of the same command replays and never dispatches again.
  assert.equal((await h.submit(cmd, { approval })).result.replay, true);
  assert.equal(h.dispatched().length, 1);
  // The same approval on another command is refused: its digest binds one command.
  const other = exportCommand();
  assert.equal((await h.submit(other, { approval })).error.reason, "HQ_APPROVAL_COMMAND_MISMATCH");
  // Even a correctly re-bound reuse of the approval ID is refused (single use).
  const reuse = exportCommand();
  assert.equal((await h.submit(reuse, { approval: { ...h.hqApproval(reuse), id: approval.id } })).error.reason, "HQ_APPROVAL_ALREADY_CONSUMED");
  assert.equal(h.dispatched().length, 1);
  // Concurrent duplicates of one new command dispatch at most once.
  const dup = exportCommand();
  const dupApproval = h.hqApproval(dup);
  await Promise.all([h.submit(dup, { approval: dupApproval }), h.submit(dup, { approval: dupApproval })]);
  assert.equal(h.dispatched().length, 2);
});

test("unsafe approvals fail closed with no source call", { skip }, async (t) => {
  const clock = { ms: Date.now() };
  const h = await harness(t, { clock });
  const cases = [
    [(c) => h.hqApproval(c, { requester: "staff-55" }), "HQ_APPROVAL_REQUESTER_MISMATCH"],
    [(c) => h.hqApproval(c, { approver: "staff-17" }), "HQ_APPROVAL_NOT_INDEPENDENT"],
    [(c) => h.hqApproval({ ...c, params: { body: { ...c.params.body, row_limit: 9000 } } }), "HQ_APPROVAL_COMMAND_MISMATCH"],
    [(c) => h.hqApproval(c, { approved_at: h.nowS() - 7200, expires_at: h.nowS() - 1 }), "HQ_APPROVAL_EXPIRED"],
    [(c) => h.hqApproval(c, { section: "pricing" }), "HQ_APPROVAL_SECTION_NOT_GRANTED"],
    [(c) => h.hqApproval(c, { section: "finance" }), "HQ_APPROVAL_SECTION_MISMATCH"],
    [(c) => h.hqApproval(c, { expires_at: h.nowS() + 25 * 3600 }), "HQ_APPROVAL_INVALID"],
    [() => "approved", "HQ_APPROVAL_INVALID"],
  ];
  for (const [make, reason] of cases) {
    const cmd = exportCommand();
    assert.equal((await h.submit(cmd, { approval: make(cmd) })).error.reason, reason, reason);
  }
  // Body approval_id must be empty or the HQ approval ID.
  const forged = exportCommand({ approvalId: "5f0a1c2e-3d4b-4a5c-8d6e-7f8091a2b3c4" });
  assert.equal((await h.submit(forged, { approval: h.hqApproval(forged) })).error.reason, "BODY_FIELD_NOT_BOUND");
  // Section and MFA are still HQ facts carried by the delegation.
  const noEdit = exportCommand();
  assert.equal((await h.submit(noEdit, { approval: h.hqApproval(noEdit), sections: sections(["platform", "VIEW"]) })).error.reason, "SECTION_NOT_GRANTED");
  const stale = exportCommand();
  assert.equal((await h.submit(stale, { approval: h.hqApproval(stale), mfa_at: h.nowS() - 900 })).error.reason, "RECENT_MFA_REQUIRED");
  // Legacy local approval references are refused outright.
  const legacy = exportCommand();
  legacy.params.approval_ref = randomUUID();
  assert.equal((await h.submit(legacy, { approval: h.hqApproval(legacy) })).error.reason, "PARAMS_INVALID");
  assert.equal(h.dispatched().length, 0);
  assert.equal(h.operations.byId.size, 0, "nothing was recorded");

  // Expiry between approval and a retry of an executed command: replay still reported.
  const cmd = exportCommand();
  const approval = h.hqApproval(cmd, { expires_at: h.nowS() + 120 });
  assert.equal((await h.submit(cmd, { approval })).result.status, "SUCCEEDED");
  clock.ms += 10 * 60 * 1000;
  assert.equal((await h.submit(cmd, { approval, mfa_at: h.nowS() - 5 })).result.replay, true);

  // The Bridge refuses an approved command: FAILED, never retried.
  clock.ms = Date.now();
  h.fake.state.handlers[SOURCE] = () => ({ status: 403, error: "forbidden" });
  const refused = exportCommand();
  const res = await h.submit(refused, { approval: h.hqApproval(refused) });
  assert.equal(res.result.status, "FAILED", JSON.stringify(res));
  assert.equal(h.dispatched().length, 2);
  assert.equal((await h.submit(refused, { approval: h.hqApproval(refused) })).result.replay, true);
  assert.equal(h.dispatched().length, 2);
});

test("commands without approval need only EDIT on a covering section; an R3 owner command is gated by its own section", { skip }, async (t) => {
  const h = await harness(t);
  h.fake.state.handlers["customer.review.submit"] = ({ body }) => ({ result: { operation_id: body.request_id, customer_id: body.customer_id, scope: { product: "karryam", ...SCOPE }, status: "EXECUTING", created_at: new Date().toISOString(), as_of: new Date().toISOString() } });
  const id = randomUUID();
  const idem = "idem-" + randomUUID();
  const review = {
    command_id: id, idempotency_key: idem, capability_id: R2_CAP, target: { type: "customer", id: "7a1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7", expected_version: 1 },
    params: { body: { contract_version: "customer.admin-review-request.v1", request_id: id, customer_id: "7a1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7", expected_review_revision: 1, idempotency_key: idem, reason_code: "CUSTOMER_REQUEST", requested_at: new Date().toISOString() } },
    reason_code: "CUSTOMER_REQUEST", case_reference: "case-9", scope: scopeArrays,
  };
  assert.equal((await h.submit(review, { sections: sections(["customers", "VIEW"]) })).error.reason, "SECTION_NOT_GRANTED");
  assert.equal((await h.submit(review, { sections: sections(["finance", "EDIT"]) })).error.reason, "SECTION_NOT_GRANTED");
  const ok = await h.submit(review, { sections: sections(["customers", "EDIT"]) });
  assert.equal(ok.result.status, "UNKNOWN_OUTCOME", JSON.stringify(ok));
  assert.deepEqual(h.dispatched("customer.review.submit")[0].claims.roles, ["hq_staff"]);
  assert.equal(h.dispatched("customer.review.submit")[0].claims.hq_approval, undefined);

  // R3 owner command: finance EDIT required, then an HQ approval for the finance section.
  const wallet = { command_id: randomUUID(), idempotency_key: "idem-" + randomUUID(), capability_id: OWNER_CAP, target: { type: "wallet", id: "w-1", expected_version: 2 }, params: { body: {} }, reason_code: "REFUND", case_reference: null, scope: scopeArrays };
  assert.equal((await h.submit(wallet, { sections: sections(["customers", "EDIT"]) })).error.reason, "SECTION_NOT_GRANTED");
});

// Owner-command submits decide per action (pinned shared/go/admincommand
// ActionSpec.RequiresApproval), not by the route's R3 risk.
test("owner-command submits need an HQ approval exactly for RequiresApproval actions; unknown actions are refused", { skip }, async (t) => {
  const h = await harness(t);
  const handled = [];
  for (const id of ["referral.command.submit", "verification.command.submit"]) {
    h.fake.state.handlers[id] = ({ body }) => { handled.push({ id, action: body.action, approval_id: body.approval_id }); return { result: { status: "CONFIRMED", source_version: 1 } }; };
  }
  const ownerCommand = (domain, action, { caseRef = "", subjectKind = "programmes", subjectId = "karryam", approvalId = "", params = {} } = {}) => {
    const id = randomUUID();
    const idem = "idem-" + randomUUID();
    return {
      command_id: id, idempotency_key: idem, capability_id: "karryam." + domain + ".command.submit", target: { type: subjectKind, id: subjectId, expected_version: 0 },
      params: { body: { contract_version: domain + ".admin-command.v1", operation_id: id, subject_kind: subjectKind, subject_id: subjectId, case_ref: caseRef, action, expected_version: 0, idempotency_key: idem, reason_code: "MARKETING_PLAN", params, approval_id: approvalId, requested_at: new Date().toISOString() } },
      reason_code: "MARKETING_PLAN", case_reference: caseRef || null, scope: scopeArrays,
    };
  };
  // Carried = recorded and dispatched once (the fake owner's receipt shape
  // is not the point here, so the settled status may be UNKNOWN_OUTCOME).
  const carried = (out) => Boolean(out.result) && ["SUCCEEDED", "UNKNOWN_OUTCOME"].includes(out.result.status);
  const marketing = { sections: sections(["referral", "EDIT"]) };
  const reviewer = { sections: sections(["verification", "EDIT"]) };

  // No second approver for drafts, terms, pause, resume and cancel.
  for (const action of ["CREATE_CAMPAIGN_DRAFT", "UPDATE_CAMPAIGN_DRAFT", "PUBLISH_CAMPAIGN_TERMS", "PAUSE_CAMPAIGN", "RESUME_CAMPAIGN", "CANCEL_CAMPAIGN"]) {
    const out = await h.submit(ownerCommand("referral", action, { caseRef: "campaign-1" }), marketing);
    assert.ok(carried(out), action);
  }
  assert.equal(h.dispatched("referral.command.submit").length, 6);
  assert.equal(h.dispatched("referral.command.submit").every((r) => r.claims.hq_approval === undefined), true);

  // Schedule, activate, end and budget increase need the HQ approval.
  for (const action of ["SCHEDULE_CAMPAIGN", "ACTIVATE_CAMPAIGN", "END_CAMPAIGN", "INCREASE_CAMPAIGN_BUDGET"]) {
    assert.equal((await h.submit(ownerCommand("referral", action, { caseRef: "campaign-1" }), marketing)).error.reason, "HQ_APPROVAL_REQUIRED", action);
  }
  const activate = ownerCommand("referral", "ACTIVATE_CAMPAIGN", { caseRef: "campaign-1" });
  const approved = await h.submit(activate, { ...marketing, approval: h.hqApproval(activate, { section: "referral" }) });
  assert.ok(carried(approved), JSON.stringify(approved));
  const sent = h.dispatched("referral.command.submit").at(-1);
  assert.equal(sent.claims.hq_approval.approver_ref, "staff-99");
  assert.equal(handled.at(-1).approval_id, sent.claims.hq_approval.approval_id);

  for (const action of ["REJECT", "REQUEST_MORE_INFO", "APPROVE", "SUSPEND"]) {
    const params = action === "APPROVE" ? {} : { reason: "DOCUMENT_MISMATCH" };
    const out = await h.submit(ownerCommand("verification", action, { subjectKind: "provider-cases", subjectId: "case-1", params }), reviewer);
    assert.ok(carried(out), action + " " + JSON.stringify(out));
    assert.equal(h.dispatched("verification.command.submit").at(-1).claims.hq_approval, undefined);
  }
  // An approval presented for an action that needs none is still verified and forwarded.
  const reject = ownerCommand("verification", "REJECT", { subjectKind: "vendor-cases", subjectId: "case-2", params: { reason: "FRAUD_SIGNAL" } });
  const extra = h.hqApproval(reject, { section: "verification" });
  const rejected = await h.submit(reject, { ...reviewer, approval: extra });
  assert.ok(carried(rejected), JSON.stringify(rejected));
  assert.equal(h.dispatched("verification.command.submit").at(-1).claims.hq_approval.approval_id, extra.id);
  assert.equal(handled.at(-1).approval_id, "", "the owner contract refuses an approval_id on an action that needs none");
  const forged = ownerCommand("verification", "REJECT", { subjectKind: "vendor-cases", subjectId: "case-3", params: { reason: "FRAUD_SIGNAL" } });
  assert.equal((await h.submit(forged, { ...reviewer, approval: h.hqApproval(forged, { section: "verification", approver: "staff-17" }) })).error.reason, "HQ_APPROVAL_NOT_INDEPENDENT");

  // An action outside the pinned dictionary is refused before any source call.
  const before = h.dispatched("verification.command.submit").length;
  assert.equal((await h.submit(ownerCommand("verification", "APPROVE_EVERYTHING", { subjectKind: "provider-cases", subjectId: "case-1" }), reviewer)).error.reason, "OWNER_ACTION_UNKNOWN");
  assert.equal(h.dispatched("verification.command.submit").length, before);
});

// An approved command is executed long after HQ fixed it: requested_at is
// bounded by the approval (approved_at - 24 h - skew .. approved_at + skew),
// not by the 5-minute submission window.
test("an approved owner command keeps its original requested_at; the window follows the approval", { skip }, async (t) => {
  const clock = { ms: Date.now() };
  const h = await harness(t, { clock });
  h.fake.state.handlers["referral.command.submit"] = () => ({ result: { status: "CONFIRMED", source_version: 1 } });
  const build = (requestedAtMs, action = "ACTIVATE_CAMPAIGN") => {
    const id = randomUUID();
    const idem = "idem-" + randomUUID();
    return {
      command_id: id, idempotency_key: idem, capability_id: "karryam.referral.command.submit", target: { type: "programmes", id: "karryam", expected_version: 0 },
      params: { body: { contract_version: "referral.admin-command.v1", operation_id: id, subject_kind: "programmes", subject_id: "karryam", case_ref: "campaign-9", action, expected_version: 0, idempotency_key: idem, reason_code: "MARKETING_PLAN", params: {}, approval_id: "", requested_at: new Date(requestedAtMs).toISOString() } },
      reason_code: "MARKETING_PLAN", case_reference: "campaign-9", scope: scopeArrays,
    };
  };
  const marketing = { sections: sections(["referral", "EDIT"]) };
  const H = 3600 * 1000;
  const approve = (cmd, approvedAtMs, lifetimeS = 3600) => h.hqApproval(cmd, { section: "referral", approved_at: Math.floor(approvedAtMs / 1000), expires_at: Math.floor(approvedAtMs / 1000) + lifetimeS });
  // Drafted 20 h ago, approved 1 h ago, executed now: accepted.
  const old = build(clock.ms - 20 * H);
  const ok = await h.submit(old, { ...marketing, approval: approve(old, clock.ms - H, 6 * 3600) });
  assert.ok(ok.result && ["SUCCEEDED", "UNKNOWN_OUTCOME"].includes(ok.result.status), JSON.stringify(ok));
  assert.equal(h.dispatched("referral.command.submit").at(-1).claims.hq_approval.approval_id !== undefined, true);
  // requested_at after approved_at (beyond skew): refused.
  const late = build(clock.ms - 10 * 60 * 1000);
  assert.equal((await h.submit(late, { ...marketing, approval: approve(late, clock.ms - H, 6 * 3600) })).error.reason, "BODY_FIELD_NOT_BOUND");
  // requested_at more than 24 h (+ skew) before approved_at: refused.
  const ancient = build(clock.ms - 26 * H);
  assert.equal((await h.submit(ancient, { ...marketing, approval: approve(ancient, clock.ms - H, 6 * 3600) })).error.reason, "BODY_FIELD_NOT_BOUND");
  // An expired approval caps the lifetime.
  const expired = build(clock.ms - 3 * H);
  assert.equal((await h.submit(expired, { ...marketing, approval: approve(expired, clock.ms - 2 * H, 3600) })).error.reason, "HQ_APPROVAL_EXPIRED");
  // Without an approval (or for an action needing none) the 5-minute window still applies.
  const stale = build(clock.ms - 10 * 60 * 1000, "PAUSE_CAMPAIGN");
  assert.equal((await h.submit(stale, marketing)).error.reason, "BODY_FIELD_NOT_BOUND");
  const fresh = build(clock.ms - 60 * 1000, "PAUSE_CAMPAIGN");
  const done = await h.submit(fresh, marketing);
  assert.ok(done.result, JSON.stringify(done));
});

test("verification decisions are sent and read back under the HQ inbox purpose", () => {
  const { commandPurpose } = require("../src/operations/service");
  assert.equal(commandPurpose("verification.command.submit", "documents_verified"), "verification_inbox");
  assert.equal(commandPurpose("verification.command.readback", "operation_readback"), "verification_inbox");
  // Other owners keep their own purpose.
  assert.equal(commandPurpose("taxi.command.submit", "documents_verified"), "documents_verified");
});
