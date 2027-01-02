"use strict";

// W34/W35: legal matters, clauses and the company secretariat. A matter is
// visible only to its own members; the requester sees the shareable result.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const approvals = require("../requests/approvals");
const { liveAt } = require("../corporate");
const { holders, names } = require("../people");

const inMatter = (personId, now) => ({ matterMemberMatterIdList: { some: { personId, ...liveAt(now) } } });
resources.define("MATTER", {
  model: "HqMatter", status: "state", readAction: "legal.read", tenant: false, scopeWhere: (hq) => ({ entityId: hq.entityId, ...(hq.me ? inMatter(hq.me, hq.now) : {}) }), dims: { self: [inMatter] },
  include: { matterMemberMatterIdList: { select: { personId: true, role: true, validFrom: true, validTo: true } } },
  fields: ["type", "clientOfficeId", "targetType", "targetId", "dueAt", "clearedVersionId", "createdAt", "updatedAt"], actions: { "legal.manage": ["OPENED", "IN_REVIEW", "NEGOTIATION", "RETURNED", "ESCALATED", "CLEARED"], "legal.decide": ["OPENED", "IN_REVIEW", "NEGOTIATION", "ESCALATED"] },
  extend: async (row, hq) => {
    const role = row.matterMemberMatterIdList.find((m) => m.personId === hq.me && (!m.validTo || m.validTo > hq.now))?.role;
    const counsel = role && role !== "REQUESTER";
    const events = await hq.db.hqMatterEvent.findMany({ where: { matterId: row.id }, orderBy: { recordedAt: "asc" }, take: 200 });
    return {
      myRole: role || null, ...(counsel ? { counterpartyRef: row.counterpartyRef, summary: row.summary, classification: row.classification, ownerId: row.ownerId, requesterId: row.requesterId, clearanceDigest: row.clearanceDigest } : {}),
      chronology: events.filter((e) => counsel || e.publicNote).map((e) => ({ at: e.recordedAt, event: e.event, note: e.publicNote, ...(counsel ? { restrictedNote: e.restrictedNote, recordVersionId: e.recordVersionId, evidenceIds: e.evidenceIds, exceptions: e.exceptions } : {}) })),
    };
  },
});
resources.define("MATTER_MEMBER", { model: "HqMatterMember", status: null, readAction: "legal.read", fields: ["matterId", "role", "validFrom", "validTo"] });
resources.define("MATTER_EVENT", { model: "HqMatterEvent", status: null, readAction: "legal.read", fields: ["matterId", "event", "publicNote", "recordedAt"] });
resources.define("CLAUSE", { model: "HqClauseVersion", status: null, readAction: "clause.read", label: "code", fields: ["code", "category", "jurisdiction", "revision", "recordVersionId", "validFrom", "validTo", "limits", "updatedAt"] });
resources.define("FILING", { model: "HqFiling", status: "state", readAction: "secretariat.read", dims: { self: ["ownerId"] }, fields: ["obligationId", "recordVersionId", "recipientRef", "dueAt", "ownerId", "receiptEvidenceId", "receiptReference", "receivedAt", "updatedAt"], actions: { "filing.manage": ["ASSIGNED", "SUBMITTED"] } });

const TYPES = ["CONTRACT", "CLAIM", "DISPUTE", "ADVICE", "REGULATORY"];
op("POST", "/legal/matters", "legal.intake", { summary: "Open a legal matter", body: { type: z.enum(TYPES), clientOfficeId: t.id, counterpartyRef: t.reference.optional(), targetRef: t.ref, dueAt: t.time, summary: t.text(2000, 10) },
  async run(hq, { body }) {
    const office = await hq.must("OFFICE", body.clientOfficeId, { where: { state: "ACTIVE" }, field: "clientOfficeId" });
    hq.require("legal.intake", { type: "MATTER_INTAKE", departmentId: office.departmentId, unitId: office.unitId });
    const target = await hq.ref(body.targetRef, { types: ["RECORD", "ENTITY", "BUSINESS", "WORK", "REQUEST", "OBLIGATION", "DEPARTMENT"] });
    if (body.dueAt <= hq.now) throw hqError("INVALID_INPUT", "Use a future due date", { field: "dueAt" });
    const counsel = await holders(hq, "legal.manage", { type: "MATTER_INTAKE" }, { exclude: [hq.me], limit: 20 });
    if (!counsel.length) throw hqError("ROUTE_UNAVAILABLE", "No legal counsel is appointed in this company");
    const load = await hq.db.hqMatter.groupBy({ by: ["ownerId"], where: { entityId: hq.entityId, ownerId: { in: counsel }, state: { not: "CLOSED" } }, _count: true });
    const ownerId = counsel.sort((a, b) => (load.find((l) => l.ownerId === a)?._count || 0) - (load.find((l) => l.ownerId === b)?._count || 0))[0];
    const row = await hq.create("MATTER", { entityId: hq.entityId, type: body.type, clientOfficeId: office.id, counterpartyRef: body.counterpartyRef || null, targetType: body.targetRef.type, targetId: target.id, summary: body.summary, ownerId, requesterId: hq.me, dueAt: body.dueAt });
    await hq.create("MATTER_MEMBER", { matterId: row.id, personId: ownerId, role: "COUNSEL", validFrom: hq.now });
    await hq.create("MATTER_MEMBER", { matterId: row.id, personId: hq.me, role: "REQUESTER", validFrom: hq.now });
    await hq.create("MATTER_EVENT", { matterId: row.id, event: "OPENED", officeId: office.id, publicNote: "Matter opened", evidenceIds: [], exceptions: [] });
    hq.emit("matter.changed", { aggregateType: "MATTER", aggregateId: row.id, payload: { recipients: [ownerId], title: "A legal matter was assigned to you", resource: { type: "MATTER", id: row.id } } });
    return { type: "MATTER", id: row.id, created: true };
  } });
op("GET", "/legal/matters", "legal.read", { summary: "Your assigned matters", list: true, query: { kind: z.enum(TYPES).optional(), status: z.enum(["OPENED", "IN_REVIEW", "NEGOTIATION", "CLEARED", "RETURNED", "ESCALATED", "CLOSED"]).optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("MATTER", { query, sort: { field: "dueAt", dir: "asc" }, where: { ...(query.kind ? { type: query.kind } : {}), ...(query.status ? { state: query.status } : {}), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}) } }) });
op("GET", "/legal/matters/{id}", "legal.read", { mfa: true, summary: "Authorized chronology", resource: "MATTER", run: (hq, _i, row) => hq.present("MATTER", row) });

const counselOnly = (hq, row) => {
  const mine = row.matterMemberMatterIdList.find((m) => m.personId === hq.me && (!m.validTo || m.validTo > hq.now));
  if (!mine || mine.role === "REQUESTER") throw hqError("SCOPE_DENIED", "Only assigned counsel can act on this matter");
};
op("POST", "/legal/matters/{id}/events", "legal.manage", { mfa: true, summary: "Record negotiation, advice or a decision", resource: "MATTER", body: { event: z.enum(["NEGOTIATE", "ADVISE", "DECIDE", "ASSIGN_COUNSEL", "CLOSE", "REOPEN"]), actorOffice: t.id, revisionRef: t.id.optional(), reason: t.reason, evidenceIds: t.ids, publicNote: t.text(1000).optional(), memberId: t.id.optional() },
  async run(hq, { body }, row) {
    counselOnly(hq, row);
    if ((row.state === "CLOSED") !== (body.event === "REOPEN")) throw hqError("INVALID_TRANSITION");
    if (!(await hq.db.hqAppointment.findFirst({ where: { personId: hq.me, officeId: body.actorOffice, state: "ACTIVE" } }))) throw hqError("INVALID_SCOPE", "You do not hold that office", { field: "actorOffice" });
    if (body.revisionRef) await hq.must("RECORD_VERSION", body.revisionRef, { field: "revisionRef" });
    await approvals.requireClean(hq, body.evidenceIds);
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "MATTER", id: row.id, version: row.version, purpose: body.event, visibility: "RESTRICTED" });
    if (body.event === "ASSIGN_COUNSEL") {
      if (!body.memberId || !(await holders(hq, "legal.manage", { type: "MATTER_INTAKE" }, { limit: 50 })).includes(body.memberId)) throw hqError("INVALID_SCOPE", "Name appointed counsel", { field: "memberId" });
      if (body.memberId === row.requesterId) throw hqError("CONFLICT_OF_DUTY");
      if (row.matterMemberMatterIdList.some((m) => m.personId === body.memberId && !m.validTo)) throw hqError("CONFLICTING_TERM", "Already assigned");
      await hq.create("MATTER_MEMBER", { matterId: row.id, personId: body.memberId, role: "COUNSEL", validFrom: hq.now });
    }
    await hq.create("MATTER_EVENT", { matterId: row.id, event: body.event, officeId: body.actorOffice, recordVersionId: body.revisionRef || null, restrictedNote: body.reason, publicNote: body.publicNote || null, evidenceIds: body.evidenceIds, exceptions: [] });
    await hq.save("MATTER", row, { state: { NEGOTIATE: "NEGOTIATION", ADVISE: "IN_REVIEW", DECIDE: "IN_REVIEW", CLOSE: "CLOSED", REOPEN: "IN_REVIEW" }[body.event] });
    if (body.publicNote || body.event === "CLOSE") hq.emit("matter.changed", { aggregateType: "MATTER", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { recipients: [row.requesterId], title: "Your legal matter was updated", resource: { type: "MATTER", id: row.id } } });
    return { type: "MATTER", id: row.id };
  } });
op("POST", "/legal/matters/{id}/clearance", "legal.decide", { mfa: true, summary: "Clear or return exact terms", resource: "MATTER", body: { choice: z.enum(["CLEARED", "RETURN", "ESCALATE"]), exactVersionId: t.id, exceptions: z.array(t.text(500, 3)).max(50) },
  async run(hq, { body }, row) {
    counselOnly(hq, row);
    if (row.requesterId === hq.me) throw hqError("CONFLICT_OF_DUTY");
    if (["CLOSED", "CLEARED"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    const version = await hq.db.hqRecordVersion.findFirst({ where: { id: body.exactVersionId, entityId: hq.entityId }, include: { recordRef: true } });
    if (!version || version.recordRef.currentRevision !== version.revision) throw hqError("POLICY_CHANGED", "Clearance applies only to the latest terms");
    if (row.targetType === "RECORD" && row.targetId !== version.recordId) throw hqError("INVALID_SCOPE", "Those terms belong to another record", { field: "exactVersionId" });
    await hq.create("MATTER_EVENT", { matterId: row.id, event: body.choice, recordVersionId: version.id, publicNote: { CLEARED: "Terms cleared", RETURN: "Terms returned for changes", ESCALATE: "Escalated for further review" }[body.choice], evidenceIds: [], exceptions: body.exceptions });
    await hq.save("MATTER", row, { state: { CLEARED: "CLEARED", RETURN: "RETURNED", ESCALATE: "ESCALATED" }[body.choice], ...(body.choice === "CLEARED" ? { clearedVersionId: version.id, clearanceDigest: version.digest } : { clearedVersionId: null, clearanceDigest: null }) });
    hq.emit("matter.changed", { aggregateType: "MATTER", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { recipients: [row.requesterId], title: "Your legal matter has a result", resource: { type: "MATTER", id: row.id } } });
    return { type: "MATTER", id: row.id };
  } });

op("GET", "/legal/clauses", "clause.read", { summary: "Approved wording", list: true, query: { category: t.label(80).optional(), jurisdiction: t.label(80).optional(), at: t.time.optional() },
  run: (hq, { query }) => hq.list("CLAUSE", { query, where: { ...(query.category ? { category: query.category } : {}), ...(query.jurisdiction ? { jurisdiction: query.jurisdiction } : {}), ...liveAt(query.at || hq.now) } }) });
op("POST", "/legal/clauses", "clause.manage", { mfa: true, summary: "Publish an approved clause version", body: { code: t.code, jurisdiction: t.label(80), recordVersionId: t.id, term: t.term, approvalRef: t.id, category: t.label(80).optional(), limits: t.text(1000).optional() },
  async run(hq, { body }) {
    hq.require("clause.manage", { type: "CLAUSE" });
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    await hq.must("RECORD_VERSION", body.recordVersionId, { field: "recordVersionId" });
    const last = await hq.db.hqClauseVersion.findFirst({ where: { entityId: hq.entityId, code: body.code, jurisdiction: body.jurisdiction }, orderBy: { revision: "desc" } });
    if (last && (!last.validTo || last.validTo > body.term.startsAt)) {
      if (last.validFrom >= body.term.startsAt) throw hqError("CONFLICTING_TERM");
      await hq.save("CLAUSE", last, { validTo: body.term.startsAt });
    }
    const row = await hq.create("CLAUSE", { code: body.code, category: body.category || null, jurisdiction: body.jurisdiction, revision: (last?.revision || 0) + 1, recordVersionId: body.recordVersionId, validFrom: body.term.startsAt, validTo: body.term.endsAt || null, limits: body.limits || null, approvalRef: body.approvalRef });
    return { type: "CLAUSE", id: row.id, created: true };
  } });

// --- Secretariat ---------------------------------------------------------------
op("GET", "/secretariat/register", "secretariat.read", { summary: "Statutory register", query: { bodyId: t.id.optional(), entityId: t.id.optional(), at: t.time.optional() },
  async run(hq, { query }) {
    if (query.entityId && query.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "Select that company first", { field: "entityId" });
    const at = query.at || hq.now;
    const where = { entityId: hq.entityId };
    const [seats, mandates, meetings, filings] = await Promise.all([
      hq.db.hqBodySeat.findMany({ where: { ...where, ...(query.bodyId ? { bodyId: query.bodyId } : {}), ...liveAt(at) }, include: { bodyRef: { select: { name: true } } }, take: 100 }),
      hq.db.hqMandate.findMany({ where: { ...where, ...liveAt(at) }, take: 100, select: { id: true, officeId: true, category: true, actions: true, validFrom: true, validTo: true, resolutionId: true } }),
      hq.db.hqMeeting.findMany({ where: { ...where, ...(query.bodyId ? { bodyId: query.bodyId } : {}), state: { in: ["SCHEDULED", "OPEN"] } }, take: 50, orderBy: { scheduledAt: "asc" }, select: { id: true, bodyId: true, scheduledAt: true, state: true } }),
      hq.db.hqFiling.findMany({ where: { ...where, state: { in: ["ASSIGNED", "SUBMITTED", "REJECTED"] } }, take: 100, orderBy: { dueAt: "asc" }, select: { id: true, obligationId: true, dueAt: true, state: true, ownerId: true } }),
    ]);
    const people = await names(hq.db, seats.map((s) => s.personId));
    return { data: plain({ seats: seats.map((s) => ({ id: s.id, body: s.bodyRef.name, position: s.position, personId: s.personId, name: people.get(s.personId), since: s.validFrom, until: s.validTo })), mandates, meetings, pendingFilings: filings }), meta: { asOf: at.toISOString(), coverage: [seats, mandates, filings].some((l) => l.length === 100) ? "PARTIAL" : "COMPLETE", nextCursor: null } };
  } });
op("POST", "/secretariat/filings", "filing.manage", { mfa: true, summary: "Assign a filing", body: { obligationId: t.id, recordVersionId: t.id, recipientRef: t.reference, dueAt: t.time, ownerId: t.id.optional() },
  async run(hq, { body }) {
    hq.require("filing.manage", { type: "FILING" });
    const obligation = await hq.must("OBLIGATION", body.obligationId, { where: { status: { in: ["OPEN", "REJECTED"] } }, field: "obligationId" });
    const version = await hq.db.hqRecordVersion.findFirst({ where: { id: body.recordVersionId, entityId: hq.entityId, signedAt: { not: null } } });
    if (!version) throw hqError("INCOMPLETE_EVIDENCE", "A filing uses a signed official version", { field: "recordVersionId" });
    const ownerId = body.ownerId || obligation.ownerId;
    await hq.member(ownerId, { field: "ownerId" });
    if (await hq.db.hqFiling.findFirst({ where: { obligationId: obligation.id, state: { in: ["ASSIGNED", "SUBMITTED"] } } })) throw hqError("CONFLICTING_TERM", "This obligation already has an open filing");
    const row = await hq.create("FILING", { obligationId: obligation.id, recordVersionId: version.id, recipientRef: body.recipientRef, dueAt: body.dueAt, ownerId });
    hq.emit("filing.changed", { aggregateType: "FILING", aggregateId: row.id, payload: { recipients: [ownerId], title: "A filing was assigned to you", resource: { type: "FILING", id: row.id } } });
    return { type: "FILING", id: row.id, created: true };
  } });
op("POST", "/secretariat/filings/{id}/receipt", "filing.manage", { mfa: true, summary: "Record submission or the registry result", resource: "FILING", body: { result: z.enum(["SUBMITTED", "ACCEPTED", "REJECTED"]), evidenceId: t.id, reference: t.reference, receivedAt: t.time },
  async run(hq, { body }, row) {
    if (!(body.result === "SUBMITTED" ? ["ASSIGNED"] : ["ASSIGNED", "SUBMITTED"]).includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (body.receivedAt > hq.now) throw hqError("INVALID_INPUT", "A receipt cannot be in the future", { field: "receivedAt" });
    await approvals.requireClean(hq, [body.evidenceId]);
    await approvals.linkEvidence(hq, [body.evidenceId], { type: "FILING", id: row.id, version: row.version, purpose: body.result });
    await hq.save("FILING", row, { state: body.result, receiptEvidenceId: body.evidenceId, receiptReference: body.reference, receivedAt: body.receivedAt });
    const obligation = await hq.raw("OBLIGATION", row.obligationId, { lock: true });
    // A rejected filing leaves the obligation unresolved.
    await hq.save("OBLIGATION", obligation, { status: body.result, evidenceId: body.evidenceId });
    await hq.create("OBLIGATION_EVENT", { obligationId: obligation.id, event: { SUBMITTED: "SUBMIT", ACCEPTED: "ACCEPT", REJECTED: "REJECT" }[body.result], occurrence: obligation.occurrence, reason: body.reference, evidenceIds: [body.evidenceId] });
    return { type: "FILING", id: row.id };
  } });
op("GET", "/secretariat/metrics", "secretariat.report", { summary: "Secretariat workload", query: { from: t.time, to: t.time },
  async run(hq, { query }) {
    const where = { entityId: hq.entityId };
    const [missing, unsigned, unresolved, due, accepted, rejected] = await Promise.all([
      hq.db.hqRecord.count({ where: { ...where, currentRevision: 0, createdAt: { gte: query.from, lt: query.to } } }), hq.db.hqResolution.count({ where: { ...where, outcome: "PASSED", signedVersionId: null } }), hq.db.hqResolution.count({ where: { ...where, outcome: { in: ["PENDING", "UNRESOLVED"] }, state: { not: "SUPERSEDED" } } }),
      hq.db.hqObligation.count({ where: { ...where, status: { in: ["OPEN", "REJECTED"] }, dueAt: { gte: query.from, lt: query.to } } }), hq.db.hqFiling.count({ where: { ...where, state: "ACCEPTED", receivedAt: { gte: query.from, lt: query.to } } }), hq.db.hqFiling.count({ where: { ...where, state: "REJECTED", receivedAt: { gte: query.from, lt: query.to } } }),
    ]);
    return { data: { recordsWithoutContent: missing, passedAwaitingSignature: unsigned, openResolutions: unresolved, registrationsDue: due, filingsAccepted: accepted, filingsRejected: rejected }, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: null } };
  } });

module.exports = {};
