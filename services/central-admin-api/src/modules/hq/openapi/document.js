"use strict";

// OpenAPI 3.1 for /api/v1/hq, built from the operation registry (requests)
// and the recorded response shapes. Deterministic: no dates, no environment.

const { operations } = require("..");
const { z, t } = require("../../../shared/hq/values");
const { CODES } = require("../../../shared/hq/request-errors");
const { toSchema } = require("./shapes");
const fs = require("node:fs");
const path = require("node:path");

const RESPONSES = path.join(__dirname, "responses.json");
const loadShapes = () => (fs.existsSync(RESPONSES) ? JSON.parse(fs.readFileSync(RESPONSES, "utf8")) : {});
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => { const { $schema, ...rest } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }); return tidy(rest); };

// The format says it; the long generated patterns add nothing for a client.
function tidy(node) {
  if (Array.isArray(node)) return node.map(tidy);
  if (!node || typeof node !== "object") return node;
  const out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, tidy(v)]));
  if (["uuid", "date-time", "date"].includes(out.format)) delete out.pattern;
  return out;
}

const SHARED = { Scope: t.scope, Term: t.term, Reference: t.ref };

function document() {
  const schemas = Object.fromEntries(Object.entries(SHARED).map(([name, schema]) => [name, json(schema)]));
  const known = Object.entries(schemas).map(([name, schema]) => [JSON.stringify(schema), name]);
  const share = (node, top = true) => {
    if (Array.isArray(node)) return node.map((n) => share(n, false));
    if (!node || typeof node !== "object") return node;
    const hit = !top && known.find(([text]) => text === JSON.stringify(node));
    return hit ? ref(hit[1]) : Object.fromEntries(Object.entries(node).map(([k, v]) => [k, share(v, false)]));
  };
  schemas.Scope = share(schemas.Scope);
  schemas.Error = {
    type: "object", required: ["success", "code", "message", "retryable", "errors", "correlationId"],
    properties: { success: { const: false }, code: { type: "string", enum: Object.keys(CODES) }, message: { type: "string" }, retryable: { type: "boolean" }, correlationId: { type: "string" }, errors: { type: "array", items: { type: "object", required: ["code"], properties: { code: { type: "string" }, field: { type: "string" }, retryable: { type: "boolean" } } } } },
  };
  schemas.PageMeta = { type: "object", description: "Read the next page with ?cursor=. No total is returned, because a count would reveal hidden records.", additionalProperties: true };
  const shapes = loadShapes();
  const tags = new Map();
  const paths = {};
  for (const op of operations) {
    const tag = op.path.split("/")[1];
    tags.set(tag, true);
    const parameters = [];
    for (const [where, schema] of [["path", op.params], ["query", op.query]]) {
      const s = json(schema);
      for (const [name, value] of Object.entries(s.properties || {})) parameters.push({ name, in: where, required: where === "path" || (s.required || []).includes(name), schema: share(value, false) });
    }
    if (op.entity !== false) parameters.push({ $ref: "#/components/parameters/Entity" }, { $ref: "#/components/parameters/Assignment" });
    if (op.write) parameters.push({ $ref: "#/components/parameters/IdempotencyKey" });
    if (op.match) parameters.push({ $ref: "#/components/parameters/IfMatch" });
    const shape = shapes[`${op.method} ${op.path}`];
    const responses = {};
    for (const status of shape?.status || [200]) {
      responses[status] = shape?.binary
        ? { description: "File content", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } }
        : { description: status === 202 ? "Accepted. Follow statusUrl; the change is not applied yet" : status === 201 ? "Created" : "Success", content: { "application/json": { schema: { type: "object", required: ["success", "message"], properties: { success: { const: true }, message: { type: "string" }, data: toSchema(shape?.data), ...(op.list ? { meta: ref("PageMeta") } : {}) } } } } };
    }
    responses.default = { $ref: "#/components/responses/Error" };
    const operation = {
      operationId: op.operationId, tags: [tag], summary: op.summary,
      description: [`Requires ${op.action}.`, op.mfa ? "Needs a recent two-factor confirmation." : "", op.controlled === true ? "Opens an independent review and answers 202; an approved execution applies it." : op.controlled ? "May open an independent review and answer 202." : ""].filter(Boolean).join(" "),
      "x-hq-action": op.action, "x-hq-mfa": op.mfa, "x-hq-controlled": op.controlled === true ? "always" : op.controlled ? "conditional" : "never",
      ...(parameters.length ? { parameters } : {}),
      ...(op.hasBody ? { requestBody: { required: true, content: { "application/json": { schema: share(json(op.body)) } } } } : {}),
      responses,
    };
    (paths[op.path] ||= {})[op.method.toLowerCase()] = operation;
  }
  const header = (name, description, required, schema) => ({ name, in: "header", required, description, schema });
  return {
    openapi: "3.1.0",
    info: { title: "CosmicForge HQ API", version: "1.0.0", description: "Phase 1. Every response is limited to the caller's current authority. Hidden and absent records both answer 404. Unknown fields are refused." },
    servers: [{ url: "/api/v1/hq" }],
    security: [{ session: [] }, { bearer: [] }],
    tags: [...tags.keys()].sort().map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { session: { type: "apiKey", in: "cookie", name: "admin_session", description: "Cookie writes also need the X-CSRF-Token header" }, bearer: { type: "http", scheme: "bearer" } },
      parameters: {
        Entity: header("X-HQ-Entity", "Selects one company. It never grants access", false, { type: "string", format: "uuid" }),
        Assignment: header("X-HQ-Assignment", "Selects one appointment. It never grants access", false, { type: "string", format: "uuid" }),
        IdempotencyKey: header("Idempotency-Key", "One key per intended change. A repeat returns the first result", true, { type: "string", pattern: "^[A-Za-z0-9._:-]{16,128}$" }),
        IfMatch: header("If-Match", "The quoted version you last read", true, { type: "string", pattern: "^\"\\d{1,9}\"$" }),
      },
      responses: { Error: { description: `Error. ${Object.entries(CODES).map(([code, [status]]) => `${status} ${code}`).join(", ")}`, content: { "application/json": { schema: ref("Error") } } } },
      schemas,
    },
  };
}

// Block YAML. Every scalar is written as JSON, which YAML 1.2 accepts.
function yaml(node, indent = "") {
  const scalar = (v) => v === null || typeof v !== "object" || (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);
  const key = (k) => (/^[A-Za-z_$][\w$-]*$/.test(k) && !/^(y|n|yes|no|on|off|true|false|null)$/i.test(k) ? k : JSON.stringify(k));
  if (Array.isArray(node)) {
    if (node.every((v) => v === null || typeof v !== "object")) return `${indent}[${node.map((v) => JSON.stringify(v)).join(", ")}]\n`;
    return node.map((v) => (scalar(v) ? `${indent}- ${JSON.stringify(v)}\n` : `${indent}- ${yaml(v, `${indent}  `).trimStart()}`)).join("");
  }
  return Object.entries(node).filter(([, v]) => v !== undefined).map(([k, v]) => {
    if (scalar(v)) return `${indent}${key(k)}: ${JSON.stringify(v)}\n`;
    if (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object")) return `${indent}${key(k)}: ${yaml(v).trim()}\n`;
    return `${indent}${key(k)}:\n${yaml(v, `${indent}  `)}`;
  }).join("");
}

module.exports = { document, yaml, loadShapes, RESPONSES };
