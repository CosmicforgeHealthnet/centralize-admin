"use strict";

// Appointment lifecycle shared by routes, moves, offboarding and the worker.
// An appointment names a holder; rights come only from grants bound to it and
// end with it, in the same transaction.

const { hqError } = require("../../../shared/hq/request-errors");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const grants = require("../access/grants");
const work = require("../work/service");

const overlapping = (term) => ({ ...(term.endsAt ? { startsAt: { lt: term.endsAt } } : {}), OR: [{ endsAt: null }, { endsAt: { gt: term.startsAt } }] });
const LIVE = { state: { in: ["ACTIVE", "SCHEDULED"] } };

async function appoint(hq, { member, office, home, term, actingForId = null, reason, decisionRef = null, ignoreId = null }) {
  await hq.lockEntity("appointments");
  if (office.state !== "ACTIVE") throw hqError("INVALID_TRANSITION", "This position is closed");
  if (office.departmentId) {
    const department = await hq.db.hqDepartment.findUnique({ where: { id: office.departmentId } });
    if (!["ACTIVE", "PLANNED"].includes(department.status)) throw hqError("INVALID_TRANSITION", "An inactive department cannot take staff");
  }
  if (office.unitId && (await hq.db.hqUnit.findUnique({ where: { id: office.unitId } })).status !== "ACTIVE") throw hqError("INVALID_TRANSITION", "An inactive unit cannot take staff");
  if (member.endAt && (!term.endsAt || term.endsAt > member.endAt)) throw hqError("INVALID_SCOPE", "The term cannot outlast the membership", { field: "term.endsAt" });
  const clash = { ...LIVE, ...overlapping(term), ...(ignoreId ? { id: { not: ignoreId } } : {}) };
  if (actingForId) {
    const principal = await hq.db.hqAppointment.findFirst({ where: { id: actingForId, entityId: hq.entityId, officeId: office.id, ...LIVE } });
    if (!principal) throw hqError("INVALID_SCOPE", "Acting cover must name the current holder of this office", { field: "actingForId" });
    if (!term.endsAt) throw hqError("INVALID_SCOPE", "Acting cover needs an end date", { field: "term.endsAt" });
    if (principal.personId === member.personId) throw hqError("CONFLICT_OF_DUTY", "A person cannot act for themselves");
  } else if (await hq.db.hqAppointment.count({ where: { ...clash, officeId: office.id, actingForId: null } }) >= office.seats) throw hqError("CONFLICTING_TERM", "Every seat in this office is taken for that period");
  if (await hq.db.hqAppointment.findFirst({ where: { ...clash, officeId: office.id, personId: member.personId } })) throw hqError("CONFLICTING_TERM", "This person already holds this office in that period");
  if (home && await hq.db.hqAppointment.findFirst({ where: { ...clash, memberId: member.id, home: true } })) throw hqError("CONFLICTING_TERM", "This person already has a home assignment in that period", { field: "home" });
  const row = await hq.create("APPOINTMENT", { memberId: member.id, personId: member.personId, officeId: office.id, home, actingForId, startsAt: term.startsAt, endsAt: term.endsAt || null, decisionRef, reason, state: term.startsAt > hq.now ? "SCHEDULED" : "ACTIVE" });
  await bumpEpoch(hq.db, { personIds: [member.personId] });
  hq.emit("appointment.changed", { aggregateType: "APPOINTMENT", aggregateId: row.id, payload: { personId: member.personId, recipients: [member.personId], title: "You have a new assignment" } });
  return row;
}

// Immediate close. Future ends only set the date; authority stops at the date
// by evaluation and the worker then records the closing effects.
async function end(hq, row, { effectiveAt, successorId = null, reason, releaseWork = true }) {
  if (!["ACTIVE", "SCHEDULED"].includes(row.state)) throw hqError("INVALID_TRANSITION", "This appointment already ended");
  if (effectiveAt > hq.now) {
    await hq.save("APPOINTMENT", row, { endsAt: effectiveAt, endReason: reason });
    hq.emit("appointment.changed", { aggregateType: "APPOINTMENT", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { close: true, appointmentId: row.id, successorId }, nextAt: effectiveAt });
    return { row, moved: [], unassigned: [], scheduled: true };
  }
  const office = await hq.db.hqOffice.findUnique({ where: { id: row.officeId } });
  const started = row.startsAt < hq.now;
  // A boundary never lands before the start; an unstarted term is cancelled.
  const next = await hq.save("APPOINTMENT", row, started ? { state: "ENDED", endsAt: row.endsAt && row.endsAt < hq.now ? row.endsAt : hq.now, endReason: reason } : { state: "CANCELLED", endReason: reason });
  for (const g of await hq.db.hqGrant.findMany({ where: { appointmentId: row.id, revokedAt: null } })) await grants.revoke(hq, g, "Assignment ended");
  for (const l of await hq.db.hqReportingLine.findMany({ where: { OR: [{ fromAppointmentId: row.id }, { toAppointmentId: row.id, kind: "LINE" }], validTo: null } })) await hq.save("REPORTING_LINE", l, { validTo: l.validFrom < hq.now ? hq.now : l.validFrom, endReason: "Assignment ended" });
  for (const s of await hq.db.hqRequestStep.findMany({ where: { entityId: hq.entityId, claimedBy: row.personId, state: "CLAIMED" } })) await hq.save("STEP", s, { state: "READY", claimedBy: null, claimedAt: null });
  let result = { moved: [], unassigned: [] };
  if (releaseWork && office.departmentId) {
    const still = await hq.db.hqAppointment.findFirst({ where: { personId: row.personId, entityId: hq.entityId, ...LIVE, startsAt: { lte: hq.now }, OR: [{ endsAt: null }, { endsAt: { gt: hq.now } }], officeRef: { departmentId: office.departmentId } } });
    if (!still) result = await work.release(hq, { personId: row.personId, departmentId: office.departmentId, successorId, reason: "Assignment ended" });
  }
  await bumpEpoch(hq.db, { personIds: [row.personId] });
  hq.emit("appointment.changed", { aggregateType: "APPOINTMENT", aggregateId: row.id, aggregateVersion: next.version, payload: { personId: row.personId } });
  return { row: next, ...result };
}

module.exports = { appoint, end, overlapping };
