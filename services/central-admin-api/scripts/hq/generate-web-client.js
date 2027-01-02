"use strict";

// apps/central-admin-web/src/lib/generated/hq-api.ts: types and the operation
// table for HQ, from the OpenAPI document. Types only; no page uses it yet.

const path = require("node:path");
const { toType } = require("../mail/generate-web-client");

const OUTPUT = path.resolve(__dirname, "../../../../apps/central-admin-web/src/lib/generated/hq-api.ts");
const q = JSON.stringify;
const named = (ref) => `Hq${ref}`;
const type = (schema, indent) => toType(rename(schema), indent);
function rename(node) {
  if (Array.isArray(node)) return node.map(rename);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === "$ref" ? `#/${named(v.split("/").pop())}` : rename(v)]));
}

function generate(doc) {
  const out = ["// GENERATED FILE - DO NOT EDIT.", "// Source: docs/hq/phase1.openapi.yaml (operation registry of central-admin-api).", "// Regenerate: cd services/central-admin-api && npm run hq:contract -- --write", "/* eslint-disable */", "", `export const HQ_API_VERSION = ${q(doc.info.version)};`, `export const HQ_API_BASE = ${q(doc.servers[0].url)};`, ""];
  for (const [name, schema] of Object.entries(doc.components.schemas)) out.push(`export type ${named(name)} = ${type(schema)};`, "");
  const operations = [];
  for (const [route, methods] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(methods)) {
    const inputs = (op.parameters || []).filter((p) => p.in === "query");
    const success = Object.entries(op.responses).filter(([status]) => status !== "default");
    const content = success[0][1].content["application/json"];
    operations.push({
      id: op.operationId, method: method.toUpperCase(), route, op,
      query: inputs.length ? `{ ${inputs.map((p) => `${p.name}${p.required ? "" : "?"}: ${type(p.schema)};`).join(" ")} }` : null,
      body: op.requestBody ? type(op.requestBody.content["application/json"].schema, "  ") : null,
      data: content ? type(content.schema.properties.data, "  ") : "Blob",
    });
  }
  operations.sort((a, b) => (a.id < b.id ? -1 : 1));
  out.push("export const HQ_OPERATIONS = {");
  for (const { id, method, route, op } of operations) out.push(`  ${id}: { method: ${q(method)}, path: ${q(route)}, action: ${q(op["x-hq-action"])}, mfa: ${op["x-hq-mfa"]} },`);
  out.push("} as const;", "", "export type HqOperationId = keyof typeof HQ_OPERATIONS;", "");
  for (const [name, field] of [["HqQueries", "query"], ["HqRequestBodies", "body"], ["HqResponses", "data"]]) {
    out.push(`export interface ${name} {`);
    for (const o of operations) if (o[field]) out.push(`  ${o.id}: ${o[field]};`);
    out.push("}", "");
  }
  return out.join("\n");
}

module.exports = { generate, OUTPUT };
