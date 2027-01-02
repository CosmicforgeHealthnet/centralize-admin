"use strict";

// Response shapes. The suites record the structure of every successful
// response (never its values); `npm run hq:contract -- --learn=DIR` merges
// them into responses.json, and from then on every suite checks each response
// against it, so the document describes what the API really returns.

const { Prisma } = require("../../../generated/admin-client");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const OPEN = new Set(Prisma.dmmf.datamodel.models.filter((m) => m.name.startsWith("Hq")).flatMap((m) => m.fields.filter((f) => f.type === "Json").map((f) => f.name)));
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

function infer(value, key = "") {
  if (value === null || value === undefined) return { types: ["null"] };
  if (OPEN.has(key)) return { types: ["json"] };
  if (Array.isArray(value)) return { types: ["array"], items: value.map((v) => infer(v)).reduce(merge, null) };
  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length && keys.some((k) => !/^[a-z][A-Za-z0-9]*$/.test(k))) return { types: ["map"], values: keys.map((k) => infer(value[k])).reduce(merge, null) };
    return { types: ["object"], props: sorted(Object.fromEntries(keys.map((k) => [k, infer(value[k], k)]))), required: keys.sort() };
  }
  if (typeof value === "string") return { types: ["string"], format: UUID.test(value) ? "uuid" : TIME.test(value) ? "date-time" : "text" };
  if (typeof value === "number") return { types: [Number.isInteger(value) ? "integer" : "number"] };
  return { types: [typeof value] };
}

function merge(a, b) {
  if (!a || !b) return a || b;
  const types = [...new Set([...a.types, ...b.types])].sort();
  if (types.includes("json")) return { types: ["json"] };
  if (types.includes("number")) types.splice(0, types.length, ...types.filter((t) => t !== "integer"));
  const out = { types };
  if (a.format || b.format) out.format = !a.format || !b.format || a.format === b.format ? a.format || b.format : "text";
  if (a.items || b.items) out.items = merge(a.items, b.items);
  if (a.values || b.values) out.values = merge(a.values, b.values);
  if (a.props || b.props) {
    const names = new Set([...Object.keys(a.props || {}), ...Object.keys(b.props || {})]);
    out.props = sorted(Object.fromEntries([...names].map((n) => [n, merge(a.props?.[n], b.props?.[n])])));
    out.required = !a.props || !b.props ? (a.required || b.required) : a.required.filter((k) => b.required.includes(k));
  }
  return out;
}

// First difference between a response and its documented shape, or null.
// A field seen empty so far may hold a value later; extra fields are a change.
function difference(shape, value, path = "data") {
  if (!shape) return null;
  if (value === null || value === undefined) return shape.types.includes("null") || shape.types.includes("json") ? null : `${path} is empty but documented as ${shape.types.join("|")}`;
  if (shape.types.includes("json") || shape.types.every((t) => t === "null")) return null;
  const type = Array.isArray(value) ? "array" : typeof value === "object" ? "object" : typeof value;
  const allowed = shape.types.flatMap((t) => (t === "integer" ? ["number"] : t === "map" ? ["object"] : [t]));
  if (!allowed.includes(type)) return `${path} is ${type} but documented as ${shape.types.join("|")}`;
  if (type === "array") { for (const v of value) { const d = difference(shape.items, v, `${path}[]`); if (d) return d; } return null; }
  if (type === "object" && shape.props && !shape.types.includes("map")) {
    for (const k of shape.required) if (value[k] === undefined) return `${path}.${k} is documented but missing`;
    for (const k of Object.keys(value)) { if (!shape.props[k]) return `${path}.${k} is not documented`; const d = difference(shape.props[k], value[k], `${path}.${k}`); if (d) return d; }
  }
  return null;
}

// JSON Schema 2020-12.
function toSchema(shape) {
  if (!shape) return {};
  const nullable = shape.types.includes("null");
  const kinds = shape.types.filter((t) => t !== "null");
  if (!kinds.length) return { description: "Empty in the cases exercised so far" };
  const one = (kind) => {
    if (kind === "json") return { description: "Structured detail; its content depends on the type of record" };
    if (kind === "array") return { type: "array", items: toSchema(shape.items) };
    if (kind === "map") return { type: "object", additionalProperties: toSchema(shape.values) };
    if (kind === "object") return { type: "object", properties: Object.fromEntries(Object.entries(shape.props).map(([k, v]) => [k, toSchema(v)])), ...(shape.required.length ? { required: shape.required } : {}) };
    if (kind === "string") return { type: "string", ...(shape.format !== "text" ? { format: shape.format } : {}) };
    return { type: kind };
  };
  if (kinds.includes("json")) return one("json");
  if (kinds.length === 1) {
    const schema = one(kinds[0]);
    return nullable ? { ...schema, type: [schema.type, "null"] } : schema;
  }
  return { anyOf: [...kinds.map(one), ...(nullable ? [{ type: "null" }] : [])] };
}

module.exports = { infer, merge, difference, toSchema, sorted };
