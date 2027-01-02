"use strict";

// HQ sections -> Bridge permissions (plan C1/C4) and the HQ approval claim
// (plan C2/C3/C4) as pure units: no delegation signing, no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID } = require("node:crypto");
const R = require("../src/bridge/contracts/registry");
const { MODULES, collectionsOf } = require("../src/modules/catalog");
const X = require("../src/security/sections");
const { verifyHqApproval, ApprovalRefusal } = require("../src/operations/service");
const S = require("../src/bridge/client/signing");
const { contracts } = require("../src/packages");

const grant = (...pairs) => ({ sections: pairs.map(([s, m]) => ({ s, m })) });

test("every module and every source capability is covered by at least one HQ section", () => {
  assert.equal(MODULES.length, 19);
  assert.equal(X.SECTIONS.length, 12);
  for (const m of MODULES) assert.ok(X.MODULE_SECTIONS[m.id].length >= 1, m.id);
  for (const s of X.SECTIONS) assert.ok(X.SECTION_MODULES[s].length >= 1, s);
  let covered = 0;
  for (const cap of R.CAPABILITIES) {
    if (cap.kind === "SYNC") continue; // workload feed only, never staff
    if (cap.kind === "RETIRED") continue; // 410 approval_moved_to_hq, never granted
    const sections = cap.kind === "READ" ? X.readSections(cap) : X.commandSections(cap);
    assert.ok(sections.length >= 1, cap.id);
    covered += 1;
  }
  assert.equal(covered, R.CAPABILITIES.filter((c) => c.kind !== "SYNC" && c.kind !== "RETIRED").length);
  // Every staff-usable source capability is reachable by holding EDIT everywhere.
  const all = X.grantedPermissions(grant(...X.SECTIONS.map((s) => [s, "EDIT"])));
  for (const cap of R.CAPABILITIES.filter((c) => c.kind !== "SYNC" && c.kind !== "RETIRED")) for (const p of R.permissionsFor(cap)) assert.ok(all.has(p), cap.id);
  // Retired Bridge-local approval decisions are never granted, even with EDIT everywhere.
  for (const p of ["verification.admin.command.approve", "wallet.admin.command.approve", "referral.admin.command.approve", "hq.approvals.propose", "hq.approvals.decide"]) assert.equal(all.has(p), false, p);
});

test("VIEW grants a module's reads (with related collections), EDIT adds its commands; nothing else", () => {
  const view = X.grantedPermissions(grant(["verification", "VIEW"]));
  const edit = X.grantedPermissions(grant(["verification", "EDIT"]));
  const verificationReads = collectionsOf(MODULES.find((m) => m.id === "verification")).flatMap(R.permissionsFor);
  for (const p of verificationReads) assert.ok(view.has(p), p);
  assert.equal(view.has("verification.admin.command.execute"), false);
  assert.ok(edit.has("verification.admin.command.execute"));
  assert.equal(edit.has("verification.admin.command.approve"), false, "bridge-local approval decisions moved to HQ");
  assert.equal(edit.has("wallet.admin.command.execute"), false, "no permission outside the section");
  assert.ok(view.has("bridge.capabilities.read"), "metadata discovery for anyone holding a section");
  // A related collection is readable through the module that serves it.
  assert.ok(X.grantedPermissions(grant(["campaigns", "VIEW"])).has("hq.campaigns.readback"));
  assert.ok(X.grantedPermissions(grant(["finance", "VIEW"])).has("hq.finance.report"));
  assert.ok(X.grantedPermissions(grant(["support", "VIEW"])).has("hq.support.queue"));
  // Capability refinement: Marketing (campaigns EDIT) may submit HQ campaigns, not exports.
  const marketing = X.grantedPermissions(grant(["campaigns", "EDIT"]));
  assert.ok(marketing.has("hq.campaigns.submit"));
  assert.equal(marketing.has("hq.exports.create"), false);
  // Several sections cover the provider modules.
  assert.ok(X.grantedPermissions(grant(["providers", "EDIT"])).has("dispatch.admin.command.execute"));
  assert.ok(X.grantedPermissions(grant(["operations", "EDIT"])).has("fleet.admin.command.execute"));
});

test("new referral campaign and verification inbox capabilities belong to their HQ sections", () => {
  const ids = (re) => R.CAPABILITIES.filter((c) => re.test(c.id));
  const referral = ids(/^referral\.resources\.(?:programmes|campaigns|campaign-leaderboards)\./);
  assert.equal(referral.length, 6);
  for (const cap of referral) assert.deepEqual(X.readSections(cap), ["referral"], cap.id);
  const verification = ids(/^verification\.resources\.(?:provider-cases|provider-case-documents|provider-case-history|verification-cases|verification-outcomes)\./);
  assert.equal(verification.length, 10);
  for (const cap of verification) assert.deepEqual(X.readSections(cap), ["verification"], cap.id);
  // Marketing (referral EDIT) submits campaign owner actions; nobody else does.
  const marketing = X.grantedPermissions(grant(["referral", "EDIT"]));
  for (const cap of referral) assert.ok(marketing.has(cap.permission), cap.id);
  assert.ok(marketing.has("referral.admin.command.execute"));
  assert.equal(X.grantedPermissions(grant(["campaigns", "EDIT"])).has("referral.admin.command.execute"), false);
  assert.deepEqual(X.commandSections(R.capability("referral.command.submit")), ["referral"]);
  // Verification decisions on vendor cases, organization submissions and provider cases.
  assert.deepEqual(X.commandSections(R.capability("verification.command.submit")), ["verification"]);
  const reviewerView = X.grantedPermissions(grant(["verification", "VIEW"]));
  for (const cap of verification) assert.ok(reviewerView.has(cap.permission), cap.id);
  assert.equal(reviewerView.has("verification.admin.command.execute"), false);
  // HQ support chats are Customer Care's.
  for (const id of ["hq.chats.find", "hq.chats.read", "hq.chats.file", "hq.chats.join", "hq.chats.leave", "hq.chats.hold"]) {
    assert.ok(X.commandSections(R.capability(id)).includes("support"), id);
    assert.ok(X.grantedPermissions(grant(["support", "EDIT"])).has(R.capability(id).permission), id);
  }
  assert.equal(R.capability("hq.chats.read").kind, "RETRIEVAL");
  assert.equal(R.capability("hq.chats.join").kind, "COMMAND");
});

test("malformed or unknown grants never widen access; the karryam/ prefix is accepted", () => {
  for (const d of [{}, { sections: null }, { sections: {} }, { sections: [{ s: "verification", m: "OWNER" }] }, { sections: [{ s: "everything", m: "EDIT" }] }, { sections: new Array(65).fill({ s: "verification", m: "EDIT" }) }]) {
    assert.equal(X.grantedPermissions(d).size, 0);
  }
  assert.equal(X.sectionGrants(grant(["karryam/support", "EDIT"])).get("support"), "EDIT");
  assert.equal(X.sectionGrants(grant(["support", "EDIT"], ["support", "VIEW"])).get("support"), "EDIT", "highest mode wins");
  assert.throws(() => X.requireCommand(grant(["support", "VIEW"]), R.capability("support.command.submit")), (e) => e.reason === "SECTION_NOT_GRANTED");
  assert.doesNotThrow(() => X.requireCommand(grant(["support", "EDIT"]), R.capability("support.command.submit")));
  assert.throws(() => X.requireModuleView(grant(["support", "EDIT"]), "wallet"), (e) => e.reason === "SECTION_NOT_GRANTED");
});

// ---- HQ approval claim ----------------------------------------------------

const SOURCE = R.capability("wallet.command.submit");
const nowS = 1_800_000_000;
const command = { command_id: randomUUID(), idempotency_key: "idem-1", capability_id: "karryam.wallet.command.submit", target: { type: "wallet", id: "w-1", expected_version: 1 }, params: { body: { a: 1 } }, reason_code: "REFUND", case_reference: null, scope: {} };
const delegation = { sub: "staff-17", ...grant(["finance", "EDIT"]) };
const approval = (over = {}) => ({ id: randomUUID(), requester: "staff-17", approver: "staff-99", approved_at: nowS - 60, expires_at: nowS + 3600, command_digest: contracts.digestOf(command), section: "finance", ...over });
const refused = (claim, reason, d = delegation, cmd = command) => assert.throws(() => verifyHqApproval(claim, { delegation: d, command: cmd, source: SOURCE, nowS }), (e) => e instanceof ApprovalRefusal && e.reason === reason, reason);

test("HQ approval is verified against the exact submission", () => {
  const a = approval();
  const ok = verifyHqApproval(a, { delegation, command, source: SOURCE, nowS });
  assert.deepEqual(ok.claim, {
    approval_id: a.id, requester_ref: "staff-17", approver_ref: "staff-99",
    approved_at: new Date((nowS - 60) * 1000).toISOString().replace(".000Z", "Z"), expires_at: new Date((nowS + 3600) * 1000).toISOString().replace(".000Z", "Z"),
    command_digest: a.command_digest,
  });
  assert.match(ok.claim.approved_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(verifyHqApproval(approval({ section: "karryam/finance" }), { delegation, command, source: SOURCE, nowS }).section, "finance");

  refused("x", "HQ_APPROVAL_INVALID");
  refused(approval({ id: "not-a-uuid" }), "HQ_APPROVAL_INVALID");
  refused(approval({ approved_at: "yesterday" }), "HQ_APPROVAL_INVALID");
  refused(approval({ command_digest: "abc" }), "HQ_APPROVAL_INVALID");
  refused(approval({ requester: "staff-55" }), "HQ_APPROVAL_REQUESTER_MISMATCH");
  refused(approval({ approver: "staff-17" }), "HQ_APPROVAL_NOT_INDEPENDENT");
  refused(approval({ command_digest: contracts.digestOf({ ...command, params: { body: { a: 2 } } }) }), "HQ_APPROVAL_COMMAND_MISMATCH");
  refused(approval({ approved_at: nowS - 7200, expires_at: nowS - 1 }), "HQ_APPROVAL_EXPIRED");
  refused(approval({ approved_at: nowS + 60 }), "HQ_APPROVAL_INVALID", delegation);
  refused(approval({ approved_at: nowS - 60, expires_at: nowS - 60 + 24 * 3600 + 1 }), "HQ_APPROVAL_INVALID");
  refused(approval({ section: "pricing" }), "HQ_APPROVAL_SECTION_NOT_GRANTED");
  // The section must be held with EDIT by the requester and cover the command.
  refused(approval(), "HQ_APPROVAL_SECTION_NOT_GRANTED", { sub: "staff-17", ...grant(["finance", "VIEW"]) });
  refused(approval({ section: "support" }), "HQ_APPROVAL_SECTION_MISMATCH", { sub: "staff-17", ...grant(["finance", "EDIT"], ["support", "EDIT"]) });
});

test("the staff assertion carries role hq_staff, the request permissions and the exact hq_approval claim", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const a = verifyHqApproval(approval(), { delegation, command, source: SOURCE, nowS });
  const staff = { sub: "staff-17", sessionId: "s", authTime: nowS - 10, acr: "mfa", role: X.HQ_ROLE, market: "m", organization: "o", hqApproval: a.claim };
  const jwt = S.staffAssertion({ privateKey, kid: "k", issuer: "i", audience: "a", staff, method: "POST", uri: "/x", body: Buffer.from("{}"), permissions: ["wallet.admin.command.execute"], now: nowS });
  const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
  assert.deepEqual(claims.roles, ["hq_staff"]);
  assert.deepEqual(claims.permissions, ["wallet.admin.command.execute"]);
  assert.deepEqual(Object.keys(claims.hq_approval), ["approval_id", "requester_ref", "approver_ref", "approved_at", "expires_at", "command_digest"]);
  assert.deepEqual(claims.hq_approval, a.claim);
  const plain = JSON.parse(Buffer.from(S.staffAssertion({ privateKey, kid: "k", issuer: "i", audience: "a", staff: { ...staff, hqApproval: undefined }, method: "GET", uri: "/x", now: nowS }).split(".")[1], "base64url"));
  assert.equal(Object.prototype.hasOwnProperty.call(plain, "hq_approval"), false);
});

test("the emitted staff assertion (with and without hq_approval, with and without zones) validates against the pinned Bridge schemas", () => {
  const { compileBridgeSchema } = require("../src/bridge/contracts/schema");
  const components = require("../src/bridge/contracts/karrygo-bridge-schemas.v1.json").components.schemas;
  // The pinned contract carries the optional hq_approval claim (KarryGo C5).
  for (const name of ["StaffAssertion", "StaffAssertionZones"]) {
    const props = components[name].properties.hq_approval;
    assert.ok(props, name + " pins hq_approval");
    assert.deepEqual([...props.required].sort(), ["approval_id", "approved_at", "approver_ref", "command_digest", "expires_at", "requester_ref"]);
    assert.equal(components[name].required.includes("hq_approval"), false, "hq_approval stays optional");
  }
  const validate = { StaffAssertion: compileBridgeSchema({ $ref: "#/components/schemas/StaffAssertion" }, components), StaffAssertionZones: compileBridgeSchema({ $ref: "#/components/schemas/StaffAssertionZones" }, components) };
  const { privateKey } = generateKeyPairSync("ed25519");
  const a = verifyHqApproval(approval(), { delegation, command, source: SOURCE, nowS });
  const base = { sub: "staff-17", sessionId: "s-1", authTime: nowS - 10, acr: "mfa", role: X.HQ_ROLE, market: "NG", organization: "karryam" };
  for (const zones of [false, true]) {
    for (const hqApproval of [a.claim, undefined]) {
      const staff = { ...base, hqApproval, ...(zones ? { zone: "lagos", tenant: "t-1" } : {}) };
      const jwt = S.staffAssertion({ privateKey, kid: "k", issuer: "cosmicforge-hq", audience: "karryam-bridge", staff, method: "POST", uri: "/x", body: Buffer.from("{}"), permissions: ["wallet.admin.command.execute"], now: nowS });
      const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
      const result = validate[zones ? "StaffAssertionZones" : "StaffAssertion"](claims);
      assert.deepEqual(result.errors, [], JSON.stringify({ zones, approval: Boolean(hqApproval) }));
      assert.equal(result.valid, true);
    }
  }
  // An unknown field inside hq_approval is refused by the pinned schema.
  const jwt = S.staffAssertion({ privateKey, kid: "k", issuer: "i", audience: "a", staff: { ...base, hqApproval: a.claim }, method: "POST", uri: "/x", body: Buffer.from("{}"), permissions: ["p"], now: nowS });
  const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
  assert.equal(validate.StaffAssertion({ ...claims, hq_approval: { ...claims.hq_approval, section: "finance" } }).valid, false);
});

test("KarryGo 2612918d families belong to their HQ sections (plan C1)", () => {
  const ids = (re) => R.CAPABILITIES.filter((c) => re.test(c.id) && c.kind !== "RETIRED" && c.kind !== "SYNC");
  const sectionsOf = (cap) => (cap.kind === "READ" ? X.readSections(cap) : X.commandSections(cap));
  const expect = (re, mustInclude, count) => {
    const caps = ids(re);
    if (count !== undefined) assert.equal(caps.length, count, String(re));
    assert.ok(caps.length > 0, String(re));
    for (const cap of caps) for (const s of mustInclude) assert.ok(sectionsOf(cap).includes(s), cap.id + " -> " + s);
  };
  expect(/^wallet\.resources\.(?:wallet-holders|wallet-entries|wallet-adjustments|transaction-pins|commerce-allocation-settlements)\./, ["finance"], 10);
  expect(/^support\.resources\.help-/, ["support"], 6);
  expect(/^notification\./, ["platform"]);
  expect(/^notification\.resources\.(?:templates|template-catalogues|messages)\.|^notification\.command\.(?:submit|readback|history)$/, ["campaigns"]);
  assert.equal(X.readSections(R.capability("notification.resources.devices.list")).includes("campaigns"), false, "devices stay with Development");
  expect(/^dispatch\.resources\.rider-/, ["providers", "operations"], 6);
  expect(/^(?:dispatch|taxi|hauling)\.resources\.booking-cancellations\./, ["operations"], 6);
  expect(/^fleet\.resources\.payroll-/, ["finance", "operations"], 4);
  expect(/^fleet\.resources\.provider-memberships\.|^fleet\.command\.submit$/, ["providers"]);
  expect(/^vendor\.resources\.(?:staff-members|staff-role-assignments|staff-roles|onboarding-profiles)\./, ["vendors"], 8);
  expect(/^partner\./, ["operations"]);
  expect(/^pricing\.(?:geography|quotes?|shadow)\./, ["pricing"], 18);
  expect(/^referral\.resources\.campaign-(?:performance|leaderboard-pages)\./, ["referral"], 4);
  // Finance VIEW reads Fleet payroll (through the fleet module) without any fleet module section.
  assert.doesNotThrow(() => X.requireCollectionView(grant(["finance", "VIEW"]), "fleet", R.capability("fleet.resources.payroll-runs.list")));
  assert.throws(() => X.requireCollectionView(grant(["finance", "VIEW"]), "fleet", R.capability("fleet.resources.shipments.list") || R.capability("fleet.resources.provider-memberships.list")), (e) => e.reason === "SECTION_NOT_GRANTED");
  // Marketing (campaigns EDIT) may run notification template/resend actions.
  assert.ok(X.grantedPermissions(grant(["campaigns", "EDIT"])).has(R.capability("notification.command.submit").permission));
});
