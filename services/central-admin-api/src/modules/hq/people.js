"use strict";

// People helpers shared by HQ domains. Labels only: never contact details.

const { memberWhere, activeTerm } = require("../../shared/auth/hq-actor");
const { hqError } = require("../../shared/hq/request-errors");

async function names(db, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  return new Map((await db.hqPerson.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })).map((p) => [p.id, p.displayName]));
}

// Canonical login account used for legacy Task/Notification projections.
async function accountOf(db, personId, { required = true } = {}) {
  const person = await db.hqPerson.findUnique({ where: { id: personId }, include: { accountLinkPersonIdList: { where: { linkStatus: "VERIFIED", validTo: null }, orderBy: { validFrom: "asc" } } } });
  const id = person?.primaryAccountId || person?.accountLinkPersonIdList[0]?.adminUserId || null;
  if (!id && required) throw hqError("INVALID_SCOPE", "This person has no active account");
  return id;
}
const accountsOf = async (db, personId) => (await db.hqAccountLink.findMany({ where: { personId, linkStatus: "VERIFIED", validTo: null }, select: { adminUserId: true } })).map((l) => l.adminUserId);

const activeAppointments = (db, { entityId, personId, officeId, departmentId, unitIds, at }) => db.hqAppointment.findMany({
  where: {
    ...(entityId ? { entityId } : {}), ...(personId ? { personId } : {}), ...(officeId ? { officeId } : {}), state: { in: ["ACTIVE", "SCHEDULED"] }, ...activeTerm(at),
    ...(departmentId || unitIds ? { officeRef: { ...(departmentId ? { departmentId } : {}), ...(unitIds ? { unitId: { in: unitIds } } : {}) } } : {}),
  },
  include: { officeRef: true, personRef: { select: { id: true, displayName: true, status: true } } },
});

// An active member appointed inside the department (and unit, when given).
async function requireStaff(hq, { personId, departmentId, unitId, field }) {
  await hq.member(personId, { field });
  const appointments = await activeAppointments(hq.db, { entityId: hq.entityId, personId, departmentId, at: hq.now });
  const ok = appointments.some((a) => !unitId || !a.officeRef.unitId || a.officeRef.unitId === unitId || ["HOD", "DEPUTY", "EXECUTIVE", "MANAGER"].includes(a.officeRef.kind));
  if (!ok) throw hqError("INVALID_SCOPE", "This person is not assigned to that department or unit", { field });
  return appointments[0];
}

// People who currently hold `action` over a target, oldest authority first.
async function holders(hq, action, target = {}, { exclude = [], limit = 20 } = {}) {
  const { personPolicy } = require("./requests/approvals");
  const resources = require("../../shared/hq/resources");
  const entity = await hq.db.hqEntity.findUnique({ where: { id: hq.entityId }, select: { groupId: true } });
  const rows = await hq.db.hqGrant.findMany({ where: { AND: [{ personId: { not: null }, revokedAt: null, ...activeTerm(hq.now, "startsAt", "expiresAt"), roleVersionRef: { roleActionRoleVersionIdList: { some: { actionKey: action, effect: "ALLOW" } } } }, { OR: [{ entityId: hq.entityId }, { scopeRef: { relation: "GROUP" }, entityRef: { groupId: entity.groupId } }] }] }, select: { personId: true }, orderBy: { startsAt: "asc" }, take: 500 });
  const found = [];
  const dims = resources.has(target.type) ? resources.get(target.type).dims : { type: target.type, department: "departmentId", unit: "unitId" };
  for (const id of new Set(rows.map((r) => r.personId))) {
    if (exclude.includes(id)) continue;
    const held = await personPolicy(hq, id);
    if (held && !held.policy.restricted && held.policy.match(action, dims, { environment: hq.deps.environment, classification: "INTERNAL", ...target })) found.push(id);
    if (found.length >= limit) break;
  }
  return found;
}

module.exports = { holders, names, accountOf, accountsOf, activeAppointments, requireStaff, memberWhere };
