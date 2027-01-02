"use strict";

// D38: restricted security cases over redacted signals. Security contains
// exposure for a bounded time; somebody else reviews and restores it.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError } = require("../../../shared/hq/request-errors");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const approvals = require("../requests/approvals");
const lifecycle = require("../lifecycle/service");
const { INCOMPATIBLE } = require("../seed/roles");
const { names, accountsOf } = require("../people");

const DAY = 86_400_000;
const MAX_CONTAINMENT_MS = 3 * DAY;
const independent = (hq) => hq.system || ["security.read", "security.review", "security.restore"].some((a) => hq.policy?.predicates(a).some((p) => p.relation === "GROUP"));

// A case about the Security team itself is visible only on the independent route.
resources.define("SECURITY_CASE", { model: "HqSecurityCase", status: "state", readAction: "security.read", scopeWhere: (hq) => (independent(hq) ? {} : { conflictRoute: false }), fields: ["signalRefs", "scope", "departmentId", "impact", "severity", "ownerId", "openedBy", "conflictRoute", "containedBy", "containmentRule", "affectedIds", "containmentExpiresAt", "continuityOwnerId", "restoredBy", "residualRisk", "followUpAt", "detectedAt", "containedAt", "reviewedAt", "restoredAt", "updatedAt"],
  actions: { "security.contain": ["OPEN", "IN_REVIEW"], "security.review": ["CONTAINED", "IN_REVIEW", "RESTORED"], "security.restore": ["CONTAINED", "IN_REVIEW"] },
  extend: async (row, hq) => { const events = await hq.db.hqSecurityEvent.findMany({ where: { caseId: row.id }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }], take: 200 }); const people = await names(hq.db, [row.ownerId, ...events.map((e) => e.actorId)]); return { ownerName: people.get(row.ownerId) || null, timeline: events.map((e) => ({ id: e.id, event: e.event, reason: e.reason, detail: e.detail, evidenceIds: e.evidenceIds, actorName: people.get(e.actorId) || "System", recordedAt: e.recordedAt })) }; } });
resources.define("SECURITY_EVENT", { model: "HqSecurityEvent", status: null, readAction: "security.read", fields: ["caseId", "event", "reason", "recordedAt"] });

// --- Signals -------------------------------------------------------------------------
const CATEGORIES = { SIGN_IN: "LOW", SIGN_IN_FAILURE: "MEDIUM", TWO_FACTOR: "MEDIUM", DENIED: "MEDIUM", SCOPE_CHANGE: "LOW", PRIVILEGED_CHANGE: "HIGH" };
const RANK = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
const authCategory = (action) => (/FAIL|INVALID|LOCK|REUSE|BLOCK/i.test(action) ? "SIGN_IN_FAILURE" : /MFA|TOTP|RECOVERY/i.test(action) ? "TWO_FACTOR" : "SIGN_IN");
const PRIVILEGED = ["emergency.request", "emergency.decide", "recovery.open", "session.revoke", "service.manage", "role.publish", "grant.assign", "security.contain", "security.restore"];
const SCOPE_CHANGES = ["grant.revoke", "delegate.create", "delegate.revoke", "appointment.assign", "appointment.move", "appointment.end", "member.activate", "member.suspend", "member.restore", "share.request", "share.revoke", "access.review"];
op("GET", "/security/signals", "security.read", { mfa: true, summary: "Redacted sign-in and authority signals", query: { from: t.time, to: t.time, category: z.enum(Object.keys(CATEGORIES)).optional(), severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional() },
  async run(hq, { query }) {
    if (query.to <= query.from || query.to - query.from > 31 * DAY) throw hqError("INVALID_INPUT", "Use a period of up to 31 days", { field: "to" });
    const within = { gte: query.from, lt: query.to };
    const links = await hq.db.hqAccountLink.findMany({ where: { linkStatus: "VERIFIED", personRef: { entityMemberPersonIdList: { some: { entityId: hq.entityId } } } }, select: { adminUserId: true, personId: true } });
    const personOf = new Map(links.map((l) => [l.adminUserId, l.personId]));
    const [auth, audit] = await Promise.all([
      hq.db.adminAuthEvent.findMany({ where: { createdAt: within, adminUserId: { in: [...personOf.keys()] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 2_000, select: { id: true, adminUserId: true, action: true, createdAt: true } }),
      hq.db.hqAuditEntry.findMany({ where: { entityId: hq.entityId, recordedAt: within, OR: [{ decision: "DENY" }, { decision: "ALLOW", action: { in: [...PRIVILEGED, ...SCOPE_CHANGES] }, NOT: { reasonCode: "READ" } }] }, orderBy: [{ recordedAt: "desc" }, { id: "desc" }], take: 2_000, select: { id: true, actorId: true, action: true, decision: true, reasonCode: true, recordedAt: true } }),
    ]);
    const groups = new Map();
    const add = (ref, at, personId, action, category) => {
      const key = `${category}:${action}:${personId}`;
      const group = groups.get(key) || { ref, category, action, personId, firstAt: at, lastAt: at, count: 0, refs: [] };
      group.count += 1;
      if (at < group.firstAt) group.firstAt = at;
      if (at > group.lastAt) Object.assign(group, { lastAt: at, ref });
      if (group.refs.length < 20) group.refs.push(ref);
      groups.set(key, group);
    };
    for (const e of auth) add(`auth:${e.id}`, e.createdAt, personOf.get(e.adminUserId), e.action, authCategory(e.action));
    for (const e of audit) add(`audit:${e.id}`, e.recordedAt, e.actorId, e.action, e.decision === "DENY" ? "DENIED" : PRIVILEGED.includes(e.action) ? "PRIVILEGED_CHANGE" : "SCOPE_CHANGE");
    const people = await names(hq.db, [...groups.values()].map((g) => g.personId));
    const severity = (g) => (["DENIED", "SIGN_IN_FAILURE"].includes(g.category) && g.count >= 20 ? "CRITICAL" : ["DENIED", "SIGN_IN_FAILURE"].includes(g.category) && g.count >= 5 ? "HIGH" : CATEGORIES[g.category]);
    const signals = [...groups.values()].map((g) => ({ ...g, severity: severity(g), personName: people.get(g.personId) || null })).filter((g) => (!query.category || g.category === query.category) && (!query.severity || g.severity === query.severity)).sort((a, b) => RANK[b.severity] - RANK[a.severity] || b.lastAt - a.lastAt).slice(0, 200);
    return { data: { signals: signals.map((g) => ({ ...g, firstAt: g.firstAt.toISOString(), lastAt: g.lastAt.toISOString() })) }, meta: { asOf: hq.now.toISOString(), coverage: auth.length === 2_000 || audit.length === 2_000 ? "PARTIAL" : "COMPLETE" } };
  } });

op("GET", "/security/conflicts", "security.review", { mfa: true, summary: "Incompatible roles and expired authority", query: { subjectId: t.id.optional(), entityId: t.id.optional(), roleId: t.id.optional() },
  async run(hq, { query }) {
    if (query.entityId && query.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "Select that company first", { field: "entityId" });
    const role = query.roleId && await hq.must("ROLE", query.roleId, { field: "roleId" });
    const grants = await hq.db.hqGrant.findMany({ where: { entityId: hq.entityId, personId: query.subjectId || { not: null }, revokedAt: null }, include: { roleVersionRef: { select: { roleKey: true } } }, take: 10_000 });
    const live = grants.filter((g) => !g.expiresAt || g.expiresAt > hq.now);
    const held = new Map();
    for (const g of live) held.set(g.personId, (held.get(g.personId) || new Map()).set(g.roleVersionRef.roleKey, g.id));
    const incompatible = [];
    for (const [personId, roles] of held) for (const [a, b] of INCOMPATIBLE) if (roles.has(a) && roles.has(b) && (!role || [a, b].includes(role.roleKey))) incompatible.push({ kind: "INCOMPATIBLE_ROLES", personId, roles: [a, b], grantIds: [roles.get(a), roles.get(b)] });
    const delegations = await hq.db.hqDelegation.findMany({ where: { entityId: hq.entityId, state: "ACTIVE", endAt: { lte: hq.now }, ...(query.subjectId ? { delegateId: query.subjectId } : {}) }, take: 500 });
    const overdue = await hq.db.hqReviewItem.findMany({ where: { entityId: hq.entityId, state: "OPEN", dueAt: { lt: hq.now }, ...(query.subjectId ? { subjectPersonId: query.subjectId } : {}) }, take: 500 });
    const expired = grants.filter((g) => g.expiresAt && g.expiresAt <= hq.now && (!role || g.roleVersionRef.roleKey === role.roleKey));
    const people = await names(hq.db, [...incompatible.map((i) => i.personId), ...delegations.map((d) => d.delegateId), ...overdue.map((o) => o.subjectPersonId), ...expired.map((g) => g.personId)]);
    const named = (row) => ({ ...row, personName: people.get(row.personId) || null });
    return { conflicts: [...incompatible, ...delegations.map((d) => ({ kind: "EXPIRED_DELEGATION", personId: d.delegateId, delegationId: d.id, endedAt: d.endAt.toISOString() })), ...expired.map((g) => ({ kind: "EXPIRED_GRANT", personId: g.personId, grantId: g.id, endedAt: g.expiresAt.toISOString() })), ...overdue.map((o) => ({ kind: "OVERDUE_REVIEW", personId: o.subjectPersonId, reviewId: o.id, dueAt: o.dueAt.toISOString() }))].map(named) };
  } });

// --- Cases -------------------------------------------------------------------------------
const signalRef = z.string().regex(/^(auth|audit):[A-Za-z0-9-]{1,64}$/);
const caseScope = z.strictObject({ personIds: t.ids.optional(), departmentId: t.id.optional(), serviceIds: t.ids.optional(), resourceRefs: z.array(t.ref).max(50).optional(), summary: t.text(1000, 5) });
async function signalTimes(hq, refs) {
  const split = (kind) => refs.filter((r) => r.startsWith(`${kind}:`)).map((r) => r.slice(kind.length + 1));
  const [auth, audit] = [split("auth"), split("audit")];
  const uuid = /^[0-9a-f-]{36}$/i;
  if ([...auth, ...audit].some((id) => !uuid.test(id))) throw hqError("INVALID_SCOPE", "A referenced signal was not found", { field: "signalRefs" });
  const rows = [
    ...(auth.length ? await hq.db.adminAuthEvent.findMany({ where: { id: { in: auth }, adminUser: { hqAccountLinkAdminUserIdList: { some: { personRef: { entityMemberPersonIdList: { some: { entityId: hq.entityId } } } } } } }, select: { createdAt: true } }) : []).map((e) => e.createdAt),
    ...(audit.length ? await hq.db.hqAuditEntry.findMany({ where: { id: { in: audit }, entityId: hq.entityId }, select: { recordedAt: true } }) : []).map((e) => e.recordedAt),
  ];
  if (rows.length !== new Set(refs).size) throw hqError("INVALID_SCOPE", "A referenced signal was not found", { field: "signalRefs" });
  return rows;
}
const event = (hq, caseId, name, data = {}) => hq.create("SECURITY_EVENT", { caseId, event: name, ...data });
op("POST", "/security/cases", "security.intake", { mfa: true, summary: "Open a restricted exposure review", body: { signalRefs: z.array(signalRef).max(50), scope: caseScope, impact: t.text(2000, 5), severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]), ownerId: t.id },
  async run(hq, { body }) {
    const times = await signalTimes(hq, body.signalRefs);
    await hq.member(body.ownerId, { field: "ownerId" });
    for (const id of body.scope.personIds || []) await hq.must("PERSON", id, { field: "scope.personIds" });
    for (const id of body.scope.serviceIds || []) await hq.must("SERVICE_IDENTITY", id, { field: "scope.serviceIds" });
    if (body.scope.departmentId) await hq.must("DEPARTMENT", body.scope.departmentId, { field: "scope.departmentId" });
    for (const ref of body.scope.resourceRefs || []) if (!resources.has(ref.type)) throw hqError("INVALID_SCOPE", "Unknown item type", { field: "scope.resourceRefs" }); else await hq.must(ref.type, ref.id, { field: "scope.resourceRefs" });
    if ((body.scope.personIds || []).includes(body.ownerId)) throw hqError("CONFLICT_OF_DUTY", "The owner cannot be a person under review", { field: "ownerId" });
    const officers = (await hq.db.hqGrant.findMany({ where: { entityId: hq.entityId, revokedAt: null, roleVersionRef: { roleKey: "SECURITY_OFFICER" }, OR: [{ expiresAt: null }, { expiresAt: { gt: hq.now } }] }, select: { personId: true } })).map((g) => g.personId);
    const conflictRoute = (body.scope.personIds || []).some((id) => officers.includes(id));
    const owner = await approvals.personPolicy(hq, body.ownerId);
    if (!owner?.policy.has("security.read") || (conflictRoute && !owner.policy.predicates("security.read").some((p) => p.relation === "GROUP"))) throw hqError("INVALID_SCOPE", conflictRoute ? "This case needs an owner from the independent route" : "The owner must be a Security officer", { field: "ownerId" });
    const row = await hq.create("SECURITY_CASE", { signalRefs: [...new Set(body.signalRefs)], scope: body.scope, departmentId: body.scope.departmentId || null, impact: body.impact, severity: body.severity, ownerId: body.ownerId, openedBy: hq.me, conflictRoute, detectedAt: times.length ? new Date(Math.min(...times)) : hq.now });
    await event(hq, row.id, "OPEN", { detail: { severity: body.severity, signals: body.signalRefs.length } });
    return { type: "SECURITY_CASE", id: row.id, created: true, departmentId: row.departmentId };
  } });
op("GET", "/security/cases/{id}", "security.read", { mfa: true, summary: "Evidence, containment and follow-up", resource: "SECURITY_CASE", run: (hq, _i, row) => hq.present("SECURITY_CASE", row) });

op("POST", "/security/cases/{id}/contain", "security.contain", { mfa: true, summary: "Apply a bounded restriction", resource: "SECURITY_CASE", body: { ruleRef: z.enum(["RESTRICT_PERSON", "REVOKE_SESSIONS", "DISABLE_SERVICE_IDENTITY"]), affectedIds: t.ids.min(1).max(20), reason: t.reason, expiry: t.time, continuityOwner: t.id },
  async run(hq, { body }, row) {
    if (!["OPEN", "IN_REVIEW"].includes(row.state) || (row.containmentRule && row.containmentExpiresAt > hq.now)) throw hqError("INVALID_TRANSITION");
    if (body.expiry <= hq.now || body.expiry - hq.now > MAX_CONTAINMENT_MS) throw hqError("INVALID_INPUT", "Containment lasts up to 72 hours", { field: "expiry" });
    await hq.member(body.continuityOwner, { field: "continuityOwner" });
    if (body.affectedIds.includes(body.continuityOwner)) throw hqError("INVALID_SCOPE", "The continuity owner cannot be restricted", { field: "continuityOwner" });
    if (body.affectedIds.includes(hq.me)) throw hqError("CONFLICT_OF_DUTY");
    const named = row.scope[body.ruleRef === "DISABLE_SERVICE_IDENTITY" ? "serviceIds" : "personIds"] || [];
    if (body.affectedIds.some((id) => !named.includes(id))) throw hqError("INVALID_SCOPE", "Contain only what this case names", { field: "affectedIds" });
    let sessionsEnded = 0;
    for (const id of body.affectedIds) {
      if (body.ruleRef === "DISABLE_SERVICE_IDENTITY") {
        const service = await hq.must("SERVICE_IDENTITY", id);
        if (service.state === "ACTIVE") await hq.save("SERVICE_IDENTITY", service, { state: "DISABLED", disabledReason: `Security containment ${row.id}` });
      } else {
        await lifecycle.protectedOffice(hq, id);
        sessionsEnded += await lifecycle.endSessions(hq, await accountsOf(hq.db, id), "HQ_SECURITY_CONTAINMENT", { inviteToo: false });
      }
    }
    await hq.save("SECURITY_CASE", row, { state: "CONTAINED", containedBy: hq.me, containedAt: row.containedAt || hq.now, containmentRule: body.ruleRef, affectedIds: body.affectedIds, containmentExpiresAt: body.expiry, continuityOwnerId: body.continuityOwner });
    if (body.ruleRef !== "DISABLE_SERVICE_IDENTITY") await bumpEpoch(hq.db, { personIds: body.affectedIds });
    await event(hq, row.id, "CONTAIN", { reason: body.reason, detail: { rule: body.ruleRef, affected: body.affectedIds.length, sessionsEnded, expiresAt: body.expiry.toISOString() } });
    hq.emit("security.contained", { aggregateType: "SECURITY_CASE", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { caseId: row.id } });
    return { type: "SECURITY_CASE", id: row.id, extra: { sessionsEnded } };
  } });
op("POST", "/security/cases/{id}/review", "security.review", { mfa: true, summary: "Record an independent retest or close", resource: "SECURITY_CASE", body: { findings: t.text(4000, 10), residualRisk: z.enum(["NONE", "LOW", "MEDIUM", "HIGH"]), actions: z.array(t.text(500, 3)).max(20), followUpAt: t.time.optional() },
  async run(hq, { body }, row) {
    if (!["CONTAINED", "IN_REVIEW", "RESTORED", "OPEN"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    if ([row.containedBy, row.restoredBy, ...(row.containedBy ? [] : [row.openedBy])].includes(hq.me)) throw hqError("CONFLICT_OF_DUTY", "A person who acted on this case cannot review it");
    if (body.residualRisk !== "NONE" && !body.followUpAt) throw hqError("INVALID_INPUT", "Residual risk needs a follow-up date", { field: "followUpAt" });
    if (body.followUpAt && body.followUpAt <= hq.now) throw hqError("INVALID_INPUT", "Use a future follow-up date", { field: "followUpAt" });
    const contained = row.containmentRule && row.containmentExpiresAt > hq.now && row.state !== "RESTORED";
    const closes = !contained && ["NONE", "LOW"].includes(body.residualRisk);
    await hq.save("SECURITY_CASE", row, { state: closes ? "CLOSED" : "IN_REVIEW", reviewedAt: hq.now, residualRisk: body.residualRisk, followUpAt: body.followUpAt || null });
    const made = await event(hq, row.id, closes ? "CLOSE" : "REVIEW", { reason: body.findings, detail: { residualRisk: body.residualRisk, actions: body.actions } });
    return { type: "SECURITY_CASE", id: row.id, extra: { reviewId: made.id } };
  } });
op("POST", "/security/cases/{id}/restore", "security.restore", { mfa: true, summary: "Restore after independent review", resource: "SECURITY_CASE", body: { evidenceIds: t.ids.min(1), independentReviewRef: t.id, targetScope: z.strictObject({ affectedIds: t.ids.min(1) }) },
  async run(hq, { body }, row) {
    if (!["CONTAINED", "IN_REVIEW"].includes(row.state) || !row.containmentRule) throw hqError("INVALID_TRANSITION");
    if (row.containedBy === hq.me || row.affectedIds.includes(hq.me)) throw hqError("CONFLICT_OF_DUTY", "Someone other than the person who contained it must restore it");
    if (body.targetScope.affectedIds.length !== row.affectedIds.length || body.targetScope.affectedIds.some((id) => !row.affectedIds.includes(id))) throw hqError("INVALID_SCOPE", "Restore exactly what was contained", { field: "targetScope" });
    const review = await hq.db.hqSecurityEvent.findFirst({ where: { id: body.independentReviewRef, caseId: row.id, event: "REVIEW", recordedAt: { gte: row.containedAt } } });
    if (!review || [row.containedBy, ...row.affectedIds].includes(review.actorId)) throw hqError("INCOMPLETE_EVIDENCE", "An independent review of this containment is required");
    await approvals.requireClean(hq, body.evidenceIds);
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "SECURITY_CASE", id: row.id, version: row.version, purpose: "RESTORE", visibility: "RESTRICTED" });
    if (row.containmentRule === "DISABLE_SERVICE_IDENTITY") for (const id of row.affectedIds) {
      const service = await hq.must("SERVICE_IDENTITY", id);
      if (service.disabledReason === `Security containment ${row.id}` && service.expiresAt > hq.now) await hq.save("SERVICE_IDENTITY", service, { state: "ACTIVE", disabledReason: null });
    } else await bumpEpoch(hq.db, { personIds: row.affectedIds });
    await hq.save("SECURITY_CASE", row, { state: "RESTORED", restoredBy: hq.me, restoredAt: hq.now, containmentExpiresAt: hq.now });
    await event(hq, row.id, "RESTORE", { evidenceIds: body.evidenceIds, detail: { reviewId: review.id, restored: row.affectedIds.length } });
    hq.emit("security.restored", { aggregateType: "SECURITY_CASE", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { caseId: row.id } });
    return { type: "SECURITY_CASE", id: row.id };
  } });
op("GET", "/security/metrics", "security.report", { mfa: true, summary: "Time to detect, contain, review and restore", query: { from: t.time, to: t.time },
  async run(hq, { query }) {
    if (query.to <= query.from || query.to - query.from > 366 * DAY) throw hqError("INVALID_INPUT", "Use a period of up to a year", { field: "to" });
    const rows = await hq.db.hqSecurityCase.findMany({ where: { AND: [hq.tenant(resources.get("SECURITY_CASE")), { createdAt: { gte: query.from, lt: query.to } }] }, select: { state: true, severity: true, detectedAt: true, createdAt: true, containedAt: true, reviewedAt: true, restoredAt: true, followUpAt: true } });
    const minutes = (from, to) => { const spans = rows.filter((r) => r[from] && r[to]).map((r) => (r[to] - r[from]) / 60_000); return { cases: spans.length, averageMinutes: spans.length ? Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10 : null }; };
    return { from: query.from.toISOString(), to: query.to.toISOString(), cases: rows.length, open: rows.filter((r) => r.state !== "CLOSED").length, detect: minutes("detectedAt", "createdAt"), contain: minutes("createdAt", "containedAt"), review: minutes("containedAt", "reviewedAt"), restore: minutes("containedAt", "restoredAt"), overdueFollowUps: rows.filter((r) => r.state !== "CLOSED" && r.followUpAt && r.followUpAt < hq.now).length };
  } });

module.exports = { independent };
