"use strict";

// HQ governance claims (Karryam admin-bridge build plan C2/C3) through PIC:
//   - a governed product's command needs the HQ `sections` claim;
//   - R3/R4 or independently approved commands need an HQ `approval` bound
//     to the exact command digest, issued to the requester by someone else,
//     unexpired and single use;
//   - PIC copies `sections` and `approval` into the product delegation;
//   - the command-requirements read exposes the ACTIVE contract's rule;
//   - products that do not use the claims are unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const C = require("../../../packages/admin-contracts");
const { startHarness, available } = require("./helpers/harness");

const skip = !available() && "PIC_TEST_DATABASE_URL not set (disposable PostgreSQL required)";
const R3 = "synthetic.order.refund";
const R1 = "synthetic.order.note";
const PER_ACTION = "synthetic.order.decide"; // R3, but approval decided per params.body.action
const SCOPE = { market: ["NG"], organization: ["cosmicforge"], tenant: ["tenant-a"] };
const SECTIONS = [{ s: "finance", m: "EDIT" }, { s: "support", m: "VIEW" }];

function capabilities() {
  const base = { version: "1.0.0", kind: "COMMAND", state: "AVAILABLE", datasets: [], blockers: [], requires_recent_mfa: true, request_schema: { type: "object", additionalProperties: false, properties: {} } };
  return [
    { id: "synthetic.metrics.read", version: "1.0.0", kind: "READ", state: "READ_ONLY", risk: "R0", description: "Read approved aggregate metrics", datasets: ["synthetic.daily_activity"], blockers: [], requires_recent_mfa: false, requires_independent_approval: false, request_schema: null },
    { ...base, id: R3, risk: "R3", description: "Refund an order", requires_independent_approval: true },
    { ...base, id: R1, risk: "R1", description: "Note an order", requires_independent_approval: false },
    { ...base, id: PER_ACTION, risk: "R3", description: "Decide an order case", requires_independent_approval: false, approval_actions: ["APPROVE", "SUSPEND"] },
  ];
}

const command = (capability_id) => ({ command_id: randomUUID(), idempotency_key: "idem-" + randomUUID().replace(/-/g, ""), capability_id, target: { type: "order", id: "order-1", expected_version: 1 },
  params: {}, reason_code: "CUSTOMER_REQUEST", case_reference: null, scope: SCOPE });

async function governedHarness(t, options = {}) {
  const h = await startHarness(options);
  t.after(() => h.close());
  h.product.republishManifest({ capabilities: capabilities() });
  const reg = await h.registerAndEnable();
  await h.bootstrapPlatformGrant("staff-ops-approver", ["integration.read", "integration.approve", "integration.suspend"]);
  const on = await h.call("staff-ops-approver", "POST", "/admin/product-integrations/" + reg.id + "/operations/enable", { expected_revision: reg.revision, evidence_ref: "cab:ops-1" });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  await h.grantViewer("staff-a");
  await h.grantViewer("staff-b");
  const forwarded = [];
  h.product.state.onOperationSubmit = async (ctx) => { forwarded.push({ body: ctx.body, delegation: ctx.delegation }); return { operation_id: ctx.body.command_id, status: "ACCEPTED" }; };
  return { h, forwarded };
}

test("governed commands: sections required, approval bound, single use, claims passed through", { skip, timeout: 180000 }, async (t) => {
  const { h, forwarded } = await governedHarness(t);
  const P = h.product.PRODUCT_ID;
  const submit = (who, body, claims) => h.call(who, "POST", "/products/" + P + "/operations", body, { claims });
  const nowS = () => Math.floor(h.now() / 1000);
  const approval = (body, overrides = {}) => ({ id: randomUUID(), requester: "staff-a", approver: "staff-b", approved_at: nowS() - 60, expires_at: nowS() - 60 + 3600, command_digest: C.digestOf(body), section: "finance", ...overrides });

  await t.test("command requirements come from the ACTIVE contract", async () => {
    const r3 = await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/" + R3, undefined, { claims: { sections: SECTIONS } });
    assert.equal(r3.status, 200, JSON.stringify(r3.json));
    assert.equal(r3.json.result.hq_approval_required, true);
    assert.equal(r3.json.result.risk, "R3");
    assert.equal(r3.json.result.hq_governed, true);
    const r1 = await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/" + R1);
    assert.equal(r1.json.result.hq_approval_required, false);
    assert.equal(r1.json.result.hq_governed, false, "not configured and no sections claim");
    assert.equal((await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/synthetic.metrics.read")).json.error.reason, "NOT_A_COMMAND");
    assert.equal((await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/synthetic.nope")).status, 404);
  });

  await t.test("no sections: the product is not HQ-governed and runs as before", async () => {
    const res = await submit("staff-a", command(R1));
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const last = forwarded.at(-1);
    assert.ok(!("sections" in last.delegation) && !("approval" in last.delegation), "unchanged delegation for products without HQ governance");
  });

  await t.test("with sections: R1 runs; R3 needs an approval", async () => {
    const r1 = await submit("staff-a", command(R1), { sections: SECTIONS });
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.deepEqual(forwarded.at(-1).delegation.sections, SECTIONS);
    const before = forwarded.length;
    const r3 = await submit("staff-a", command(R3), { sections: SECTIONS });
    assert.equal(r3.status, 403);
    assert.equal(r3.json.error.reason, "HQ_APPROVAL_REQUIRED");
    assert.equal(forwarded.length, before, "refused commands are never forwarded");
  });

  await t.test("approval checks: requester, approver, digest, expiry, section", async () => {
    const body = command(R3);
    const cases = [
      [approval(body, { requester: "staff-z" }), "APPROVAL_REQUESTER_MISMATCH"],
      [approval(body, { requester: "staff-b", approver: "staff-a" }), "APPROVAL_REQUESTER_MISMATCH"],
      [approval(body, { command_digest: C.digestOf({ ...body, reason_code: "OTHER" }) }), "APPROVAL_DIGEST_MISMATCH"],
      [approval(body, { approved_at: nowS() - 7200, expires_at: nowS() - 10 }), "APPROVAL_EXPIRED"],
      [approval(body, { section: "support" }), "APPROVAL_SECTION_NOT_HELD"],
    ];
    for (const [a, reason] of cases) {
      const res = await submit("staff-a", body, { sections: SECTIONS, approval: a });
      assert.equal(res.status, 403, reason);
      assert.equal(res.json.error.reason, reason);
    }
    // Self-approval cannot even be signed (approver must differ from requester).
    assert.throws(() => submit("staff-a", body, { sections: SECTIONS, approval: approval(body, { approver: "staff-a" }) }), /APPROVAL_INVALID/);
    // Approval without sections is refused.
    const noSections = await submit("staff-a", body, { approval: approval(body) });
    assert.equal(noSections.json.error.reason, "APPROVAL_SECTION_NOT_HELD");
    // Approval claims are only accepted on operation submission.
    const onRead = await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/" + R3, undefined, { claims: { sections: SECTIONS, approval: approval(body) } });
    assert.equal(onRead.status, 400);
    assert.equal(onRead.json.error.reason, "APPROVAL_NOT_ALLOWED_HERE");
  });

  await t.test("per-action capabilities: the approval follows params.body.action, not the risk", async () => {
    const req = await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/" + PER_ACTION, undefined, { claims: { sections: SECTIONS } });
    assert.equal(req.status, 200, JSON.stringify(req.json));
    assert.equal(req.json.result.approval_mode, "PER_ACTION");
    assert.deepEqual(req.json.result.approval_actions, ["APPROVE", "SUSPEND"]);
    assert.equal(req.json.result.hq_approval_required, true, "some actions need one");
    const r3 = await h.call("staff-a", "GET", "/products/" + P + "/command-requirements/" + R3, undefined, { claims: { sections: SECTIONS } });
    assert.equal(r3.json.result.approval_mode, "CAPABILITY");
    assert.equal(r3.json.result.approval_actions, null);
    const decide = (action) => ({ ...command(PER_ACTION), params: action === undefined ? { body: {} } : { body: { action } } });
    const before = forwarded.length;
    const reject = await submit("staff-a", decide("REJECT"), { sections: SECTIONS });
    assert.equal(reject.status, 200, JSON.stringify(reject.json));
    assert.equal(forwarded.length, before + 1);
    assert.ok(!("approval" in forwarded.at(-1).delegation));
    for (const action of ["APPROVE", "SUSPEND", undefined]) {
      const res = await submit("staff-a", decide(action), { sections: SECTIONS });
      assert.equal(res.status, 403, String(action));
      assert.equal(res.json.error.reason, "HQ_APPROVAL_REQUIRED", String(action));
    }
    assert.equal(forwarded.length, before + 1, "refused commands are never forwarded");
    // A presented approval is still verified and passed through for an action that needs none.
    const body = decide("REJECT");
    const a = approval(body);
    const ok = await submit("staff-a", body, { sections: SECTIONS, approval: a });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.deepEqual(forwarded.at(-1).delegation.approval, a);
    const approve = decide("APPROVE");
    const withApproval = await submit("staff-a", approve, { sections: SECTIONS, approval: approval(approve) });
    assert.equal(withApproval.status, 200, JSON.stringify(withApproval.json));
  });

  await t.test("a valid approval runs once and is passed through to the product", async () => {
    const body = command(R3);
    const a = approval(body);
    const ok = await submit("staff-a", body, { sections: SECTIONS, approval: a });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const last = forwarded.at(-1);
    assert.deepEqual(last.delegation.approval, a);
    assert.deepEqual(last.delegation.sections, SECTIONS);
    assert.equal(C.digestOf(last.body), a.command_digest, "the forwarded bytes are the approved command");
    const again = await submit("staff-a", { ...body }, { sections: SECTIONS, approval: a });
    assert.equal(again.status, 403);
    assert.equal(again.json.error.reason, "APPROVAL_ALREADY_USED");
  });
});

test("configured governed products require the sections claim (fail closed)", { skip, timeout: 180000 }, async (t) => {
  const { h, forwarded } = await governedHarness(t, { hqGovernedProducts: ["synthetic-third"] });
  const P = h.product.PRODUCT_ID;
  const before = forwarded.length;
  const res = await h.call("staff-a", "POST", "/products/" + P + "/operations", command(R1));
  assert.equal(res.status, 403);
  assert.equal(res.json.error.reason, "HQ_SECTIONS_REQUIRED");
  assert.equal(forwarded.length, before);
  const ok = await h.call("staff-a", "POST", "/products/" + P + "/operations", command(R1), { claims: { sections: SECTIONS } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});
