"use strict";

// Resolves the verified human behind an Admin session: account -> verified
// link -> active person -> active membership (or group-wide grant) -> one
// selected appointment. Headers only select; they never confer authority.

const { hqError } = require("../hq/request-errors");

const activeTerm = (now, start = "startsAt", end = "endsAt") => ({ [start]: { lte: now }, OR: [{ [end]: null }, { [end]: { gt: now } }] });

async function resolveIdentity(db, { adminUserId, now }) {
  const account = await db.adminUser.findUnique({ where: { id: adminUserId }, select: { id: true, status: true } });
  if (!account || account.status !== "ACTIVE") throw hqError("SESSION_REQUIRED", "This account is not active");
  const links = await db.hqAccountLink.findMany({
    where: { adminUserId, linkStatus: "VERIFIED", validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] },
    include: { personRef: true }, take: 2,
  });
  if (links.length !== 1 || links[0].personRef.status !== "ACTIVE") throw hqError("SCOPE_DENIED", "This account is not set up in HQ yet");
  return links[0].personRef;
}

const memberWhere = (personId, now) => ({ personId, state: "ACTIVE", ...activeTerm(now, "startAt", "endAt") });

// Entities reachable through group-wide grants (Founder, independent alternate).
async function groupGrantEntities(db, personId, now) {
  const where = { personId, revokedAt: null, startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], scopeRef: { relation: "GROUP" }, roleVersionRef: { state: { in: ["PUBLISHED", "RETIRED"] } } };
  // Few people hold one, so the details are read only when there is one.
  if (!(await db.hqGrant.findFirst({ where, select: { id: true } }))) return [];
  const grants = await db.hqGrant.findMany({
    where,
    select: { id: true, entityId: true, appointmentId: true, appointmentRef: { select: { state: true, startsAt: true, endsAt: true } }, entityRef: { select: { groupId: true } } },
  });
  return grants.filter((g) => !g.appointmentRef || (g.appointmentRef.state === "ACTIVE" && g.appointmentRef.startsAt <= now && (!g.appointmentRef.endsAt || g.appointmentRef.endsAt > now)));
}

async function listContexts(db, { adminUserId, now }) {
  const person = await resolveIdentity(db, { adminUserId, now });
  const [members, groupGrants] = await Promise.all([
    db.hqEntityMember.findMany({ where: memberWhere(person.id, now), include: { entityRef: true } }),
    groupGrantEntities(db, person.id, now),
  ]);
  const entities = new Map(members.filter((m) => m.entityRef.state === "ACTIVE").map((m) => [m.entityId, { entity: m.entityRef, member: m }]));
  if (groupGrants.length) {
    for (const entity of await db.hqEntity.findMany({ where: { groupId: { in: groupGrants.map((g) => g.entityRef.groupId) }, state: "ACTIVE" }, orderBy: { code: "asc" }, take: 100 })) {
      if (!entities.has(entity.id)) entities.set(entity.id, { entity, member: null });
    }
  }
  const appointments = await appointmentsOf(db, person.id, now);
  return { person, entities: [...entities.values()], appointments };
}

const appointmentsOf = (db, personId, now, where = {}) => db.hqAppointment.findMany({
  where: { personId, state: { in: ["ACTIVE", "SCHEDULED"] }, ...activeTerm(now), ...where },
  include: { officeRef: { select: { id: true, title: true, kind: true, departmentId: true, unitId: true, founder: true, state: true } } },
  orderBy: [{ home: "desc" }, { startsAt: "asc" }],
});

async function epochOf(db, person, entity) {
  const epochs = await db.hqPolicyEpoch.findMany({ where: { OR: [{ scopeType: "ENTITY", scopeId: entity.id }, { scopeType: "GROUP", scopeId: entity.groupId }] } });
  const of = (type) => epochs.find((e) => e.scopeType === type)?.epoch ?? 1;
  return [person.policyEpoch, of("ENTITY"), of("GROUP")].join(".");
}

async function resolveActor(db, { adminUserId, authSession, entityId, assignmentId, now }) {
  const person = await resolveIdentity(db, { adminUserId, now });
  const [members, groupGrants] = await Promise.all([
    db.hqEntityMember.findMany({ where: { ...memberWhere(person.id, now), ...(entityId ? { entityId } : {}) }, include: { entityRef: true } }),
    groupGrantEntities(db, person.id, now),
  ]);
  const usable = members.filter((m) => m.entityRef.state === "ACTIVE");
  let member = null;
  let entity = null;
  if (entityId) {
    member = usable.find((m) => m.entityId === entityId) || null;
    entity = member?.entityRef || null;
    if (!entity && groupGrants.length) {
      entity = await db.hqEntity.findFirst({ where: { id: entityId, groupId: { in: groupGrants.map((g) => g.entityRef.groupId) }, state: { in: ["ACTIVE", "SUSPENDED"] } } });
    }
    if (!entity) throw hqError("SCOPE_DENIED", "The selected company is not available to you");
  } else {
    if (usable.length !== 1) throw hqError("INVALID_SCOPE", "Select a company first");
    [member] = usable;
    entity = member.entityRef;
  }
  const appointments = (await appointmentsOf(db, person.id, now)).filter((a) => a.officeRef.state === "ACTIVE");
  let assignment = null;
  if (assignmentId) {
    assignment = appointments.find((a) => a.id === assignmentId) || null;
    const groupWide = groupGrants.some((g) => g.appointmentId === assignmentId && g.entityRef.groupId === entity.groupId);
    if (!assignment || (assignment.entityId !== entity.id && !groupWide)) throw hqError("SCOPE_DENIED", "The selected assignment is not active");
  } else {
    const local = appointments.filter((a) => a.entityId === entity.id);
    assignment = local.find((a) => a.home) || (local.length === 1 ? local[0] : null)
      || appointments.find((a) => groupGrants.some((g) => g.appointmentId === a.id && g.entityRef.groupId === entity.groupId)) || null;
  }
  return Object.freeze({
    personId: person.id, personKind: person.kind, displayName: person.displayName, adminUserId,
    entityId: entity.id, groupId: entity.groupId, entityZone: entity.zone, entityCurrency: entity.baseCurrency,
    member, assignment, home: appointments.find((a) => a.home && a.entityId === entity.id) || null, appointments,
    sessionId: authSession?.id || null, mfaVerifiedAt: authSession?.mfaVerifiedAt || null,
    epoch: await epochOf(db, person, entity), now,
  });
}

// Every authority change moves the epoch in its own transaction; cursors,
// queued work and cached projections bound to the old epoch stop working.
async function bumpEpoch(db, { personIds = [], entityId = null, groupId = null }) {
  for (const id of [...new Set(personIds.filter(Boolean))].sort()) {
    await db.hqPerson.update({ where: { id }, data: { policyEpoch: { increment: 1 } } });
  }
  for (const [scopeType, scopeId] of [["ENTITY", entityId], ["GROUP", groupId]]) {
    if (scopeId) await db.hqPolicyEpoch.upsert({ where: { scopeType_scopeId: { scopeType, scopeId } }, create: { scopeType, scopeId, epoch: 2 }, update: { epoch: { increment: 1 }, changedAt: new Date() } });
  }
}

module.exports = { resolveActor, resolveIdentity, epochOf, listContexts, bumpEpoch, activeTerm, memberWhere, appointmentsOf };
