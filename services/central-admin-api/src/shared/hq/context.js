"use strict";

// Request-scoped unit of work. Reads and commands use the same object; inside
// a mutation `db` is the transaction, and every save records the diff that
// goes into the immutable audit entry.

const crypto = require("node:crypto");
const resources = require("./resources");
const { hqError, notFound } = require("./request-errors");
const { plain } = require("./values");
const { eventRow } = require("./event-contracts");
const { encodeCursor, decodeCursor } = require("./pagination");

const merge = (...wheres) => ({ AND: wheres.filter((w) => w && Object.keys(w).length) });

// Accounts are a legacy table with text ids; every HQ table uses uuid.
const lockSql = (resource) => `SELECT 1 FROM "${resource.table}" WHERE "id" = $1${resource.model.startsWith("Hq") ? "::uuid" : ""} FOR UPDATE`;

class HqContext {
  constructor({ db, op, actor, policy, now, correlationId, deps, approved = null, system = false }) {
    Object.assign(this, { db, op, actor, policy, now, correlationId, deps, approved, system });
    this.events = [];
    this.diff = {};
    this.used = null;
    this.subject = null;
    this.after = [];
  }

  // Same transaction, events and audit diff under another operation.
  as(op, approved) {
    const child = new HqContext({ ...this, op, approved });
    child.events = this.events;
    child.diff = this.diff;
    child.after = this.after;
    child.request = this.request;
    return child;
  }

  // Accepts durable background work and returns its 202 body.
  async accept(kind, { type, id, effectRef, departmentId, event, payload = {}, nextAt }) {
    const operation = await this.create("OPERATION", { kind, requestedBy: this.me, departmentId: departmentId || null, aggregateType: type, aggregateId: String(id), effectRef });
    this.emit(event, { aggregateType: type, aggregateId: id, payload: { ...payload, operationId: operation.id }, nextAt });
    return { operationId: operation.id, statusUrl: `/api/v1/hq/operations/${operation.id}` };
  }

  get entityId() { return this.actor.entityId; }
  get me() { return this.actor.personId; }

  tenant(resource) { return { ...(resource.tenant ? { entityId: this.entityId } : {}), ...(resource.scopeWhere ? resource.scopeWhere(this) : {}) }; }

  // Scoped filter for a type, or null when the actor has no right at all.
  where(type, action) {
    const resource = resources.get(type);
    const scope = this.policy.where(action || resource.readAction, resource.dims);
    return scope === null ? null : merge(this.tenant(resource), scope);
  }

  // Checks a proposed target (no stored row yet) against one predicate.
  require(action, target, type = target.type) {
    const resource = resources.has(type) ? resources.get(type) : { dims: { type, department: "departmentId", unit: "unitId", self: ["ownerId"], assigned: ["ownerId"], product: "productId", site: "siteId" } };
    this.used = this.policy.require(action, resource.dims, { classification: "INTERNAL", environment: this.deps.environment, ...target });
    return this.used;
  }

  async raw(type, id, { include, lock = false } = {}) {
    const resource = resources.get(type);
    if (lock) await this.db.$queryRawUnsafe(lockSql(resource), id);
    return this.db[resource.delegate].findFirst({ where: merge({ id }, this.tenant(resource)), include });
  }

  // Loads one row the actor may use for `action`. Hidden and absent rows are
  // the same 404; a row the actor may read but not act on is a 403.
  async load(type, id, { action, lock = false, include } = {}) {
    const resource = resources.get(type);
    const wanted = action || resource.readAction;
    if (lock) await this.db.$queryRawUnsafe(lockSql(resource), id);
    const scope = this.where(type, wanted);
    const row = scope && await this.db[resource.delegate].findFirst({ where: merge({ id }, scope), include: include || resource.include });
    if (row) {
      this.used = this.policy.match(wanted, resource.dims, row) || this.used;
      return row;
    }
    if (wanted !== resource.readAction) {
      const readable = this.where(type);
      if (readable && await this.db[resource.delegate].findFirst({ where: merge({ id }, readable), select: { id: true } })) throw hqError("SCOPE_DENIED");
    }
    throw notFound();
  }

  // Resolves a typed reference to a row the actor can read.
  async ref(ref, { types: allowed, action, lock } = {}) {
    if (!resources.has(ref.type) || (allowed && !allowed.includes(ref.type))) throw hqError("INVALID_SCOPE", "This reference type is not allowed here");
    const row = await this.load(ref.type, ref.id, { action, lock });
    if (ref.version && row.version && ref.version !== row.version) throw hqError("STALE_VERSION");
    return row;
  }

  // Existence inside the entity for server-side relationships (not disclosed).
  async must(type, id, { where = {}, field } = {}) {
    const resource = resources.get(type);
    const row = await this.db[resource.delegate].findFirst({ where: merge({ id }, this.tenant(resource), where) });
    if (!row) throw hqError("INVALID_SCOPE", "A referenced item is not available in this company", { field });
    return row;
  }

  async member(personId, { field = "personId", at = this.now } = {}) {
    const member = await this.db.hqEntityMember.findFirst({ where: { entityId: this.entityId, personId, state: "ACTIVE", startAt: { lte: at }, OR: [{ endAt: null }, { endAt: { gt: at } }], personRef: { status: "ACTIVE" } }, include: { personRef: true } });
    if (!member) throw hqError("INVALID_SCOPE", "This person is not an active member of this company", { field });
    return member;
  }

  note(action, fields) { this.diff[action] = fields; }

  async create(type, data, { validFrom, reason = "Created", changeId } = {}) {
    const resource = resources.get(type);
    const base = { ...data };
    if (resource.tenant && !base.entityId) base.entityId = this.entityId;
    for (const name of ["createdBy", "updatedBy"]) if (resource.columns.has(name)) base[name] = this.actor?.personId || null;
    if (resource.columns.has("actorId") && base.actorId === undefined) base.actorId = this.actor?.personId || null;
    const row = await this.db[resource.delegate].create({ data: base });
    this.diff[`${type}:${row.id}`] = { created: Object.keys(data).sort() };
    if (resource.history) await this.revise(resource, row, { validFrom, reason, changeId });
    return row;
  }

  // Conditional update on the version that was authorized and locked.
  async save(type, row, data, { validFrom, reason = "Updated", changeId } = {}) {
    const resource = resources.get(type);
    const changed = Object.keys(data).filter((k) => data[k] !== undefined);
    const { count } = await this.db[resource.delegate].updateMany({
      where: { id: row.id, ...(resource.versioned ? { version: row.version } : {}) },
      data: { ...data, ...(resource.versioned ? { version: { increment: 1 } } : {}), ...(resource.columns.has("updatedBy") ? { updatedBy: this.actor?.personId || null } : {}) },
    });
    if (count !== 1) throw hqError("STALE_VERSION");
    const next = await this.db[resource.delegate].findUnique({ where: { id: row.id } });
    this.diff[`${type}:${row.id}`] = { changed: changed.sort(), ...(data[resource.status] ? { from: row[resource.status], to: data[resource.status] } : {}) };
    if (resource.history) await this.revise(resource, next, { validFrom, reason, changeId });
    return next;
  }

  async revise(resource, row, { validFrom, reason, changeId }) {
    await this.db.hqRevision.create({ data: {
      entityId: row.entityId || (resource.type === "ENTITY" ? row.id : this.entityId), resourceType: resource.type, resourceId: row.id, revision: row.version,
      validFrom: validFrom || this.now, snapshot: resources.project(resource, row), reason, changeId: changeId || null, departmentId: row.departmentId || null, actorId: this.actor?.personId || null,
    } });
  }

  emit(type, details) { this.events.push(eventRow(this, type, details)); }

  lockEntity(scope = "graph", id = this.entityId) {
    return this.db.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text", `hq:${scope}:${id}`);
  }

  permitted(resource, row) {
    return Object.entries(resource.actions).filter(([action, states]) => (states === true || states.includes(row[resource.status])) && this.policy.match(action.split("#")[0], resource.dims, row)).map(([a]) => a.split("#")[0]);
  }

  // Authorized public shape of one row.
  async present(type, row, { detail = true, action } = {}) {
    const resource = resources.get(type);
    const covering = this.policy.match(action || resource.readAction, resource.dims, row);
    const limits = covering?.fields || [];
    const out = covering ? resources.project(resource, row, { fields: limits }) : { id: row.id, version: row.version, status: row[resource.status] ?? null };
    if (!covering) return { ...out, permittedActions: [] };
    if (!limits.length && resource.extend && detail) Object.assign(out, plain(await resource.extend(row, this)));
    if (detail) out.permittedActions = [...new Set(this.permitted(resource, row))];
    return out;
  }

  async detail(type, id, options = {}) {
    const row = await this.load(type, id, options);
    return this.present(type, row, options);
  }

  async asOf(type, id, at) {
    const row = await this.load(type, id);
    if (!at) return this.present(type, row);
    const revision = await this.db.hqRevision.findFirst({ where: { entityId: this.entityId, resourceType: type, resourceId: id, validFrom: { lte: at } }, orderBy: [{ validFrom: "desc" }, { revision: "desc" }] });
    if (!revision) throw notFound();
    const limits = this.policy.match(resources.get(type).readAction, resources.get(type).dims, row)?.fields || [];
    const snapshot = revision.snapshot;
    return { ...(limits.length ? Object.fromEntries(Object.entries(snapshot).filter(([k]) => ["id", "version", "status", ...limits].includes(k))) : snapshot), asOf: at.toISOString(), permittedActions: [] };
  }

  // Bounded, scoped, cursor-paged list. `query` already holds typed filters.
  async list(type, { where = {}, query = {}, action, sort = null, prepare = null, map = null, asOf = null, include } = {}) {
    const resource = resources.get(type);
    const scope = this.where(type, action);
    const limit = query.limit || 25;
    const meta = { asOf: (asOf || this.now).toISOString(), coverage: "COMPLETE", nextCursor: null };
    if (!scope) return { items: [], meta };
    const order = sort || resource.orderBy || (resource.columns.has("updatedAt") ? { field: "updatedAt", dir: "desc" } : resource.columns.has("recordedAt") ? { field: "recordedAt", dir: "desc" } : { field: "createdAt", dir: "desc" });
    const { cursor, limit: _limit, ...filters } = query;
    const binding = { actor: this.actor, route: this.op.id, filters: plain(filters), sort: order };
    let after = {};
    if (cursor) {
      const [value, id] = decodeCursor(binding, cursor, { now: this.now.getTime(), env: this.deps.env });
      const typed = resource.columns.get(order.field).type === "DateTime" ? new Date(value) : value;
      const op = order.dir === "desc" ? "lt" : "gt";
      after = { OR: [{ [order.field]: { [op]: typed } }, { [order.field]: typed, id: { [op]: id } }] };
    }
    if (asOf && resource.history) {
      const ids = await this.db.$queryRawUnsafe(`SELECT DISTINCT "resource_id"::text AS id FROM "hq_revisions" WHERE "entity_id" = $1::uuid AND "resource_type" = $2 AND "valid_from" <= $3`, this.entityId, type, asOf);
      where = merge(where, { id: { in: ids.map((r) => r.id) } });
    }
    const rows = await this.db[resource.delegate].findMany({ where: merge(scope, where, after), orderBy: [{ [order.field]: order.dir }, { id: order.dir }], take: limit + 1, include: include || resource.include });
    const page = rows.slice(0, limit);
    if (rows.length > limit) {
      const last = page[page.length - 1];
      const value = last[order.field];
      meta.nextCursor = encodeCursor(binding, [value instanceof Date ? value.toISOString() : value, last.id], { now: this.now.getTime(), env: this.deps.env });
    }
    // `prepare` loads everything the page needs at once; `map` then only looks up.
    const known = prepare && page.length ? await prepare(page) : undefined;
    let items;
    if (asOf && resource.history) items = (await Promise.all(page.map((row) => this.asOf(type, row.id, asOf))));
    else items = await Promise.all(page.map(async (row) => ({ ...(await this.present(type, row, { detail: false, action })), ...(map ? plain(await map(row, known)) : {}) })));
    return { items, meta };
  }
}

const newId = () => crypto.randomUUID();

module.exports = { HqContext, merge, newId };
