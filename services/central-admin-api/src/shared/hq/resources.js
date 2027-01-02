"use strict";

// Typed resource registry. Each HQ record type declares its table, the action
// that reads it, how it maps onto policy dimensions and which columns may ever
// leave the service. Reads, references, search, exports, ETags and permitted
// actions all go through this one definition.

const { Prisma } = require("../../generated/admin-client");
const { plain, z } = require("./values");

const registry = new Map();
const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));

function define(type, spec) {
  if (registry.has(type)) throw new Error(`Duplicate HQ resource ${type}`);
  const model = models.get(spec.model);
  if (!model) throw new Error(`Unknown model ${spec.model}`);
  const columns = new Map(model.fields.filter((f) => f.kind === "scalar").map((f) => [f.name, f]));
  for (const f of spec.fields) if (!columns.has(f)) throw new Error(`${spec.model} has no column ${f}`);
  const resource = Object.freeze({
    type, table: model.dbName, columns, delegate: spec.model[0].toLowerCase() + spec.model.slice(1),
    status: "status", tenant: columns.has("entityId") && spec.tenant !== false, versioned: columns.has("version"),
    label: null, actions: {}, sensitive: [], history: false, search: null, aliases: {}, orderBy: null, include: undefined, extend: null, summary: null, ...spec,
    dims: { type, department: columns.has("departmentId") ? "departmentId" : undefined, unit: columns.has("unitId") ? "unitId" : undefined, ...(spec.dims || {}) },
  });
  registry.set(type, resource);
  return resource;
}

const get = (type) => {
  const resource = registry.get(type);
  if (!resource) throw new Error(`Unknown HQ resource ${type}`);
  return resource;
};
const has = (type) => registry.has(type);
const types = () => [...registry.keys()];

// Column projection limited by the covering predicate's field list.
function project(resource, row, { fields = [], omit = [] } = {}) {
  const out = { id: row.id };
  if (resource.versioned) out.version = row.version;
  if (resource.status && row[resource.status] !== undefined) out.status = row[resource.status];
  for (const name of resource.fields) {
    if (name === "id" || name === "version" || omit.includes(name)) continue;
    if (fields.length && !fields.includes(name)) continue;
    out[name] = plain(row[name]);
  }
  for (const [alias, name] of Object.entries(resource.aliases)) if (!fields.length || fields.includes(alias)) out[alias] = plain(row[name]);
  return out;
}

const SCALARS = {
  String: () => z.string(), Int: () => z.number().int(), BigInt: () => z.string(), Boolean: () => z.boolean(),
  DateTime: () => z.string(), Decimal: () => z.string(), Json: () => z.any(),
};
function schemaOf(resource) {
  const shape = { id: z.string() };
  if (resource.versioned) shape.version = z.number().int();
  if (resource.status) shape.status = z.string().nullable().optional();
  for (const name of resource.fields) {
    const column = resource.columns.get(name);
    let field = SCALARS[column.type]();
    if (column.isList) field = z.array(field);
    if (!column.isRequired || column.type === "Json") field = field.nullable();
    shape[name] = field.optional();
  }
  shape.permittedActions = z.array(z.string()).optional();
  return z.looseObject(shape);
}

module.exports = { define, get, has, types, project, schemaOf };
