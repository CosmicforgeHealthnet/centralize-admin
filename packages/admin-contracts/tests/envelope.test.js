"use strict";

// Envelope truthfulness (security-critical, metric_coverage category).
// These cases exercise every branch of src/envelope.js inside the package's
// own suite, so the coverage gate does not depend on which service suites
// happen to construct envelopes.

const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src");
const E = require("../src/envelope");

const NOW = Date.parse("2026-10-02T00:00:00Z");
const PAST = "2026-10-01T23:00:00Z";
const UUID = "6f1c1c1e-6f7a-4b5f-9f3f-0d1f7f8c2b11";

test("ProtocolError: status comes from the explicit value, then the code table, then 500", () => {
  const explicit = new E.ProtocolError("UNAVAILABLE", "X", { status: 418, retryable: true, operationId: UUID });
  assert.equal(explicit.status, 418);
  assert.equal(explicit.retryable, true);
  assert.equal(explicit.operationId, UUID);
  assert.equal(explicit.message, "UNAVAILABLE:X");
  assert.equal(explicit.name, "ProtocolError");
  const tabled = new E.ProtocolError("RATE_LIMITED", "SLOW_DOWN");
  assert.equal(tabled.status, 429);
  assert.equal(tabled.retryable, false);
  assert.equal(new E.ProtocolError("NOT_A_CODE", "X").status, 500);
});

test("newCorrelationId returns a fresh UUID", () => {
  const a = E.newCorrelationId();
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.notEqual(a, E.newCorrelationId());
});

test("truthfulnessErrors flags results on errors and missing results on success", () => {
  assert.deepEqual(E.truthfulnessErrors({ error: { code: "INTERNAL", reason: "X" }, result: {} }, NOW), ["ERROR_WITH_RESULT"]);
  assert.deepEqual(E.truthfulnessErrors({ error: null, result: null }, NOW), ["RESULT_MISSING"]);
  assert.deepEqual(E.truthfulnessErrors({ error: null, result: {}, coverage: "PARTIAL", freshness: "STALE", as_of: PAST }, NOW), []);
  assert.deepEqual(
    E.truthfulnessErrors({ error: null, result: {}, as_of: "2026-10-02T00:02:00Z" }, NOW),
    ["OBSERVATION_IN_FUTURE"],
    "beyond the 60s clock-skew allowance",
  );
  assert.deepEqual(E.truthfulnessErrors({ error: null, result: {}, as_of: "2026-10-02T00:00:30Z" }, NOW), [], "within clock skew");
});

test("validateEnvelope: shape errors, product binding and a valid envelope", () => {
  const good = E.okEnvelope({ productId: "karryam", correlationId: "corr-0001", asOf: PAST, freshness: "FRESH", coverage: "COMPLETE", result: { n: 1 } }, NOW);
  assert.equal(good.correlation_id, "corr-0001");
  assert.deepEqual(E.validateEnvelope(good, { now: NOW }), { valid: true, errors: [] });
  assert.deepEqual(E.validateEnvelope(good, { now: NOW, productId: "karryam" }), { valid: true, errors: [] });
  const mismatch = E.validateEnvelope(good, { now: NOW, productId: "cfmeet" });
  assert.equal(mismatch.valid, false);
  assert.deepEqual(mismatch.errors, ["PRODUCT_MISMATCH"]);
  const bad = E.validateEnvelope({ ...good, freshness: "MAYBE" }, { now: NOW });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length > 0 && bad.errors.every((e) => e.includes("@")));
  // Defaults: now = Date.now(), no product binding.
  assert.equal(E.validateEnvelope(good).valid, true);
});

test("okEnvelope requires a result and defaults metadata to UNKNOWN", () => {
  assert.throws(() => E.okEnvelope({ productId: "karryam" }, NOW), /RESULT_MISSING/);
  assert.throws(() => E.okEnvelope({ productId: "karryam", result: null }, NOW), /RESULT_MISSING/);
  const meta = E.okEnvelope({ productId: "karryam", result: { catalog: [] } });
  assert.equal(meta.freshness, "UNKNOWN");
  assert.equal(meta.coverage, "UNKNOWN");
  assert.equal(meta.as_of, null);
  assert.equal(meta.error, null);
  assert.match(meta.correlation_id, /^[0-9a-f-]{36}$/);
  // A falsy-but-present result (0) is a real value, not a missing one.
  assert.equal(E.okEnvelope({ productId: "karryam", result: 0 }, NOW).result, 0);
});

test("errorEnvelope: known codes only, optional retryable and operation id", () => {
  assert.throws(() => E.errorEnvelope({ productId: "karryam", code: "NOPE", reason: "X" }, NOW), /unknown_error_code/);
  const minimal = E.errorEnvelope({ productId: "karryam", code: "FORBIDDEN", reason: "SCOPE_DENIED" }, NOW);
  assert.deepEqual(minimal.error, { code: "FORBIDDEN", reason: "SCOPE_DENIED" });
  assert.equal(minimal.result, null);
  const full = E.errorEnvelope({ productId: "karryam", code: "UNAVAILABLE", reason: "BRIDGE_DOWN", retryable: 1, operationId: UUID }, NOW);
  assert.deepEqual(full.error, { code: "UNAVAILABLE", reason: "BRIDGE_DOWN", retryable: true, operation_id: UUID });
  assert.equal(E.errorEnvelope({ productId: "karryam", code: "CONFLICT", reason: "STALE", retryable: false }, NOW).error.retryable, false);
  assert.throws(() => E.errorEnvelope({ productId: "not a product!", code: "INTERNAL", reason: "X" }, NOW), /invalid_envelope/);
});

test("errorFrom: ProtocolError keeps its status; anything else is an opaque retryable 500", () => {
  const known = E.errorFrom(new E.ProtocolError("RATE_LIMITED", "TOO_MANY", { retryable: true, operationId: UUID }), "karryam", "corr-0002");
  assert.equal(known.status, 429);
  assert.deepEqual(known.body.error, { code: "RATE_LIMITED", reason: "TOO_MANY", retryable: true, operation_id: UUID });
  assert.equal(known.body.correlation_id, "corr-0002");
  const unknown = E.errorFrom(new Error("db password leaked in message"), "karryam", "corr-0003");
  assert.equal(unknown.status, 500);
  assert.deepEqual(unknown.body.error, { code: "INTERNAL", reason: "INTERNAL_ERROR", retryable: true });
  assert.ok(!JSON.stringify(unknown.body).includes("password"), "internal error details never leak");
  assert.equal(C.errorFrom, E.errorFrom);
});

test("metricObservationErrors: shape, OBSERVED proof, UNAVAILABLE without value, window order", () => {
  const base = { metric_id: "synthetic.gross_value", definition_version: "1.0.0", window_start: "2026-10-01T00:00:00Z", window_end: "2026-10-02T00:00:00Z", unit: "minor_currency", currency: "NGN" };
  assert.ok(E.metricObservationErrors({ ...base, value: 1, value_state: "GUESSED", coverage: "COMPLETE", observed_at: null }).every((e) => e.includes("@")));
  assert.deepEqual(
    E.metricObservationErrors({ ...base, value: null, value_state: "OBSERVED", coverage: "NONE", observed_at: null }),
    ["OBSERVED_WITHOUT_VALUE", "OBSERVED_WITHOUT_OBSERVATION_TIME", "OBSERVED_WITHOUT_COVERAGE"],
  );
  assert.deepEqual(E.metricObservationErrors({ ...base, value: 5, value_state: "OBSERVED", coverage: "PARTIAL", observed_at: "2026-10-02T00:05:00Z" }), []);
  assert.deepEqual(E.metricObservationErrors({ ...base, value: 5, value_state: "UNAVAILABLE", coverage: "NONE", observed_at: null }), ["UNAVAILABLE_WITH_VALUE"]);
  assert.deepEqual(
    E.metricObservationErrors({ ...base, window_end: base.window_start, value: null, value_state: "UNAVAILABLE", coverage: "NONE", observed_at: null }),
    ["WINDOW_INVALID"],
  );
});
