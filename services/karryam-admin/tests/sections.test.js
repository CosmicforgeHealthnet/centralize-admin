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
  assert.equal(MODULES.length, 17);
  assert.equal(X.SECTIONS.length, 12);
  for (const m of MODULES) assert.ok(X.MODULE_SECTIONS[m.id].length >= 1, m.id);
  for (const s of X.SECTIONS) assert.ok(X.SECTION_MODULES[s].length >= 1, s);
  let covered = 0;
  for (const cap of R.CAPABILITIES) {
    if (cap.kind === "SYNC") continue; // workload feed only, never staff
    const sections = cap.kind === "READ" ? X.readSections(cap) : X.commandSections(cap);
    assert.ok(sections.length >= 1, cap.id);
    covered += 1;
  }
  assert.equal(covered, R.CAPABILITIES.filter((c) => c.kind !== "SYNC").length);
  // Every staff-usable source capability is reachable by holding EDIT everywhere.
  const all = X.grantedPermissions(grant(...X.SECTIONS.map((s) => [s, "EDIT"])));
  for (const cap of R.CAPABILITIES.filter((c) => c.kind !== "SYNC")) for (const p of R.permissionsFor(cap)) assert.ok(all.has(p), cap.id);
});

test("VIEW grants a module's reads (with related collections), EDIT adds its commands; nothing else", () => {
  const view = X.grantedPermissions(grant(["verification", "VIEW"]));
  const edit = X.grantedPermissions(grant(["verification", "EDIT"]));
  const verificationReads = collectionsOf(MODULES.find((m) => m.id === "verification")).flatMap(R.permissionsFor);
  for (const p of verificationReads) assert.ok(view.has(p), p);
  assert.equal(view.has("verification.admin.command.execute"), false);
  assert.ok(edit.has("verification.admin.command.execute"));
  assert.ok(edit.has("verification.admin.command.approve"));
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
