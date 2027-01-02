"use strict";

// One complete, valid request for every registered operation. It is checked
// against the operation's own schema, so a new endpoint that this file cannot
// fill in fails the suite instead of leaving the rule behind it untested.

const crypto = require("node:crypto");
const { z } = require("../../src/shared/hq/values");

const DAY = 864e5;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const uuid = () => crypto.randomUUID();
const schemaOf = (schema) => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

// A minimal value for one JSON schema.
function sample(schema, root = schema) {
  if (!schema) return "x";
  if (schema.$ref) return sample(root.$defs?.[schema.$ref.split("/").pop()], root);
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf || schema.oneOf) return sample((schema.anyOf || schema.oneOf)[0], root);
  const type = [schema.type].flat()[0];
  if (type === "object") return Object.fromEntries((schema.required || []).map((k) => [k, k === "endsAt" ? at(2) : sample(schema.properties[k], root)]));
  if (type === "array") return Array.from({ length: schema.minItems || 0 }, () => sample(schema.items, root));
  if (type === "integer" || type === "number") return Math.max(schema.minimum ?? 1, 1);
  if (type === "boolean") return true;
  if (schema.format === "uuid") return uuid();
  if (schema.format === "date-time") return at(1);
  if (schema.format === "date") return at(1).slice(0, 10);
  const known = ["NGN", "NG", "Africa/Lagos", "2026-01-01", "09:00", "1000", "a".repeat(64), "WORK", "ABC", "synthetic.value", "synthetic-value", "Synthetic value for a test"];
  const fits = (v) => (!schema.pattern || new RegExp(schema.pattern, "u").test(v)) && v.length >= (schema.minLength || 0) && v.length <= (schema.maxLength || 1e6);
  return (schema.pattern ? known : [...known].reverse()).find(fits) ?? "Synthetic value for a test";
}

// Values for rules that a JSON schema cannot express.
const WEEK = { 0: [], 1: [{ from: "09:00", to: "17:00" }], 2: [], 3: [], 4: [], 5: [], 6: [] };
const BODIES = {
  "POST /request-types": () => ({ form: { fields: { topic: { kind: "label", required: true } } } }),
  "POST /service-identities": () => ({ credentialRef: "vault:synthetic/reference" }),
  "POST /service-identities/{id}/rotate": () => ({ newCredentialRef: "vault:synthetic/next" }),
  "POST /entities": () => ({ zone: "Africa/Lagos" }),
  "POST /ownerships": () => ({ percentage: "25" }),
  "POST /sites": () => ({ zone: "Africa/Lagos" }),
  "POST /bodies/{id}/seats": () => ({ weight: "1" }),
  "POST /shares": () => ({ fields: ["title"] }),
  "POST /schedules": () => ({ zone: "Africa/Lagos" }),
  "PUT /me/preferences": () => ({ locale: "en", zone: "Africa/Lagos" }),
  "POST /accounts/{id}/revoke": () => ({ all: true }),
  "POST /calendars": () => ({ zone: "Africa/Lagos", weekdayPeriods: WEEK }),
  "POST /exports": () => ({ fields: ["title"] }),
};
const QUERIES = {
  "GET /ownerships": ({ entity = uuid() }) => ({ entityId: entity }),
  "GET /history": ({ entity = uuid() }) => ({ targetType: "ENTITY", targetId: entity }),
  "GET /me/calendar": () => ({ zone: "Africa/Lagos" }),
  "GET /departments/{id}/workload": () => ({ from: at(-1), to: at(1) }),
};

const HEADERS = {
  "GET /evidence/{id}/content": () => ({ "x-hq-download-ticket": "T".repeat(43) }),
};

const fill = (op, ids = {}) => op.path.replace(/\{(\w+)\}/g, (_, k) => ids[k] || (k === "type" ? "WORK" : uuid()));

// { method, path, body, headers } that passes every check before authority.
function validRequest(op, ids = {}) {
  const shape = schemaOf(op.query);
  const query = { ...Object.fromEntries((shape.required || []).map((k) => [k, k === "from" ? at(-1) : sample(shape.properties[k], shape)])), ...QUERIES[op.id]?.(ids) };
  const text = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]));
  const body = op.hasBody ? { ...sample(schemaOf(op.body)), ...BODIES[op.id]?.() } : undefined;
  for (const [part, schema, value] of [["query", op.query, text], ...(op.hasBody ? [["body", op.body, body]] : [])]) {
    const result = schema.safeParse(value);
    if (!result.success) throw new Error(`tests/hq/requests.js needs a valid ${part} for ${op.id}: ${JSON.stringify(result.error.issues.slice(0, 3))}`);
  }
  const search = new URLSearchParams(text).toString();
  return { method: op.method, path: `${fill(op, ids)}${search ? `?${search}` : ""}`, body, headers: HEADERS[op.id]?.() || {} };
}

module.exports = { validRequest, sample, schemaOf, fill, at };
