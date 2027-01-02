#!/usr/bin/env node
"use strict";

// One check that the approved operation list, the code, the mounted router,
// the OpenAPI document, the reference pages and the web client all agree.
//
//   npm run hq:contract                     check; exits 1 on any difference
//   npm run hq:contract -- --write          regenerate the generated files
//   npm run hq:contract -- --learn=DIR      merge response shapes recorded by
//                                           the suites (HQ_SHAPES_DIR=DIR)

const { Prisma } = require("../../src/generated/admin-client");
const fs = require("node:fs");
const path = require("node:path");
const { operations } = require("../../src/modules/hq");
const catalogue = require("../../src/modules/hq/actions");
const { createHqRouter } = require("../../src/modules/hq/router");
const { document, yaml, loadShapes, RESPONSES } = require("../../src/modules/hq/openapi/document");
const { merge, sorted } = require("../../src/modules/hq/openapi/shapes");
const client = require("./generate-web-client");
const reference = require("./reference");

const DOCS = path.resolve(__dirname, "../../../../docs/hq");
const all = () => [...operations];
const id = (o) => `${o.method} ${o.path}`;

// Recorded runs cannot show every empty or filled field, so the columns of the
// HQ models complete them: a name that is optional in any model may be empty,
// and a field only ever seen empty takes the type its column has.
const columns = new Map();
for (const model of Prisma.dmmf.datamodel.models.filter((m) => m.name.startsWith("Hq"))) for (const f of model.fields.filter((c) => c.kind === "scalar" && !c.isList && c.type !== "Json")) {
  const was = columns.get(f.name) || { optional: false, types: new Set() };
  was.optional ||= !f.isRequired;
  was.types.add({ String: /Id$|^id$/.test(f.name) ? "uuid" : "text", DateTime: "date-time", Int: "integer", Boolean: "boolean", Decimal: "text", BigInt: "text" }[f.type]);
  columns.set(f.name, was);
}
function complete(shape) {
  if (!shape) return shape;
  for (const child of [shape.items, shape.values]) complete(child);
  for (const [name, prop] of Object.entries(shape.props || {})) {
    const column = columns.get(name);
    if (column && !prop.types.includes("json")) {
      const [type] = column.types;
      if (prop.types.every((x) => x === "null") && column.types.size === 1 && type) Object.assign(prop, ["integer", "boolean"].includes(type) ? { types: ["null", type].sort() } : { types: ["null", "string"], format: type });
      else if (column.optional && !prop.types.includes("null")) prop.types = [...prop.types, "null"].sort();
    }
    complete(prop);
  }
  return shape;
}

function learn(directory) {
  const shapes = loadShapes();
  for (const file of fs.readdirSync(directory)) for (const [key, seen] of Object.entries(JSON.parse(fs.readFileSync(path.join(directory, file), "utf8")))) {
    const was = shapes[key];
    shapes[key] = seen.binary ? { status: [200], binary: true } : { status: [...new Set([...(was?.status || []), ...seen.status])].sort(), data: merge(was?.data, seen.data) };
  }
  const known = new Map(all().map((o) => [id(o), o]));
  for (const key of Object.keys(shapes)) if (known.has(key)) complete(shapes[key].data); else delete shapes[key];
  fs.writeFileSync(RESPONSES, `${JSON.stringify(sorted(shapes), null, 1)}\n`);
}

// The routes Express really serves.
function mounted() {
  const pass = (_req, _res, next) => next();
  const router = createHqRouter({ deps: { prisma: {}, config: { cohort: [] } }, authenticate: pass, requireAuthSchema: pass });
  return router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path.replace(/:(\w+)/g, "{$1}")}`));
}

function files() {
  const doc = document();
  return new Map([
    [path.join(DOCS, "phase1.openapi.yaml"), `# GENERATED FILE - DO NOT EDIT. cd services/central-admin-api && npm run hq:contract -- --write\n${yaml(doc)}`],
    [client.OUTPUT, client.generate(doc)],
    ...Object.entries(reference.pages()).map(([name, text]) => [path.join(DOCS, name), text]),
  ]);
}

function check() {
  const problems = [];
  const expected = new Map(JSON.parse(fs.readFileSync(path.join(DOCS, "phase1-operations.json"), "utf8")).map((o) => [id(o), o]));
  const shapes = loadShapes();
  const compare = (name, list) => {
    const have = new Set(list);
    if (have.size !== list.length) problems.push(`${name}: an operation appears twice`);
    for (const key of expected.keys()) if (!have.has(key)) problems.push(`${name}: missing ${key}`);
    for (const key of have) if (!expected.has(key)) problems.push(`${name}: unexpected ${key}`);
  };
  const doc = document();
  compare("registry", all().map(id));
  compare("router", mounted());
  compare("openapi", Object.entries(doc.paths).flatMap(([route, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${route}`)));
  compare("responses", Object.keys(shapes));
  const ids = all().map((o) => o.operationId);
  if (new Set(ids).size !== ids.length) problems.push("openapi: an operationId appears twice");
  for (const op of all()) {
    const want = expected.get(id(op));
    if (!want) continue;
    if (want.action !== op.action) problems.push(`${id(op)}: needs ${op.action}, approved ${want.action}`);
    if (Boolean(want.mfa) !== op.mfa) problems.push(`${id(op)}: two-factor rule differs from the approved list`);
    if (!catalogue.has(op.action)) problems.push(`${id(op)}: unknown action ${op.action}`);
    if (!op.summary) problems.push(`${id(op)}: no summary`);
  }
  for (const [file, text] of files()) if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) problems.push(`stale: ${path.relative(path.resolve(DOCS, "../.."), file)} (run npm run hq:contract -- --write)`);
  return { ok: problems.length === 0, operations: expected.size, problems };
}

if (require.main === module) {
  const from = process.argv.find((a) => a.startsWith("--learn="));
  if (from) learn(from.slice(8));
  if (from || process.argv.includes("--write")) for (const [file, text] of files()) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  const result = check();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
module.exports = { check, mounted };
