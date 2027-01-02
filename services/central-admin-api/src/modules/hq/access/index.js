"use strict";

// W04: roles, grants, delegation, privileged review, emergency terms and
// service identities.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError } = require("../../../shared/hq/request-errors");
const { bumpEpoch, appointmentsOf } = require("../../../shared/auth/hq-actor");
const catalogue = require("../actions");
const grants = require("./grants");
const approvals = require("../requests/approvals");
const { requireStaff } = require("../people");

const subject = [(p) => ({ personId: p })];
resources.define("ROLE", { model: "HqRoleVersion", status: "state", readAction: "role.read", label: "name", fields: ["roleKey", "revision", "name", "scopeClass", "departmentId", "assignable", "exclusions", "rationale", "effectiveAt", "updatedAt"], dims: { department: undefined, unit: undefined }, actions: { "role.design": true, "role.publish": ["DRAFT", "IN_REVIEW"] },
  extend: async (row, hq) => ({ actions: (await hq.db.hqRoleAction.findMany({ where: { roleVersionId: row.id }, orderBy: { actionKey: "asc" } })).map((a) => ({ action: a.actionKey, effect: a.effect, fields: a.allowedFields })) }) });
resources.define("SCOPE", { model: "HqScope", status: null, readAction: "grant.read", fields: ["relation", "departmentId", "unitId", "productId", "siteId", "market", "tenant", "zone", "organization", "environment", "classification", "purpose", "resourceType", "resourceId"] });
const viaScope = { scopeRef: { select: { departmentId: true, unitId: true, relation: true, environment: true, purpose: true, resourceType: true, resourceId: true, productId: true, siteId: true, market: true } }, roleVersionRef: { select: { roleKey: true, revision: true, name: true, assignable: true } } };
const stateOf = (row, now) => (row.revokedAt ? "REVOKED" : row.startsAt > now ? "SCHEDULED" : row.expiresAt && row.expiresAt <= now ? "EXPIRED" : "ACTIVE");
// A grant's department is its scope's department.
const scopeDim = (field) => (value) => ({ scopeRef: { [field]: value } });
resources.define("GRANT", { model: "HqGrant", status: null, readAction: "grant.read", include: viaScope, dims: { self: subject, department: scopeDim("departmentId"), unit: scopeDim("unitId") }, fields: ["personId", "serviceId", "appointmentId", "roleVersionId", "scopeId", "sourceKind", "sourceRequestVersionId", "purpose", "reason", "allowedFields", "startsAt", "expiresAt", "revokedAt", "updatedAt"], actions: { "grant.revoke": true },
  extend: async (row, hq) => ({ state: stateOf(row, hq.now), role: row.roleVersionRef, scope: row.scopeRef }) });
resources.define("DELEGATION", { model: "HqDelegation", status: "state", readAction: "delegate.read", include: { scopeRef: { select: { departmentId: true, unitId: true } } }, dims: { self: ["delegateId", "representedId"], department: scopeDim("departmentId"), unit: scopeDim("unitId") }, fields: ["grantId", "delegateId", "representedId", "actionSubset", "excludedActions", "startAt", "endAt", "reason", "revokedAt", "updatedAt"], actions: { "delegate.revoke": ["ACTIVE"] } });
resources.define("REVIEW", { model: "HqReviewItem", status: "state", readAction: "review.read", dims: { self: ["reviewerId"] }, fields: ["kind", "subjectGrantId", "emergencyId", "subjectPersonId", "departmentId", "reviewerId", "cycle", "dueAt", "outcome", "reason", "decidedAt", "nextDueAt", "updatedAt"], actions: { "review.decide": ["OPEN", "REFERRED"] } });
resources.define("EMERGENCY", { model: "HqEmergencyTerm", status: "state", readAction: "review.read", include: { scopeRef: { select: { departmentId: true } } }, dims: { self: ["requesterId"], department: scopeDim("departmentId") }, fields: ["incidentId", "requesterId", "reviewerId", "actions", "purpose", "startsAt", "endsAt", "requestedMinutes", "reviewDue", "decisionReason", "endReason", "updatedAt"], actions: { "emergency.decide": ["REQUESTED"], "emergency.end": ["ACTIVE"] } });
resources.define("SERVICE_IDENTITY", { model: "HqServiceIdentity", status: "state", readAction: "service.read", label: "name", fields: ["name", "ownerId", "purpose", "audience", "allowedActions", "expiresAt", "disabledReason", "lastRotatedAt", "updatedAt"], actions: { "service.manage": ["ACTIVE", "PENDING"] } });

// --- Catalogue and roles -----------------------------------------------------
op("GET", "/actions", "role.catalogue", { summary: "Delegable action descriptors", query: { module: t.label(40).optional(), resourceType: t.label(40).optional() },
  run: async (hq, { query }) => ({ data: { items: catalogue.all().filter((a) => (!query.module || a.key.startsWith(`${query.module}.`)) && (!query.resourceType || a.resourceType === query.resourceType)).map((a) => ({ key: a.key, resourceType: a.resourceType, sensitivity: a.sensitivity, mfaMode: a.mfaMode, delegable: a.delegable, scopeRequirements: a.scopeRequirements })) }, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: null } }) });
op("GET", "/roles", "role.read", { summary: "List role templates", list: true, query: { published: t.flag.optional(), departmentId: t.id.optional() },
  run: (hq, { query }) => hq.list("ROLE", { query, where: { ...(query.published !== undefined || !hq.policy.has("role.design") ? { state: query.published === false ? { not: "PUBLISHED" } : "PUBLISHED" } : {}), ...(query.departmentId ? { OR: [{ departmentId: null }, { departmentId: query.departmentId }] } : {}) } }) });

const roleAction = z.strictObject({ action: t.key, effect: z.enum(["ALLOW", "DENY"]).optional(), fields: z.array(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/)).max(50).optional(), conditions: z.strictObject({ hoursUtc: z.tuple([t.int(0, 23), t.int(1, 24)]).optional(), weekdays: z.array(t.int(0, 6)).max(7).optional(), maxAmount: t.money.optional() }).optional() });
async function draftRole(hq, { roleKey, name, scopeClass, actions, exclusions, rationale, departmentId = null }) {
  for (const a of [...actions.map((x) => x.action), ...exclusions]) if (!catalogue.has(a)) throw hqError("INVALID_INPUT", "A role uses an unknown action", { field: "actions" });
  if (actions.some((a) => a.action.startsWith("self."))) throw hqError("INVALID_SCOPE", "Self-service rights cannot be granted through a role", { field: "actions" });
  const last = await hq.db.hqRoleVersion.findFirst({ where: { entityId: hq.entityId, roleKey }, orderBy: { revision: "desc" } });
  if (last?.assignable === "RESERVED") throw hqError("SCOPE_DENIED", "This role is reserved");
  const delegable = actions.every((a) => catalogue.get(a.action).delegable) && ["UNIT", "ASSIGNED"].includes(scopeClass);
  const row = await hq.create("ROLE", { roleKey, revision: (last?.revision || 0) + 1, name, scopeClass, departmentId, assignable: delegable ? "SUBORDINATE" : "CONTROLLED", exclusions, rationale: rationale || null, authorId: hq.me });
  await hq.db.hqRoleAction.createMany({ data: [...actions.filter((a) => !exclusions.includes(a.action)).map((a) => ({ roleVersionId: row.id, actionKey: a.action, effect: a.effect || "ALLOW", allowedFields: a.fields || [], conditions: a.conditions })), ...exclusions.map((a) => ({ roleVersionId: row.id, actionKey: a, effect: "DENY" }))] });
  return row;
}
op("POST", "/roles", "role.design", { mfa: true, summary: "Draft a role", body: { roleKey: t.code, displayName: t.name, scopeClass: z.enum(["ASSIGNED", "UNIT", "DEPARTMENT", "ENTITY"]), actions: z.array(roleAction).min(1).max(50), exclusions: z.array(t.key).max(50) },
  async run(hq, { body }) {
    hq.require("role.design", { type: "ROLE" });
    if (await hq.db.hqRoleVersion.findFirst({ where: { entityId: hq.entityId, roleKey: body.roleKey } })) throw hqError("CONFLICTING_TERM", "This role exists. Create a new version instead");
    const row = await draftRole(hq, { roleKey: body.roleKey, name: body.displayName, scopeClass: body.scopeClass, actions: body.actions, exclusions: body.exclusions });
    return { type: "ROLE", id: row.id, created: true };
  } });
op("POST", "/roles/{id}/versions", "role.design", { mfa: true, summary: "Draft a new immutable version", resource: "ROLE", body: { baseRevision: t.int(1, 1e6), additions: z.array(roleAction).max(50), removals: z.array(t.key).max(50), fields: z.record(t.key, z.array(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/)).max(50)).optional(), rationale: t.reason },
  async run(hq, { body }, row) {
    const base = await hq.db.hqRoleVersion.findFirst({ where: { entityId: hq.entityId, roleKey: row.roleKey, revision: body.baseRevision }, include: { roleActionRoleVersionIdList: true } });
    if (!base) throw hqError("INVALID_SCOPE", "That base revision does not exist", { field: "baseRevision" });
    const kept = base.roleActionRoleVersionIdList.filter((a) => a.effect === "ALLOW" && !body.removals.includes(a.actionKey) && !body.additions.some((n) => n.action === a.actionKey)).map((a) => ({ action: a.actionKey, effect: a.effect, fields: body.fields?.[a.actionKey] || a.allowedFields, conditions: a.conditions || undefined }));
    const next = await draftRole(hq, { roleKey: row.roleKey, name: base.name, scopeClass: base.scopeClass, departmentId: base.departmentId, actions: [...kept, ...body.additions], exclusions: base.exclusions, rationale: body.rationale });
    return { type: "ROLE", id: next.id, http: 201, created: true };
  } });
op("POST", "/roles/{id}/publish", "role.publish", { mfa: true, summary: "Publish a reviewed role version", resource: "ROLE", body: { revision: t.int(1, 1e6), approvalRef: t.id },
  async run(hq, { body }, row) {
    if (row.state !== "DRAFT" || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, body.approvalRef, { row });
    await hq.save("ROLE", row, { state: "PUBLISHED", approvalRef: body.approvalRef, effectiveAt: hq.now });
    // Earlier versions stay valid for existing holders; nobody is upgraded.
    for (const old of await hq.db.hqRoleVersion.findMany({ where: { entityId: hq.entityId, roleKey: row.roleKey, state: "PUBLISHED", id: { not: row.id } } })) await hq.save("ROLE", old, { state: "RETIRED" });
    hq.emit("role.published", { aggregateType: "ROLE", aggregateId: row.id, aggregateVersion: row.version + 1 });
    return { type: "ROLE", id: row.id, extra: { existingHoldersChanged: 0 } };
  } });

// --- Grants --------------------------------------------------------------------
op("GET", "/grants", "grant.read", { summary: "List redacted rights", list: true, query: { personId: t.id.optional(), roleId: t.id.optional(), status: z.enum(["ACTIVE", "SCHEDULED", "EXPIRED", "REVOKED"]).optional(), expiresBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("GRANT", { query, where: { ...(query.personId ? { personId: query.personId } : {}), ...(query.roleId ? { roleVersionId: query.roleId } : {}), ...(query.expiresBefore ? { expiresAt: { lt: query.expiresBefore } } : {}), ...({ ACTIVE: { revokedAt: null, startsAt: { lte: hq.now }, OR: [{ expiresAt: null }, { expiresAt: { gt: hq.now } }] }, SCHEDULED: { revokedAt: null, startsAt: { gt: hq.now } }, EXPIRED: { revokedAt: null, expiresAt: { lte: hq.now } }, REVOKED: { revokedAt: { not: null } } }[query.status] || {}) }, map: (row) => ({ state: stateOf(row, hq.now), role: row.roleVersionRef, scope: row.scopeRef }) }) });

const grantBody = { subjectId: t.id, roleVersionId: t.id, scope: t.scope, term: t.term, purpose: t.text(300, 3), decisionRef: t.id.optional(), appointmentId: t.id.optional() };
// Direct allocation: subordinate template, inside the leader's own scope, to
// an eligible member of that scope. Anything wider is independently reviewed.
async function directGrant(hq, { body }) {
  const role = await hq.must("ROLE", body.roleVersionId, { where: { state: "PUBLISHED" }, field: "roleVersionId" });
  const scope = await grants.checkScope(hq, body.scope);
  if (role.assignable !== "SUBORDINATE" || !scope.departmentId) return false;
  const covering = await grants.covering(hq, "grant.assign", scope);
  if (!covering) return false;
  await requireStaff(hq, { personId: body.subjectId, departmentId: scope.departmentId, unitId: scope.unitId, field: "subjectId" });
  return true;
}
op("POST", "/grants", "grant.assign", { mfa: true, summary: "Assign a role template", body: grantBody,
  reviewScope: async (hq, { body }) => ({ departmentId: (await grants.checkScope(hq, body.scope)).departmentId, unitId: body.scope.unitId, subjectId: body.subjectId }),
  controlled: async (hq, input) => !(await directGrant(hq, input)),
  async check(hq, { body }) {
    if (body.subjectId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot assign rights to yourself");
    const role = await hq.must("ROLE", body.roleVersionId, { where: { state: "PUBLISHED" }, field: "roleVersionId" });
    if (role.assignable === "RESERVED") throw hqError("SCOPE_DENIED", "This role can only be appointed through the recorded bootstrap");
    const scope = await grants.checkScope(hq, body.scope);
    if (!(await grants.covering(hq, "grant.assign", scope))) throw hqError("SCOPE_DENIED", "That scope is wider than your authority");
    await hq.member(body.subjectId, { field: "subjectId" });
  },
  async run(hq, { body }) {
    if (body.subjectId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot assign rights to yourself");
    const role = await hq.must("ROLE", body.roleVersionId, { field: "roleVersionId" });
    const scope = await grants.checkScope(hq, body.scope);
    const appointments = await appointmentsOf(hq.db, body.subjectId, hq.now, { entityId: hq.entityId, ...(body.appointmentId ? { id: body.appointmentId } : {}) });
    // Bound to the post that justifies it, so it ends when the post ends.
    const appointment = appointments.find((a) => a.officeRef.departmentId === scope.departmentId) || (body.appointmentId ? appointments[0] : null);
    if (body.appointmentId && !appointment) throw hqError("INVALID_SCOPE", "That appointment is not active", { field: "appointmentId" });
    const grant = await grants.issue(hq, { personId: body.subjectId, appointmentId: appointment?.id || null, role, scope, term: body.term, purpose: body.purpose, reason: body.purpose, sourceKind: hq.approved ? "REQUEST" : "MANDATE", sourceRequestVersionId: hq.approved?.requestVersionId || null });
    return { type: "GRANT", id: grant.id, created: true, departmentId: scope.departmentId };
  } });
op("POST", "/grants/{id}/revoke", "grant.revoke", { mfa: true, summary: "Revoke a grant and its dependants", resource: "GRANT", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (row.revokedAt) throw hqError("INVALID_TRANSITION", "This grant already ended");
    if (row.roleVersionRef.assignable === "RESERVED" && row.personId === hq.me) throw hqError("CONFLICT_OF_DUTY", "Another authorized person must end this appointment");
    await grants.revoke(hq, row, body.reason);
    return { type: "GRANT", id: row.id };
  } });
op("GET", "/me/access", "self.access", { summary: "Your own rights, origin and expiry", query: { scope: t.id.optional() },
  async run(hq, { query }) {
    const rows = await hq.db.hqGrant.findMany({ where: { personId: hq.me, entityId: hq.entityId, revokedAt: null, startsAt: { lte: hq.now }, OR: [{ expiresAt: null }, { expiresAt: { gt: hq.now } }], ...(query.scope ? { scopeRef: { departmentId: query.scope } } : {}) }, include: viaScope, take: 100 });
    return { membership: hq.actor.member && { id: hq.actor.member.id, kind: hq.actor.member.kind, endAt: hq.actor.member.endAt?.toISOString() || null }, assignment: hq.actor.assignment && { id: hq.actor.assignment.id, officeId: hq.actor.assignment.officeId, title: hq.actor.assignment.officeRef.title }, actions: hq.policy.actions(), restricted: hq.policy.restricted,
      grants: rows.map((g) => ({ id: g.id, origin: g.sourceKind, role: g.roleVersionRef.name, revision: g.roleVersionRef.revision, appointmentId: g.appointmentId, scope: g.scopeRef, startsAt: g.startsAt.toISOString(), expiresAt: g.expiresAt?.toISOString() || null })) };
  } });
op("POST", "/access/explain", "access.explain", { match: false, summary: "Explain one decision without changing it", body: { action: t.key, targetRef: t.ref, subjectId: t.id.optional() },
  async run(hq, { body }) {
    const other = body.subjectId && body.subjectId !== hq.me;
    if (other && !hq.policy.match("grant.read", resources.get("GRANT").dims, { scopeRef: { departmentId: null }, personId: body.subjectId }) && !hq.policy.has("grant.read")) throw hqError("SCOPE_DENIED");
    const known = catalogue.get(body.action);
    const type = resources.has(body.targetRef.type) ? resources.get(body.targetRef.type) : null;
    const readable = type && await hq.db[type.delegate].findFirst({ where: { AND: [{ id: body.targetRef.id }, hq.tenant(type), hq.where(body.targetRef.type) || { id: "00000000-0000-0000-0000-000000000000" }] }, include: type.include });
    // The same answer for "absent" and "hidden": nothing is confirmed.
    if (!known || !readable) return { extra: { allowed: false, reason: "NOT_AVAILABLE", nextStep: "REQUEST_ACCESS" } };
    let policy = hq.policy;
    if (other) {
      await hq.member(body.subjectId, { field: "subjectId" });
      policy = (await approvals.personPolicy(hq, body.subjectId))?.policy;
    }
    const match = policy?.match(body.action, type.dims, readable);
    return { extra: match ? { allowed: true, source: match.source, rule: match.rule, fields: match.fields, mfaRequired: known.mfaMode !== "NONE" } : { allowed: false, reason: policy?.has(body.action) ? "OUTSIDE_SCOPE" : "NO_GRANT", nextStep: "REQUEST_ACCESS" } };
  } });
op("POST", "/access/appeals", "access.appeal", { summary: "Appeal a denied action", body: { denialRef: t.id, justification: t.reason, evidenceIds: t.ids.optional() },
  async run(hq, { body }) {
    const denial = await hq.db.hqAuditEntry.findFirst({ where: { entityId: hq.entityId, actorId: hq.me, decision: "DENY", OR: [{ id: body.denialRef }, { correlationId: body.denialRef }] } });
    if (!denial) throw hqError("INCOMPLETE_EVIDENCE", "No denied action of yours matches that reference", { field: "denialRef" });
    return require("../requests").openAppeal(hq, { parent: null, denialRef: denial.id, reason: body.justification, evidenceIds: body.evidenceIds || [], departmentId: null, excluded: [] });
  } });
op("GET", "/access/changes", "access.review", { mfa: true, summary: "Authorized access event trail", list: true, query: { subjectId: t.id, from: t.time, to: t.time },
  async run(hq, { query }) {
    const ids = (await hq.db.hqGrant.findMany({ where: { personId: query.subjectId, entityId: hq.entityId }, select: { id: true }, take: 1000 })).map((g) => g.id);
    const delegated = (await hq.db.hqDelegation.findMany({ where: { entityId: hq.entityId, OR: [{ delegateId: query.subjectId }, { representedId: query.subjectId }] }, select: { id: true }, take: 1000 })).map((d) => d.id);
    return hq.list("AUDIT", { query, action: "access.review", where: { recordedAt: { gte: query.from, lt: query.to }, decision: "ALLOW", OR: [{ resourceType: { in: ["GRANT", "DELEGATION"] }, resourceId: { in: [...ids, ...delegated] } }, { resourceType: "MEMBERSHIP", resourceId: { in: (await hq.db.hqEntityMember.findMany({ where: { personId: query.subjectId, entityId: hq.entityId }, select: { id: true } })).map((m) => m.id) } }] } });
  } });

// --- Delegation ------------------------------------------------------------------
op("GET", "/delegations", "delegate.read", { summary: "List delegations", list: true, query: { mine: t.flag.optional(), state: z.enum(["ACTIVE", "REVOKED", "EXPIRED"]).optional() },
  run: (hq, { query }) => hq.list("DELEGATION", { query, where: { ...(query.mine ? { OR: [{ delegateId: hq.me }, { representedId: hq.me }] } : {}), ...(query.state === "EXPIRED" ? { OR: [{ state: "EXPIRED" }, { state: "ACTIVE", endAt: { lte: hq.now } }] } : query.state ? { state: query.state, ...(query.state === "ACTIVE" ? { endAt: { gt: hq.now } } : {}) } : {}) } }) });
op("POST", "/delegations", "delegate.create", { mfa: true, summary: "Delegate part of a direct grant", body: { grantId: t.id, delegateId: t.id, actions: z.array(t.key).min(1).max(50), scope: t.scope, term: t.boundedTerm, reason: t.reason, exclusions: z.array(t.key).max(50) },
  async run(hq, { body }) {
    await hq.db.$queryRawUnsafe(`SELECT 1 FROM "hq_grants" WHERE "id" = $1::uuid FOR UPDATE`, body.grantId);
    const grant = await hq.db.hqGrant.findFirst({ where: { id: body.grantId, personId: hq.me, entityId: hq.entityId, revokedAt: null, startsAt: { lte: hq.now }, OR: [{ expiresAt: null }, { expiresAt: { gt: hq.now } }] }, include: { scopeRef: true, appointmentRef: true, roleVersionRef: { include: { roleActionRoleVersionIdList: true } } } });
    // Only the direct holder can delegate: a deputy's borrowed power has no grant row of their own.
    if (!grant) throw hqError("SCOPE_DENIED", "Only the direct holder of an active grant can delegate it");
    if (body.delegateId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot delegate to yourself");
    await hq.member(body.delegateId, { field: "delegateId", at: body.term.endsAt });
    const allowed = new Set(grant.roleVersionRef.roleActionRoleVersionIdList.filter((a) => a.effect === "ALLOW").map((a) => a.actionKey));
    for (const a of body.actions) if (!allowed.has(a) || !catalogue.get(a)?.delegable) throw hqError("INVALID_SCOPE", "An action is not delegable or not part of that grant", { field: "actions" });
    if (body.term.endsAt - body.term.startsAt > grants.MAX_TEMPORARY_MS) throw hqError("INVALID_SCOPE", "Delegation is limited to 30 days", { field: "term.endsAt" });
    const limit = [grant.expiresAt, grant.appointmentRef?.endsAt].filter(Boolean);
    if (limit.some((end) => body.term.endsAt > end)) throw hqError("INVALID_SCOPE", "Delegation cannot outlast the original authority", { field: "term.endsAt" });
    const scope = await grants.checkScope(hq, body.scope);
    const parent = hq.policy.predicates(body.actions[0]).find((p) => p.grantId === grant.id && p.source === "GRANT");
    if (!parent || !(await grants.within(hq, parent, scope))) throw hqError("INVALID_SCOPE", "The delegated scope is wider than the original", { field: "scope" });
    const overlap = await hq.db.hqDelegation.findFirst({ where: { grantId: grant.id, delegateId: body.delegateId, state: "ACTIVE", startAt: { lt: body.term.endsAt }, endAt: { gt: body.term.startsAt } } });
    if (overlap) throw hqError("CONFLICTING_TERM");
    const row = await hq.create("DELEGATION", { grantId: grant.id, delegateId: body.delegateId, representedId: hq.me, actionSubset: body.actions, scopeId: (await grants.scopeRow(hq, scope)).id, excludedActions: body.exclusions, startAt: body.term.startsAt, endAt: body.term.endsAt, reason: body.reason });
    await bumpEpoch(hq.db, { personIds: [body.delegateId] });
    hq.emit("delegation.changed", { aggregateType: "DELEGATION", aggregateId: row.id, payload: { personId: body.delegateId } });
    return { type: "DELEGATION", id: row.id, created: true };
  } });
op("POST", "/delegations/{id}/revoke", "delegate.revoke", { mfa: true, summary: "End a delegation", resource: "DELEGATION", body: { reason: t.reason },
  async run(hq, _input, row) {
    if (row.state !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    await hq.save("DELEGATION", row, { state: "REVOKED", revokedAt: hq.now });
    for (const s of await hq.db.hqRequestStep.findMany({ where: { entityId: hq.entityId, claimedBy: row.delegateId, state: "CLAIMED" } })) await hq.save("STEP", s, { state: "READY", claimedBy: null, claimedAt: null });
    await bumpEpoch(hq.db, { personIds: [row.delegateId] });
    hq.emit("delegation.changed", { aggregateType: "DELEGATION", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { personId: row.delegateId } });
    return { type: "DELEGATION", id: row.id };
  } });

// --- Reviews -----------------------------------------------------------------------
op("GET", "/reviews", "review.read", { summary: "Due access reviews", list: true, query: { dueBefore: t.time.optional(), state: z.enum(["OPEN", "DECIDED", "REFERRED", "LAPSED"]).optional(), kind: z.enum(["GRANT", "EMERGENCY", "RESTORE"]).optional() },
  run: (hq, { query }) => hq.list("REVIEW", { query, sort: { field: "dueAt", dir: "asc" }, where: { ...(query.state ? { state: query.state } : {}), ...(query.kind ? { kind: query.kind } : {}), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}) }, map: (row) => ({ overdue: row.state === "OPEN" && row.dueAt < hq.now }) }) });
op("POST", "/reviews/{id}/decide", "review.decide", { mfa: true, summary: "Decide a privilege review", resource: "REVIEW", body: { choice: z.enum(["RENEW", "NARROW", "REMOVE", "REFER"]), newScope: t.scope.optional(), endsAt: t.time.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (!["OPEN", "REFERRED"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (row.subjectPersonId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot review your own access");
    const done = { outcome: body.choice, reason: body.reason, decidedAt: hq.now, decidedBy: hq.me, reviewerId: hq.me };
    if (body.choice === "REFER") {
      await hq.save("REVIEW", row, { ...done, state: "REFERRED", reviewerId: null });
      return { type: "REVIEW", id: row.id };
    }
    const grant = row.subjectGrantId && await hq.db.hqGrant.findUnique({ where: { id: row.subjectGrantId }, include: { scopeRef: true, roleVersionRef: true } });
    if (grant && (grant.revokedAt || (grant.expiresAt && grant.expiresAt <= hq.now)) && body.choice !== "REMOVE") throw hqError("INVALID_TRANSITION", "Expired access cannot be renewed here. Request it again");
    if (grant && grant.createdBy === hq.me && body.choice === "RENEW" && grant.roleVersionRef.assignable !== "SUBORDINATE") throw hqError("CONFLICT_OF_DUTY", "The person who granted privileged access cannot renew it");
    let nextDueAt = null;
    await hq.save("REVIEW", row, { ...done, state: "DECIDED", nextDueAt: null });
    if (grant && body.choice === "REMOVE" && !grant.revokedAt) await grants.revoke(hq, grant, body.reason);
    if (grant && body.choice === "NARROW") {
      if (!body.newScope && !body.endsAt) throw hqError("INVALID_INPUT", "Give a narrower scope or an earlier end", { field: "newScope" });
      const scope = body.newScope ? await grants.checkScope(hq, body.newScope, { field: "newScope" }) : { ...grant.scopeRef, resourceRef: grant.scopeRef.resourceType ? { type: grant.scopeRef.resourceType, id: grant.scopeRef.resourceId } : undefined };
      const outer = { ...grant.scopeRef, unitIds: grant.scopeRef.unitId ? [grant.scopeRef.unitId] : undefined };
      if (!(await grants.within(hq, outer, scope)) || (body.endsAt && grant.expiresAt && body.endsAt > grant.expiresAt)) throw hqError("INVALID_SCOPE", "A review can only narrow access", { field: "newScope" });
      await grants.revoke(hq, grant, "Narrowed at review");
      await grants.issue(hq, { personId: grant.personId, appointmentId: grant.appointmentId, role: { ...grant.roleVersionRef, state: "PUBLISHED" }, scope, term: { startsAt: hq.now, endsAt: body.endsAt || grant.expiresAt || undefined }, purpose: grant.purpose, reason: body.reason, sourceKind: "REVIEW", sourceRequestVersionId: grant.sourceRequestVersionId });
    }
    if (grant && body.choice === "RENEW") {
      nextDueAt = new Date(hq.now.getTime() + (grant.roleVersionRef.assignable === "SUBORDINATE" ? 90 : 30) * grants.DAY);
      await hq.create("REVIEW", { kind: "GRANT", subjectGrantId: grant.id, subjectPersonId: grant.personId, departmentId: row.departmentId, cycle: row.cycle + 1, dueAt: nextDueAt });
    }
    return { type: "REVIEW", id: row.id, extra: { nextDueAt } };
  } });

// --- Emergency terms -----------------------------------------------------------------
const EMERGENCY_FORBIDDEN = /^(legal|self|grant|role|mandate|hold|record\.sign|execution|export|audit|emergency|delegate|ownership|entity|policy|settings|exit|session|recovery)\b/;
op("POST", "/emergencies", "emergency.request", { mfa: true, summary: "Request a short emergency term", body: { incidentId: t.id, actions: z.array(t.key).min(1).max(10), purpose: t.reason, scope: t.scope, expiresAt: t.time },
  async run(hq, { body }) {
    for (const a of body.actions) if (!catalogue.has(a) || EMERGENCY_FORBIDDEN.test(a)) throw hqError("INVALID_SCOPE", "An emergency cannot grant this action", { field: "actions" });
    const incident = await hq.db.hqExceptionCase.findFirst({ where: { id: body.incidentId, entityId: hq.entityId, state: { not: "RESOLVED" } } }) || await hq.db.hqSecurityCase.findFirst({ where: { id: body.incidentId, entityId: hq.entityId, state: { not: "CLOSED" } } });
    if (!incident) throw hqError("INVALID_SCOPE", "Reference an open incident", { field: "incidentId" });
    const minutes = Math.ceil((body.expiresAt - hq.now) / 60_000);
    if (minutes < 1 || minutes > 60) throw hqError("INVALID_SCOPE", "An emergency term is limited to 60 minutes", { field: "expiresAt" });
    const scope = await grants.checkScope(hq, body.scope);
    const row = await hq.create("EMERGENCY", { incidentId: incident.id, requesterId: hq.me, scopeId: (await grants.scopeRow(hq, scope)).id, actions: body.actions, purpose: body.purpose, endsAt: body.expiresAt, requestedMinutes: minutes });
    return { type: "EMERGENCY", id: row.id, created: true, extra: { state: "REQUESTED" } };
  } });
op("POST", "/emergencies/{id}/decide", "emergency.decide", { mfa: true, summary: "Decide an emergency request", resource: "EMERGENCY", body: { choice: z.enum(["APPROVE", "REJECT"]), reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state !== "REQUESTED") throw hqError("INVALID_TRANSITION");
    if (row.requesterId === hq.me) throw hqError("CONFLICT_OF_DUTY");
    if (body.choice === "REJECT") await hq.save("EMERGENCY", row, { state: "REJECTED", reviewerId: hq.me, decisionReason: body.reason });
    else {
      const endsAt = new Date(hq.now.getTime() + row.requestedMinutes * 60_000);
      const reviewDue = new Date(hq.now.getTime() + (hq.now.getUTCDay() === 5 ? 3 : hq.now.getUTCDay() === 6 ? 2 : 1) * grants.DAY);
      await hq.save("EMERGENCY", row, { state: "ACTIVE", reviewerId: hq.me, decisionReason: body.reason, startsAt: hq.now, endsAt, reviewDue });
      await hq.create("REVIEW", { kind: "EMERGENCY", emergencyId: row.id, subjectPersonId: row.requesterId, dueAt: reviewDue });
    }
    await bumpEpoch(hq.db, { personIds: [row.requesterId] });
    return { type: "EMERGENCY", id: row.id };
  } });
op("POST", "/emergencies/{id}/end", "emergency.end", { mfa: true, summary: "End emergency access now", resource: "EMERGENCY", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    await hq.save("EMERGENCY", row, { state: "ENDED", endsAt: new Date(Math.max(hq.now.getTime(), row.startsAt.getTime())), endReason: body.reason });
    await bumpEpoch(hq.db, { personIds: [row.requesterId] });
    return { type: "EMERGENCY", id: row.id };
  } });

// --- Service identities ---------------------------------------------------------------
const HUMAN_ONLY = /^(self|decision|delegate|grant|role|motion|record\.sign|emergency|hold|mandate|review|exit|member|session|recovery|request)\b/;
const credentialRef = z.string().regex(/^(vault|env|gha):[A-Za-z0-9_./-]{3,180}$/, "Send a reference such as vault:path, never a credential");
op("GET", "/service-identities", "service.read", { summary: "List service identities", list: true, query: { ownerId: t.id.optional(), status: z.enum(["PENDING", "ACTIVE", "DISABLED", "EXPIRED"]).optional() }, run: (hq, { query }) => hq.list("SERVICE_IDENTITY", { query, where: { ...(query.ownerId ? { ownerId: query.ownerId } : {}), ...(query.status ? { state: query.status } : {}) } }) });
op("POST", "/service-identities", "service.manage", { mfa: true, controlled: true, summary: "Register a service identity", body: { name: t.slug.optional(), ownerId: t.id, purpose: t.text(300, 10), audience: t.label(160), allowedActions: z.array(t.key).min(1).max(50), expiry: t.time, credentialRef },
  async check(hq, { body }) {
    await hq.member(body.ownerId, { field: "ownerId" });
    for (const a of body.allowedActions) if (!catalogue.has(a) || HUMAN_ONLY.test(a)) throw hqError("INVALID_SCOPE", "A service cannot hold this action", { field: "allowedActions" });
    if (body.expiry <= hq.now || body.expiry - hq.now > 366 * grants.DAY) throw hqError("INVALID_SCOPE", "Use an expiry within one year", { field: "expiry" });
  },
  async run(hq, { body }) {
    const row = await hq.create("SERVICE_IDENTITY", { name: body.name || `service-${body.audience.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`, ownerId: body.ownerId, purpose: body.purpose, audience: body.audience, allowedActions: body.allowedActions, credentialRef: body.credentialRef, expiresAt: body.expiry, state: "ACTIVE", approvalRef: hq.approved?.requestVersionId || null });
    return { type: "SERVICE_IDENTITY", id: row.id, created: true };
  } });
op("POST", "/service-identities/{id}/rotate", "service.manage", { mfa: true, summary: "Change the credential reference", resource: "SERVICE_IDENTITY", body: { newCredentialRef: credentialRef, reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    if (body.newCredentialRef === row.credentialRef) throw hqError("INVALID_INPUT", "Send a new reference", { field: "newCredentialRef" });
    await hq.save("SERVICE_IDENTITY", row, { credentialRef: body.newCredentialRef, lastRotatedAt: hq.now });
    return { type: "SERVICE_IDENTITY", id: row.id };
  } });
op("POST", "/service-identities/{id}/disable", "service.manage", { mfa: true, summary: "Disable a service identity", resource: "SERVICE_IDENTITY", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state === "DISABLED") throw hqError("INVALID_TRANSITION");
    await hq.save("SERVICE_IDENTITY", row, { state: "DISABLED", disabledReason: body.reason });
    for (const g of await hq.db.hqGrant.findMany({ where: { serviceId: row.id, revokedAt: null } })) await grants.revoke(hq, g, "Service disabled");
    return { type: "SERVICE_IDENTITY", id: row.id };
  } });

module.exports = {};
