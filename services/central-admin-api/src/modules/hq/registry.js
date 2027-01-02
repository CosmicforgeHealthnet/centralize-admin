"use strict";

// Operation registry: one declaration per method and path. The Express
// router, the OpenAPI document, the action catalogue and the authorization
// register are all produced from it.

const { t, z } = require("../../shared/hq/values");

const operations = [];
const byKey = new Map();
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const paging = { cursor: z.string().min(10).max(2000).optional(), limit: z.coerce.number().int().min(1).max(100).optional() };

function paramSchema(path) {
  const shape = {};
  for (const [, name] of path.matchAll(/\{(\w+)\}/g)) shape[name] = name === "type" ? z.string().regex(/^[A-Z][A-Z_]{1,31}$/) : t.id;
  return z.strictObject(shape);
}

function operationId(method, path) {
  const words = path.replace(/[{}]/g, "").split(/[/-]/).filter(Boolean);
  const named = path.split("/").filter(Boolean).map((part) => (part.startsWith("{") ? `By_${part.slice(1, -1)}` : part)).join("_").split(/[-_]/).filter(Boolean);
  return words.length ? method.toLowerCase() + named.map((w) => w[0].toUpperCase() + w.slice(1)).join("") : method.toLowerCase();
}

/**
 * spec: { action, mfa, summary, query, body, params, list, resource, subject,
 *         match, controlled, check, run, out, auditRead, entity }
 * controlled: true (or a predicate) opens an independent review instead of
 * running; the approved execution later calls the same `run`.
 */
function op(method, path, action, spec) {
  const id = `${method} ${path}`;
  if (byKey.has(id)) throw new Error(`Duplicate HQ operation ${id}`);
  const write = WRITES.has(method);
  const operation = Object.freeze({
    id, method, path, action, write, mfa: false, subject: true, entity: true, list: false, ...spec,
    operationId: operationId(method, path),
    params: spec.params || paramSchema(path),
    query: z.strictObject({ ...(spec.query || {}), ...(spec.list ? paging : {}) }),
    body: write ? (spec.body ? (spec.body instanceof z.ZodType ? spec.body : z.strictObject(spec.body)) : z.strictObject({})) : null,
    hasBody: write && method !== "DELETE",
    match: write && path.includes("{id}") && spec.match !== false,
  });
  operations.push(operation);
  byKey.set(id, operation);
  return operation;
}

module.exports = { op, operations, find: (id) => byKey.get(id), t, z };
