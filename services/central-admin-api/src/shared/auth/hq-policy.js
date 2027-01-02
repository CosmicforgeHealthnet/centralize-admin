"use strict";

// HQ policy evaluation. Authority is a list of complete predicates; each comes
// from ONE grant, delegation, emergency term, share or the person's own active
// membership. A target is allowed only when a single predicate covers every
// dimension. Fragments of different grants are never combined, a dimension a
// resource does not have never counts as "all", and DENY wins.
//
// The same predicate object is compiled to a Prisma filter for reads and
// evaluated in memory for creates, so lists and commands cannot disagree.

const { hqError } = require("../hq/request-errors");

const RANK = { INTERNAL: 1, CONFIDENTIAL: 2, RESTRICTED: 3, PRIVILEGED: 3 };
const DIMENSIONS = ["productId", "siteId", "market", "tenant", "zone", "organization"];

// Rights that come with an active membership itself: own records, assigned
// work, and the person's own department directory. They end with the membership.
const SELF = ["self.context", "self.home", "self.profile", "self.leave", "self.attendance", "self.document", "self.pay", "self.access", "self.calendar", "self.view", "self.follow", "self.inbox", "self.preferences",
  "proof.add", "proof.read", "it.handle", "device.transfer", "request.read", "request.edit", "request.submit", "request.withdraw", "request.cancel", "request.close", "request.create", "request.revise", "request.appeal", "request.reopen",
  "share.read", "operation.read", "access.explain", "access.appeal", "delegate.read", "it.read", "it.open", "device.read", "schedule.read", "search.use", "export.read", "execution.read", "execution.start", "execution.check", "appointment.read", "record.read", "record.edit", "record.submit", "obligation.read", "legal.read"];
const ASSIGNED = ["work.read", "work.respond", "work.perform", "work.comment", "work.time", "proof.read", "proof.add", "decision.read", "decision.claim", "decision.vote", "decision.escalate", "meeting.read", "motion.read", "motion.vote", "schedule.read", "it.read", "it.handle", "exception.read", "exception.manage"];
const OWN_DEPARTMENT = ["dept.read", "unit.read", "staff.read", "org.read", "notice.read"];
const ENTITY_WIDE = ["notice.read", "offer.read", "type.read", "it.catalogue", "calendar.read"];
const LIMITED = { CONTRACTOR: new Set(["decision.read", "decision.claim", "decision.vote", "decision.escalate", "staff.read", "org.read", "offer.read", "self.pay", "self.leave"]), TRAINEE: new Set(["decision.read", "decision.claim", "decision.vote", "decision.escalate"]), PARTNER: new Set(["decision.read", "decision.claim", "decision.vote", "decision.escalate", "staff.read", "org.read", "self.pay", "self.leave", "self.attendance"]), STAFF: new Set() };

const inTerm = (now, start, end) => start <= now && (!end || end > now);

function evaluate(where, row) {
  return Object.entries(where).every(([key, rule]) => {
    if (key === "AND") return rule.every((w) => evaluate(w, row));
    if (key === "OR") return rule.some((w) => evaluate(w, row));
    if (key === "NOT") return !evaluate(rule, row);
    const value = row[key];
    if (rule && typeof rule === "object" && !(rule instanceof Date)) {
      if ("in" in rule) return rule.in.includes(value);
      if ("notIn" in rule) return !rule.notIn.includes(value);
      if ("has" in rule) return (value || []).includes(rule.has);
      if ("some" in rule) return (value || []).some((v) => evaluate(rule.some, v));
      if ("not" in rule) return value !== rule.not;
      const bounds = ["lt", "lte", "gt", "gte"].filter((o) => o in rule);
      if (bounds.length) return value !== null && value !== undefined && bounds.every((o) => (o === "lt" ? value < rule[o] : o === "lte" ? value <= rule[o] : o === "gt" ? value > rule[o] : value >= rule[o]));
      return value ? evaluate(rule, value) : false;
    }
    return rule === null ? value === null || value === undefined : value === rule;
  });
}

// dims: { type, department, unit, self: [fields], assigned: [fields],
//         product, site, market, ..., classification, environment }
function compile(pred, dims, personId) {
  const and = [];
  // A dimension is a column name, or a function for one held on a relation.
  const eq = (field, value) => and.push(typeof field === "function" ? field(value) : { [field]: value });
  if (pred.resourceType) {
    if (pred.resourceType !== dims.type) return null;
    eq("id", pred.resourceId);
  }
  if (pred.departmentId) {
    if (!dims.department) return null;
    eq(dims.department, pred.departmentId);
  }
  if (pred.unitId) {
    if (!dims.unit) return null;
    eq(dims.unit, { in: pred.unitIds });
  }
  for (const name of DIMENSIONS) {
    if (!pred[name]) continue;
    const field = dims[name.replace(/Id$/, "")];
    if (!field) return null;
    eq(field, pred[name]);
  }
  if (dims.entityScope && pred.relation !== "GROUP" && pred.relation !== "RESOURCE") eq(dims.entityScope, pred.entityId);
  if (dims.environment) eq(dims.environment, pred.environment);
  if (dims.classification) {
    const ceiling = RANK[pred.classification] || RANK.CONFIDENTIAL;
    and.push({ [dims.classification]: { in: (dims.classes || Object.keys(RANK)).filter((c) => RANK[c] <= ceiling) } });
  }
  if (pred.relation === "SELF" || pred.relation === "ASSIGNED") {
    const fields = (pred.relation === "SELF" ? dims.self : dims.assigned) || [];
    if (!fields.length) return null;
    and.push({ OR: fields.map((f) => (typeof f === "function" ? f(personId, pred.now) : { [f]: personId })) });
  }
  if (pred.relation === "DEPARTMENT" && !pred.departmentId) return null;
  if (pred.relation === "UNIT" && !pred.unitId) return null;
  if (pred.relation === "RESOURCE" && !pred.resourceType) return null;
  return and.length ? { AND: and } : {};
}

function conditionsHold(conditions, { now, ceilingAmount }) {
  if (!conditions) return true;
  return Object.entries(conditions).every(([operator, value]) => {
    if (operator === "hoursUtc") return now.getUTCHours() >= value[0] && now.getUTCHours() < value[1];
    if (operator === "weekdays") return value.includes(now.getUTCDay());
    if (operator === "maxAmount") return ceilingAmount === undefined || Number(ceilingAmount) <= Number(value);
    return false; // unknown operators deny
  });
}

async function descendants(db, entityId, unitIds) {
  const units = await db.hqUnit.findMany({ where: { entityId }, select: { id: true, parentId: true } });
  const children = new Map();
  for (const u of units) if (u.parentId) children.set(u.parentId, [...(children.get(u.parentId) || []), u.id]);
  return new Map(unitIds.map((root) => {
    const all = new Set([root]);
    for (const id of all) for (const child of children.get(id) || []) all.add(child);
    return [root, [...all]];
  }));
}

// Loads every live authority source for one person in one entity.
// `assignmentId`: only grants bound to that appointment (or to none) count.
// `null` evaluates each appointment separately (reviewer eligibility).
// Most people have none of these: their relations are read only when a row
// exists, which halves the statements behind an ordinary request.
async function whenAny(model, where, include) {
  return (await model.findFirst({ where, select: { id: true } })) ? model.findMany({ where, include }) : [];
}

async function loadAuthority(db, { personId, entityId, groupId, assignmentId, anyAssignment = false, member, home, now, environment, sources = null }) {
  const live = { revokedAt: null, startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  const include = {
    scopeRef: true,
    appointmentRef: { select: { id: true, state: true, startsAt: true, endsAt: true } },
    roleVersionRef: { select: { id: true, roleKey: true, revision: true, state: true, assignable: true, roleActionRoleVersionIdList: true } },
    entityRef: { select: { groupId: true } },
  };
  const grantOk = (g) => ["PUBLISHED", "RETIRED"].includes(g.roleVersionRef.state)
    && inTerm(now, g.startsAt, g.expiresAt) && !g.revokedAt
    && (!g.appointmentRef || (["ACTIVE", "SCHEDULED"].includes(g.appointmentRef.state) && inTerm(now, g.appointmentRef.startsAt, g.appointmentRef.endsAt)))
    && g.scopeRef.environment === environment
    && (g.entityId === entityId || (g.scopeRef.relation === "GROUP" && g.entityRef.groupId === groupId));
  // `sources` are the same person's rows read a moment ago in this request.
  const loaded = sources || await Promise.all([
    db.hqGrant.findMany({ where: { personId, ...live }, include }),
    whenAny(db.hqDelegation, { delegateId: personId, entityId, state: "ACTIVE", startAt: { lte: now }, endAt: { gt: now } }, { scopeRef: true, grantRef: { include } }),
    whenAny(db.hqEmergencyTerm, { requesterId: personId, entityId, state: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } }, { scopeRef: true }),
    db.hqShare.findMany({ where: { recipientId: personId, entityId, revokedAt: null, validFrom: { lte: now }, validTo: { gt: now } } }),
    db.hqSecurityCase.findFirst({ where: { entityId, state: { in: ["CONTAINED", "IN_REVIEW"] }, containmentRule: "RESTRICT_PERSON", affectedIds: { has: personId }, containmentExpiresAt: { gt: now } }, select: { id: true } }),
  ]);
  const [grants, delegations, emergencies, shares, containment] = loaded;
  const allow = [];
  const deny = [];
  const scopeFields = (s) => ({ relation: s.relation, departmentId: s.departmentId, unitId: s.unitId, productId: s.productId, siteId: s.siteId, market: s.market, tenant: s.tenant, zone: s.zone, organization: s.organization, environment: s.environment, classification: s.classification, resourceType: s.resourceType, resourceId: s.resourceId });
  const add = (list, action, base, scope, extra) => list.push({ action, now, entityId, ...base, ...scopeFields(scope), ...extra });
  for (const g of grants.filter(grantOk)) {
    if (!anyAssignment && g.appointmentId && g.appointmentId !== assignmentId) continue;
    const base = { source: "GRANT", id: g.id, grantId: g.id, roleKey: g.roleVersionRef.roleKey, rule: `${g.roleVersionRef.roleKey}@${g.roleVersionRef.revision}`, assignable: g.roleVersionRef.assignable, appointmentId: g.appointmentId, ceiling: g.ceiling };
    for (const a of g.roleVersionRef.roleActionRoleVersionIdList) {
      const fields = a.allowedFields.length && g.allowedFields.length ? a.allowedFields.filter((f) => g.allowedFields.includes(f)) : [...a.allowedFields, ...g.allowedFields];
      add(a.effect === "DENY" ? deny : allow, a.actionKey, base, g.scopeRef, { fields, conditions: a.conditions });
    }
  }
  for (const d of delegations) {
    if (!grantOk(d.grantRef) || d.scopeRef.environment !== environment) continue;
    const base = { source: "DELEGATION", id: d.id, grantId: d.grantId, roleKey: d.grantRef.roleVersionRef.roleKey, rule: `${d.grantRef.roleVersionRef.roleKey}@${d.grantRef.roleVersionRef.revision}`, representedId: d.representedId, ceiling: d.ceiling };
    for (const a of d.grantRef.roleVersionRef.roleActionRoleVersionIdList) {
      if (a.effect === "DENY") add(deny, a.actionKey, base, d.grantRef.scopeRef, { fields: [], conditions: a.conditions });
      else if (d.actionSubset.includes(a.actionKey) && !d.excludedActions.includes(a.actionKey)) add(allow, a.actionKey, base, d.scopeRef, { fields: a.allowedFields, conditions: a.conditions });
    }
  }
  for (const e of emergencies) if (e.scopeRef.environment === environment) for (const action of e.actions) add(allow, action, { source: "EMERGENCY", id: e.id, rule: "emergency" }, e.scopeRef, { fields: [] });
  for (const s of shares) for (const action of s.actions) add(allow, action, { source: "SHARE", id: s.id, rule: "share" }, { relation: "RESOURCE", environment, resourceType: s.targetType, resourceId: s.targetId, classification: "CONFIDENTIAL" }, { fields: s.allowedFields });
  if (member) {
    const limited = LIMITED[member.kind] || LIMITED.CONTRACTOR;
    const base = { source: "MEMBERSHIP", id: member.id, rule: "membership" };
    for (const [relation, actions] of [["SELF", SELF], ["ASSIGNED", ASSIGNED], ["ENTITY", ENTITY_WIDE]]) {
      for (const action of actions) if (!limited.has(action)) add(allow, action, base, { relation, environment, classification: "RESTRICTED" }, { fields: [] });
    }
    if (home?.officeRef?.departmentId) for (const action of OWN_DEPARTMENT) if (!limited.has(action)) add(allow, action, base, { relation: "DEPARTMENT", departmentId: home.officeRef.departmentId, environment }, { fields: [] });
  }
  const roots = [...new Set([...allow, ...deny].map((p) => p.unitId).filter(Boolean))];
  if (roots.length) {
    const tree = await descendants(db, entityId, roots);
    for (const p of [...allow, ...deny]) if (p.unitId) p.unitIds = tree.get(p.unitId);
  }
  const restricted = Boolean(containment);
  const usable = restricted ? allow.filter((p) => ["self.context", "self.access", "access.appeal"].includes(p.action)) : allow;
  return { allow: usable, deny, restricted, sources: loaded };
}

function createPolicy(authority, { personId, now }) {
  const of = (list, action) => list.filter((p) => p.action === action && conditionsHold(p.conditions, { now }));
  const denyWhere = (action, dims) => {
    const blocked = of(authority.deny, action).map((p) => compile(p, dims, personId)).filter(Boolean);
    return blocked.length ? { NOT: { OR: blocked } } : null;
  };
  const policy = {
    restricted: authority.restricted,
    sources: authority.sources,
    predicates: (action) => of(authority.allow, action),
    has: (action) => of(authority.allow, action).length > 0,
    actions: () => [...new Set(authority.allow.map((p) => p.action))].sort(),
    // Prisma filter for every row the action may touch; null when none.
    where(action, dims) {
      const parts = of(authority.allow, action).map((p) => compile(p, dims, personId)).filter(Boolean);
      if (!parts.length) return null;
      const scope = parts.some((p) => !Object.keys(p).length) ? {} : { OR: parts };
      const blocked = denyWhere(action, dims);
      return blocked ? { AND: [scope, blocked] } : scope;
    },
    // The single predicate that covers this row or proposed target.
    match(action, dims, row) {
      const blocked = denyWhere(action, dims);
      if (blocked && !evaluate(blocked, row)) return null;
      const matches = of(authority.allow, action).filter((p) => {
        const where = compile(p, dims, personId);
        return where && evaluate(where, row);
      });
      // Prefer the widest field projection; never merge two projections.
      return matches.sort((a, b) => (a.fields.length || 1e6) < (b.fields.length || 1e6) ? 1 : -1)[0] || null;
    },
    require(action, dims, row) {
      const found = policy.match(action, dims, row);
      if (!found) throw hqError("SCOPE_DENIED");
      return found;
    },
  };
  return policy;
}

async function policyFor(db, actor, { environment }) {
  return createPolicy(await loadAuthority(db, {
    personId: actor.personId, entityId: actor.entityId, groupId: actor.groupId, assignmentId: actor.assignment?.id || null,
    member: actor.member, home: actor.home, now: actor.now, environment,
  }), { personId: actor.personId, now: actor.now });
}

module.exports = { loadAuthority, createPolicy, policyFor, compile, evaluate, RANK, BASELINE: { SELF, ASSIGNED, OWN_DEPARTMENT, ENTITY_WIDE } };
