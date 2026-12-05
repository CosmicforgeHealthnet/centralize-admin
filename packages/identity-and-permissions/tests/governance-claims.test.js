"use strict";

// Optional HQ governance claims (sections, approval) on both delegation
// types, and byte compatibility for tokens that do not carry them.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const I = require("../src");

const key = randomBytes(32);
const keys = { k1: { key } };
const now = Date.UTC(2026, 11, 5, 12, 0, 0);
const nowS = Math.floor(now / 1000);
const bnd = I.requestBinding("POST", "/internal/pic/v1/products/p/operations", Buffer.from("{}"));
const base = { iss: "central-admin-api", aud: "product-integration-core", sub: "staff-1", sid: "sess-1", auth_time: nowS - 60, mfa_at: nowS - 30, bnd };
const opts = { keys, typ: I.TYPES.HQ, issuer: "central-admin-api", audience: "product-integration-core", binding: bnd, now };
const approval = () => ({ id: randomUUID(), requester: "staff-1", approver: "staff-2", approved_at: nowS - 100, expires_at: nowS - 100 + 86400, command_digest: "sha256:" + "a".repeat(64), section: "finance" });
const payload = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

test("tokens without governance claims carry no new keys", () => {
  const token = I.signDelegation(base, { key, kid: "k1", typ: I.TYPES.HQ, now });
  assert.deepEqual(Object.keys(payload(token)).sort(), ["aud", "auth_time", "bnd", "exp", "iat", "iss", "jti", "mfa_at", "sid", "sub"]);
  const undef = I.signDelegation({ ...base, sections: undefined, approval: undefined }, { key, kid: "k1", typ: I.TYPES.HQ, now });
  assert.ok(!("sections" in payload(undef)) && !("approval" in payload(undef)));
  assert.equal(I.verifyDelegation(token, opts).sub, "staff-1");
});

test("sections and approval round-trip on HQ and product tokens", () => {
  const sections = [{ s: "finance", m: "EDIT" }, { s: "support", m: "VIEW" }];
  const a = approval();
  const claims = I.verifyDelegation(I.signDelegation({ ...base, sections, approval: a }, { key, kid: "k1", typ: I.TYPES.HQ, now }), opts);
  assert.deepEqual(claims.sections, sections);
  assert.deepEqual(claims.approval, a);
  const product = I.signDelegation({ iss: "product-integration-core", aud: "p:1", sub: "staff-1", sid: "s", auth_time: nowS - 60, bnd, product_id: "p", action: "operation.submit", sections, approval: a }, { key, kid: "k1", typ: I.TYPES.PRODUCT, now });
  const pc = I.verifyDelegation(product, { keys, typ: I.TYPES.PRODUCT, issuer: "product-integration-core", audience: "p:1", binding: bnd, now });
  assert.deepEqual(pc.approval, a);
  assert.deepEqual(pc.sections, sections);
});

test("malformed governance claims are refused at signing", () => {
  const sign = (extra) => () => I.signDelegation({ ...base, ...extra }, { key, kid: "k1", typ: I.TYPES.HQ, now });
  assert.throws(sign({ sections: {} }), /SECTIONS_INVALID/);
  assert.throws(sign({ sections: [{ s: "finance", m: "ADMIN" }] }), /SECTIONS_INVALID/);
  assert.throws(sign({ sections: [{ s: "finance", m: "VIEW", x: 1 }] }), /SECTIONS_INVALID/);
  assert.throws(sign({ sections: [{ s: "finance", m: "VIEW" }, { s: "finance", m: "EDIT" }] }), /SECTIONS_INVALID/);
  assert.throws(sign({ approval: { ...approval(), approver: "staff-1" } }), /APPROVAL_INVALID/);
  assert.throws(sign({ approval: { ...approval(), expires_at: nowS - 100 + 86401 } }), /APPROVAL_INVALID/);
  assert.throws(sign({ approval: { ...approval(), command_digest: "a".repeat(64) } }), /APPROVAL_INVALID/);
  assert.throws(sign({ approval: { ...approval(), extra: true } }), /APPROVAL_INVALID/);
  const { section, ...missing } = approval();
  assert.equal(typeof section, "string");
  assert.throws(sign({ approval: missing }), /APPROVAL_INVALID/);
});
