"use strict";

// Grant issue and withdrawal. Scope rows are canonical, so equivalent grants
// collide; every change moves the person's policy epoch in the same commit.

const { hqError } = require("../../../shared/hq/request-errors");
const { digest } = require("../../../shared/hq/values");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const resources = require("../../../shared/hq/resources");
const catalogue = require("../actions");
const { INCOMPATIBLE } = require("../seed/roles");

const DAY = 86_400_000;
const MAX_TEMPORARY_MS = 30 * DAY;
const ORDER = { RESOURCE: 0, SELF: 0, ASSIGNED: 1, UNIT: 2, DEPARTMENT: 3, ENTITY: 4, GROUP: 5 };
const relationOf = (scope) => scope.relation || (scope.resourceRef ? "RESOURCE" : scope.unitId ? "UNIT" : scope.departmentId ? "DEPARTMENT" : "ENTITY");

async function checkScope(hq, scope, { field = "scope" } = {}) {
  if (scope.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "The scope must be the selected company", { field: `${field}.entityId` });
  if (scope.environment !== hq.deps.environment) throw hqError("INVALID_SCOPE", "The scope environment is not served here", { field: `${field}.environment` });
  const relation = relationOf(scope);
  if (relation === "DEPARTMENT" && !scope.departmentId) throw hqError("INVALID_SCOPE", "Name the department", { field: `${field}.departmentId` });
  if (relation === "UNIT" && !scope.unitId) throw hqError("INVALID_SCOPE", "Name the unit", { field: `${field}.unitId` });
  if (relation === "ENTITY" && (scope.departmentId || scope.unitId)) throw hqError("INVALID_SCOPE", "A company-wide scope cannot name a department", { field });
  let departmentId = scope.departmentId || null;
  if (departmentId) await hq.must("DEPARTMENT", departmentId, { where: { status: { in: ["ACTIVE", "PLANNED"] } }, field: `${field}.departmentId` });
  if (scope.unitId) {
    const unit = await hq.must("UNIT", scope.unitId, { where: { status: "ACTIVE" }, field: `${field}.unitId` });
    if (departmentId && unit.departmentId !== departmentId) throw hqError("INVALID_SCOPE", "The unit belongs to another department", { field: `${field}.unitId` });
    departmentId = unit.departmentId;
  }
  if (scope.productId) await hq.must("BUSINESS", scope.productId, { where: { kind: "PRODUCT" }, field: `${field}.productId` });
  if (scope.siteId) await hq.must("SITE", scope.siteId, { field: `${field}.siteId` });
  if (scope.resourceRef) {
    if (!resources.has(scope.resourceRef.type)) throw hqError("INVALID_SCOPE", "This reference type is not allowed here", { field: `${field}.resourceRef` });
    const row = await hq.must(scope.resourceRef.type, scope.resourceRef.id, { field: `${field}.resourceRef` });
    departmentId = departmentId || row.departmentId || null;
  }
  return { ...scope, relation, departmentId };
}

async function scopeRow(hq, scope) {
  const data = {
    departmentId: scope.departmentId || null, unitId: scope.unitId || null, productId: scope.productId || null, siteId: scope.siteId || null, market: scope.market || null, tenant: scope.tenant || null, zone: scope.zone || null, organization: scope.organization || null,
    environment: scope.environment, classification: scope.classification || null, purpose: scope.purpose, resourceType: scope.resourceRef?.type || null, resourceId: scope.resourceRef?.id || null, resourceVersion: scope.resourceRef?.version || null, relation: scope.relation,
  };
  const canonicalKey = digest(data);
  return (await hq.db.hqScope.findUnique({ where: { entityId_canonicalKey: { entityId: hq.entityId, canonicalKey } } })) || hq.create("SCOPE", { ...data, canonicalKey });
}

// True when every dimension of `inner` lies inside predicate `outer`.
async function within(hq, outer, inner) {
  if (ORDER[inner.relation] > ORDER[outer.relation]) return false;
  for (const name of ["productId", "siteId", "market", "tenant", "zone", "organization"]) if (outer[name] && outer[name] !== inner[name]) return false;
  const rank = { INTERNAL: 1, CONFIDENTIAL: 2, RESTRICTED: 3 };
  if ((rank[inner.classification] || 2) > (rank[outer.classification] || 2)) return false;
  if (outer.relation === "RESOURCE") return inner.resourceRef?.id === outer.resourceId;
  if (outer.departmentId && outer.departmentId !== inner.departmentId) return false;
  if (outer.unitId && !outer.unitIds.includes(inner.unitId)) return false;
  return true;
}
async function covering(hq, action, scope) {
  for (const p of hq.policy.predicates(action)) if (await within(hq, p, scope)) return p;
  return null;
}

const livePerson = (now) => ({ revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

async function conflicts(db, { entityId, personId, roleKey, now }) {
  const rivals = INCOMPATIBLE.filter((pair) => pair.includes(roleKey)).map((pair) => pair.find((k) => k !== roleKey));
  if (!rivals.length) return null;
  const held = await db.hqGrant.findFirst({ where: { personId, entityId, ...livePerson(now), roleVersionRef: { roleKey: { in: rivals } } }, include: { roleVersionRef: true } });
  return held?.roleVersionRef.roleKey || null;
}

async function issue(hq, { personId = null, serviceId = null, appointmentId = null, role, scope, term, purpose, reason, sourceKind, sourceRequestVersionId = null, allowedFields = [], ceiling = null }) {
  if (role.state !== "PUBLISHED") throw hqError("INVALID_SCOPE", "Only a published role version can be assigned", { field: "roleVersionId" });
  await hq.lockEntity(`grants:${personId || serviceId}`);
  const rival = personId && await conflicts(hq.db, { entityId: hq.entityId, personId, roleKey: role.roleKey, now: hq.now });
  if (rival) throw hqError("CONFLICT_OF_DUTY", "This person already holds an incompatible role");
  const row = await scopeRow(hq, scope);
  const overlap = await hq.db.hqGrant.findFirst({ where: { personId, serviceId, appointmentId, scopeId: row.id, roleVersionId: role.id, revokedAt: null, ...(term.endsAt ? { startsAt: { lt: term.endsAt } } : {}), OR: [{ expiresAt: null }, { expiresAt: { gt: term.startsAt } }] } });
  if (overlap) throw hqError("CONFLICTING_TERM", "An equivalent grant already covers this period");
  const grant = await hq.create("GRANT", { personId, serviceId, appointmentId, roleVersionId: role.id, scopeId: row.id, sourceKind, sourceRequestVersionId, purpose, reason, allowedFields, ceiling, startsAt: term.startsAt, expiresAt: term.endsAt || null });
  if (personId) {
    const privileged = role.assignable !== "SUBORDINATE";
    await hq.create("REVIEW", { kind: "GRANT", subjectGrantId: grant.id, subjectPersonId: personId, departmentId: scope.departmentId || null, dueAt: new Date(Math.max(hq.now, term.startsAt) + (privileged ? 30 : 90) * DAY) });
    await bumpEpoch(hq.db, { personIds: [personId] });
  }
  hq.emit("grant.issued", { aggregateType: "GRANT", aggregateId: grant.id, payload: { personId } });
  return grant;
}

// Ends a grant and everything that depended on it.
async function revoke(hq, grant, reason) {
  const next = await hq.save("GRANT", grant, { revokedAt: hq.now, revokedBy: hq.actor?.personId || null, revokeReason: reason });
  const people = [grant.personId];
  for (const d of await hq.db.hqDelegation.findMany({ where: { grantId: grant.id, state: "ACTIVE" } })) {
    await hq.save("DELEGATION", d, { state: "REVOKED", revokedAt: hq.now });
    people.push(d.delegateId);
  }
  for (const s of await hq.db.hqShare.findMany({ where: { sourceGrantId: grant.id, revokedAt: null } })) {
    await hq.save("SHARE", s, { revokedAt: hq.now, revokeReason: "Source authority ended" });
    people.push(s.recipientId);
  }
  for (const r of await hq.db.hqReviewItem.findMany({ where: { subjectGrantId: grant.id, state: "OPEN" } })) await hq.save("REVIEW", r, { state: "LAPSED", reason: "Grant ended" });
  await bumpEpoch(hq.db, { personIds: people });
  hq.emit("grant.revoked", { aggregateType: "GRANT", aggregateId: grant.id, aggregateVersion: next.version, payload: { personId: grant.personId } });
  return next;
}

const FORBIDDEN_IN_REQUESTS = /^(self\.|migration\.|emergency\.|service\.)/;
function assertRequestable(fields, scope, type) {
  const actions = fields.actions || [];
  for (const action of actions) if (!catalogue.has(action) || FORBIDDEN_IN_REQUESTS.test(action)) throw hqError("INVALID_SCOPE", "An unknown or non-delegable action was requested", { field: "fields.actions" });
  if (!fields.startsAt || !fields.endsAt || Date.parse(fields.endsAt) - Date.parse(fields.startsAt) > MAX_TEMPORARY_MS) throw hqError("INVALID_SCOPE", "Temporary access is limited to 30 days", { field: "fields.endsAt" });
  const ordinary = scope.resourceRef && actions.every((a) => catalogue.get(a).sensitivity === "NORMAL" && /\.(read|comment|review)$/.test(a)) && scope.classification !== "RESTRICTED";
  if (!ordinary && type.key !== "ACCESS_PRIVILEGED") throw hqError("ROUTE_UNAVAILABLE", "This access needs the privileged access route with a Security review");
  if (!scope.resourceRef && !fields.roleVersionId) throw hqError("INVALID_SCOPE", "Name one item or one published role version", { field: "targetScope.resourceRef" });
}

// The requester names the department that reviews. It must be the one that owns
// the item, or a friendly department could approve access to someone else's.
async function accessTarget(hq, request) {
  const { resourceRef: ref, classification } = request.destinationScope;
  const target = await hq.must(ref.type, ref.id, { field: "targetScope.resourceRef" });
  const spec = resources.get(ref.type);
  const ownerDepartment = spec.dims?.department === undefined && !("departmentId" in target) ? null : target[typeof spec.dims?.department === "string" ? spec.dims.department : "departmentId"] || null;
  if (ownerDepartment !== (request.destinationDepartmentId || null)) throw hqError("INVALID_SCOPE", "The item belongs to another department", { field: "targetScope.resourceRef" });
  if (ref.version && target.version !== ref.version) throw hqError("STALE_VERSION");
  if (["RESTRICTED", "PRIVILEGED"].includes(target.classification) && classification !== "RESTRICTED") throw hqError("INVALID_SCOPE", "This item needs the privileged access route", { field: "targetScope.classification" });
  return target;
}

// Exact, expiring, resource-bound access from an approved ACCESS request.
async function issueFromRequest(hq, { request, version }) {
  const fields = version.normalizedPayload.fields;
  const scope = request.destinationScope;
  const personId = request.beneficiaryId || request.requesterId;
  await hq.member(personId, { field: "beneficiaryId" });
  const term = { startsAt: new Date(fields.startsAt), endsAt: new Date(fields.endsAt) };
  if (term.endsAt <= hq.now) throw hqError("INVALID_TRANSITION", "The approved period has already ended");
  if (scope.resourceRef) {
    const target = await accessTarget(hq, request);
    const share = await hq.create("SHARE", { targetType: scope.resourceRef.type, targetId: target.id, targetVersion: scope.resourceRef.version || null, departmentId: target.departmentId || null, sharerId: request.requesterId, recipientId: personId, allowedFields: fields.fields || [], actions: fields.actions, purpose: request.purpose.slice(0, 300), requestVersionId: version.id, validFrom: term.startsAt, validTo: term.endsAt });
    await bumpEpoch(hq.db, { personIds: [personId] });
    hq.emit("share.changed", { aggregateType: "SHARE", aggregateId: share.id, payload: { personId } });
    return { type: "SHARE", id: share.id };
  }
  const role = await hq.must("ROLE", fields.roleVersionId, { field: "roleVersionId" });
  if (role.assignable === "RESERVED") throw hqError("SCOPE_DENIED");
  const grant = await issue(hq, { personId, role, scope: await checkScope(hq, scope), term, purpose: scope.purpose, reason: request.purpose, sourceKind: "REQUEST", sourceRequestVersionId: version.id, allowedFields: fields.fields || [] });
  return { type: "GRANT", id: grant.id };
}

module.exports = { checkScope, scopeRow, within, covering, issue, revoke, conflicts, assertRequestable, accessTarget, issueFromRequest, relationOf, MAX_TEMPORARY_MS, DAY };
