"use strict";

// W02/W03: bodies, seats, meetings, votes, official records, holds and
// mandates. Voting authority and operational access stay independent: a vote
// needs a seat frozen at the meeting, never a grant.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { Decimal, plain } = require("../../../shared/hq/values");
const approvals = require("../requests/approvals");
const { reviewDraft, liveAt } = require("../corporate");
const { activeAppointments, names } = require("../people");

const seated = (path) => (personId, now) => { const live = { bodySeatBodyIdList: { some: { personId, ...liveAt(now) } } }; return path ? { [path]: live } : live; };
const seats = { bodySeatBodyIdList: { select: { id: true, personId: true, position: true, votingWeight: true, validFrom: true, validTo: true } } };
resources.define("BODY", { model: "HqBody", readAction: "body.read", label: "name", dims: { assigned: [seated()] }, include: seats, fields: ["kind", "name", "chairId", "secretaryId", "quorumRule", "votingRule", "policyRef", "policyVersion", "updatedAt"], actions: { "body.manage": ["ACTIVE"] },
  extend: async (row, hq) => { const people = await names(hq.db, [row.chairId, row.secretaryId, ...row.bodySeatBodyIdList.map((s) => s.personId)]); return { chairName: people.get(row.chairId), secretaryName: people.get(row.secretaryId), seats: row.bodySeatBodyIdList.filter((s) => s.validFrom <= hq.now && (!s.validTo || s.validTo > hq.now)).map((s) => ({ id: s.id, personId: s.personId, name: people.get(s.personId), position: s.position, votingWeight: plain(s.votingWeight) })) }; } });
resources.define("SEAT", { model: "HqBodySeat", status: null, readAction: "body.read", dims: { self: ["personId"] }, fields: ["bodyId", "personId", "position", "votingWeight", "validFrom", "validTo", "appointmentRef", "endDecisionRef", "updatedAt"] });
resources.define("MEETING", { model: "HqMeeting", status: "state", readAction: "meeting.read", dims: { assigned: [seated("bodyRef")] }, include: { bodyRef: { include: seats } }, fields: ["bodyId", "scheduledAt", "agenda", "agendaRevision", "recordRefs", "openedAt", "closedAt", "minutesVersionId", "updatedAt"], actions: { "meeting.manage": ["SCHEDULED", "OPEN"], "motion.manage": ["OPEN"] },
  extend: async (row, hq) => ({ body: { id: row.bodyRef.id, name: row.bodyRef.name }, motions: plain(await hq.db.hqResolution.findMany({ where: { meetingId: row.id }, select: { id: true, agendaItem: true, motionVersion: true, state: true, outcome: true }, orderBy: { createdAt: "asc" } })), attendance: row.frozenSeats ? { eligible: row.frozenSeats.length, present: row.frozenSeats.filter((s) => s.present).length } : null }) });
resources.define("MOTION", { model: "HqResolution", status: "state", readAction: "motion.read", dims: { assigned: [(p, now) => ({ meetingRef: seated("bodyRef")(p, now) })] }, include: { meetingRef: { include: { bodyRef: { include: seats } } } },
  fields: ["meetingId", "agendaItem", "motion", "motionVersion", "scope", "reservedClass", "effectiveAt", "outcome", "signatureRequired", "signedVersionId", "minutesVersionId", "decidedAt", "updatedAt"], actions: { "motion.vote": ["VOTING"], "motion.decide": ["VOTING"] },
  extend: async (row, hq) => {
    const ballots = await hq.db.hqBallot.findMany({ where: { resolutionId: row.id } });
    const decided = row.state !== "VOTING" && row.state !== "PROPOSED";
    return { enacted: enacted(row, hq.now), tally: decided ? row.tally : { cast: ballots.length, eligible: (row.meetingRef.frozenSeats || []).length }, conflicts: ballots.filter((b) => b.choice === "RECUSED").length, myVote: ballots.find((b) => b.personId === hq.me)?.choice || null };
  } });
resources.define("BALLOT", { model: "HqBallot", status: null, readAction: "motion.read", fields: ["resolutionId", "choice", "recordedAt"] });
resources.define("RECORD", { model: "HqRecord", status: "state", readAction: "record.read", label: "title", search: ["title"], dims: { self: ["ownerId"], classification: "classification", classes: ["INTERNAL", "CONFIDENTIAL", "RESTRICTED"] }, fields: ["kind", "ownerId", "title", "classification", "currentRevision", "signedVersionId", "requestId", "retentionClass", "expiresAt", "updatedAt"], actions: { "record.edit": ["DRAFT", "APPROVED", "SIGNED"], "record.submit": ["DRAFT"], "record.sign": ["IN_REVIEW", "APPROVED"], "record.archive": ["APPROVED", "SIGNED"] } });
resources.define("RECORD_VERSION", { model: "HqRecordVersion", status: null, readAction: "record.read", fields: ["recordId", "revision", "evidenceId", "digest", "reason", "effectiveAt", "signatoryId", "mandateId", "signatureEvidenceId", "signedAt", "createdAt"] });
resources.define("HOLD", { model: "HqHold", status: null, readAction: "hold.read", fields: ["resourceKind", "resourceId", "issuedBy", "authorityRef", "reason", "releasedBy", "releasedAt", "releaseReason", "createdAt", "updatedAt"], actions: { "hold.release": true } });
resources.define("MANDATE", { model: "HqMandate", status: "state", readAction: "mandate.read", fields: ["officeId", "personId", "actions", "category", "currency", "perItem", "periodCap", "period", "alternateId", "exclusions", "validFrom", "validTo", "resolutionId", "updatedAt"], actions: { "mandate.manage": ["ACTIVE"] } });

// A motion confers authority only once passed, signed and in effect.
const enacted = (row, now) => row.outcome === "PASSED" && Boolean(row.signedVersionId) && row.effectiveAt <= now && row.state !== "SUPERSEDED";
async function requireResolution(hq, id, { reservedClass, field = "resolutionId" }) {
  const row = await hq.db.hqResolution.findFirst({ where: { id, entityId: hq.entityId } });
  if (!row || !enacted(row, hq.now)) throw hqError("INCOMPLETE_EVIDENCE", "An enacted and signed resolution is required", { field });
  if (reservedClass && row.reservedClass !== reservedClass) throw hqError("INCOMPLETE_EVIDENCE", `The resolution must be of class ${reservedClass}`, { field });
  return row;
}

// --- Bodies and seats -----------------------------------------------------------
const quorumRule = z.strictObject({ type: z.enum(["COUNT", "PERCENT"]), value: t.int(1, 100), recusalReducesEligible: z.boolean() });
const votingRule = z.strictObject({ threshold: z.enum(["MAJORITY", "TWO_THIRDS", "THREE_QUARTERS", "UNANIMOUS"]), basis: z.enum(["VOTES_CAST", "ELIGIBLE"]), tie: z.enum(["UNRESOLVED", "FAILS"]).optional() });
op("GET", "/bodies", "body.read", { summary: "Governing bodies", list: true, query: { kind: t.label(60).optional(), asOf: t.time.optional() }, run: (hq, { query }) => hq.list("BODY", { query, where: { ...(query.kind ? { kind: query.kind } : {}), ...(query.asOf ? { createdAt: { lte: query.asOf } } : { status: "ACTIVE" }) },
  map: async (row) => {
    const at = query.asOf || hq.now;
    const view = await resources.get("BODY").extend(row, { db: hq.db, now: at });
    if (!hq.policy.has("mandate.read")) return view;
    // Mandates this body resolved, still in force at that time.
    const mandates = await hq.db.hqMandate.findMany({ where: { entityId: hq.entityId, resolutionRef: { meetingRef: { bodyId: row.id } }, ...liveAt(at) }, select: { id: true, officeId: true, category: true, actions: true, validFrom: true, validTo: true }, take: 100 });
    return { ...view, mandates: plain(mandates) };
  } }) });
op("POST", "/bodies", "body.manage", { mfa: true, controlled: true, summary: "Constitute a governing body", body: { kind: t.label(60), name: t.name, chairId: t.id, secretaryId: t.id, quorumRule: quorumRule.optional(), votingRule: votingRule.optional(), policyRef: t.reference },
  async check(hq, { body }) {
    hq.require("body.manage", { type: "BODY" });
    await hq.member(body.chairId, { field: "chairId" });
    await hq.member(body.secretaryId, { field: "secretaryId" });
    if (body.chairId === body.secretaryId) throw hqError("CONFLICT_OF_DUTY", "The chair and secretary must be different people", { field: "secretaryId" });
  },
  async run(hq, { body }) {
    const row = await hq.create("BODY", { kind: body.kind, name: body.name, chairId: body.chairId, secretaryId: body.secretaryId, quorumRule: body.quorumRule, votingRule: body.votingRule, policyRef: body.policyRef });
    return { type: "BODY", id: row.id, created: true };
  } });
op("POST", "/bodies/{id}/seats", "body.manage", { mfa: true, summary: "Appoint a seat", resource: "BODY", body: { personId: t.id, position: t.label(80), weight: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/).refine((v) => Number(v) > 0, "Use a positive weight"), term: t.term, decisionRef: t.id },
  async run(hq, { body }, row) {
    if (row.status !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    await hq.member(body.personId, { at: body.term.startsAt > hq.now ? body.term.startsAt : hq.now });
    await approvals.consumeApproval(hq, body.decisionRef, { row, body });
    const clash = await hq.db.hqBodySeat.findFirst({ where: { bodyId: row.id, OR: [{ personId: body.personId }, { position: body.position }], AND: [{ OR: [{ validTo: null }, { validTo: { gt: body.term.startsAt } }] }, ...(body.term.endsAt ? [{ validFrom: { lt: body.term.endsAt } }] : [])] } });
    if (clash) throw hqError("CONFLICTING_TERM", "This person or position already has a seat in that period");
    const seat = await hq.create("SEAT", { bodyId: row.id, personId: body.personId, position: body.position, votingWeight: body.weight, validFrom: body.term.startsAt, validTo: body.term.endsAt || null, appointmentRef: body.decisionRef });
    return { type: "SEAT", id: seat.id, created: true };
  } });
op("POST", "/seats/{id}/end", "body.manage", { mfa: true, summary: "End a seat", resource: "SEAT", body: { effectiveAt: t.time, reason: t.reason, decisionRef: t.id },
  async run(hq, { body }, row) {
    if ((row.validTo && row.validTo <= hq.now) || body.effectiveAt <= row.validFrom) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, body.decisionRef, { row });
    await hq.save("SEAT", row, { validTo: body.effectiveAt, endDecisionRef: body.decisionRef });
    return { type: "SEAT", id: row.id };
  } });

// --- Meetings and motions ------------------------------------------------------------
op("GET", "/meetings", "meeting.read", { summary: "Meetings of one body", list: true, query: { bodyId: t.id, from: t.time.optional(), to: t.time.optional() },
  run: (hq, { query }) => hq.list("MEETING", { query, sort: { field: "scheduledAt", dir: "desc" }, where: { bodyId: query.bodyId, scheduledAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lt: query.to } : {}) } } }) });
op("POST", "/meetings", "meeting.manage", { summary: "Schedule a meeting", body: { bodyId: t.id, scheduledAt: t.time, agenda: z.array(t.label(200)).min(1).max(50), recordRefs: t.ids },
  async run(hq, { body }) {
    hq.require("meeting.manage", { type: "MEETING" });
    await hq.must("BODY", body.bodyId, { where: { status: "ACTIVE" }, field: "bodyId" });
    for (const id of body.recordRefs) await hq.load("RECORD", id);
    const row = await hq.create("MEETING", { bodyId: body.bodyId, scheduledAt: body.scheduledAt, agenda: body.agenda, recordRefs: body.recordRefs });
    return { type: "MEETING", id: row.id, created: true };
  } });
op("POST", "/meetings/{id}/open", "meeting.manage", { mfa: true, summary: "Open and freeze seats", resource: "MEETING", body: { attendeeIds: t.ids, declarations: z.array(z.strictObject({ personId: t.id, agendaItem: t.label(200), conflict: t.text(500, 3) })).max(100) },
  async run(hq, { body }, row) {
    if (row.state !== "SCHEDULED") throw hqError("INVALID_TRANSITION");
    const live = row.bodyRef.bodySeatBodyIdList.filter((s) => s.validFrom <= hq.now && (!s.validTo || s.validTo > hq.now));
    if (body.attendeeIds.some((id) => !live.some((s) => s.personId === id)) || body.declarations.some((d) => !live.some((s) => s.personId === d.personId))) throw hqError("INVALID_SCOPE", "Only current seat holders can attend with a vote", { field: "attendeeIds" });
    const frozen = live.map((s) => ({ seatId: s.id, personId: s.personId, position: s.position, weight: plain(s.votingWeight), present: body.attendeeIds.includes(s.personId), conflicts: body.declarations.filter((d) => d.personId === s.personId).map((d) => d.agendaItem) }));
    await hq.save("MEETING", row, { state: "OPEN", openedAt: hq.now, attendees: body.attendeeIds, frozenSeats: frozen, quorumRule: row.bodyRef.quorumRule || undefined, votingRule: row.bodyRef.votingRule || undefined });
    return { type: "MEETING", id: row.id };
  } });
op("POST", "/meetings/{id}/motions", "motion.manage", { summary: "Table a motion", resource: "MEETING", body: { text: t.text(4000, 5), scope: z.strictObject({ agendaItem: t.label(200), subjectRef: t.ref.optional(), summary: t.text(500).optional() }), reservedClass: z.enum(["MANDATE", "OWNERSHIP", "APPOINTMENT", "FINANCE", "STRUCTURE"]).optional(), effectiveAt: t.time },
  async run(hq, { body }, row) {
    if (row.state !== "OPEN") throw hqError("INVALID_TRANSITION", "The meeting is not open");
    if (!row.agenda.includes(body.scope.agendaItem)) throw hqError("INVALID_SCOPE", "Only an item on the frozen agenda can be voted on", { field: "scope.agendaItem" });
    const prior = await hq.db.hqResolution.findFirst({ where: { meetingId: row.id, agendaItem: body.scope.agendaItem }, orderBy: { motionVersion: "desc" } });
    if (prior?.state === "VOTING") {
      if (await hq.db.hqBallot.count({ where: { resolutionId: prior.id } })) throw hqError("INVALID_TRANSITION", "Votes were cast on the current motion");
      await hq.save("MOTION", prior, { state: "SUPERSEDED" });
    }
    const motion = await hq.create("MOTION", { meetingId: row.id, agendaItem: body.scope.agendaItem, motion: body.text, motionVersion: (prior?.motionVersion || 0) + 1, scope: plain(body.scope), reservedClass: body.reservedClass || null, effectiveAt: body.effectiveAt, signatureRequired: true });
    return { type: "MOTION", id: motion.id, created: true };
  } });
op("GET", "/motions/{id}", "motion.read", { summary: "Read a motion", resource: "MOTION", run: (hq, _i, row) => hq.present("MOTION", row) });
op("POST", "/motions/{id}/votes", "motion.vote", { mfa: true, summary: "Cast your own ballot", resource: "MOTION", body: { choice: z.enum(["FOR", "AGAINST", "ABSTAIN", "RECUSED"]), conflictReason: t.text(500, 3).optional(), representationRef: t.reference.optional() },
  async run(hq, { body }, row) {
    if (row.state !== "VOTING" || row.meetingRef.state !== "OPEN") throw hqError("INVALID_TRANSITION", "Voting is closed");
    const seat = (row.meetingRef.frozenSeats || []).find((s) => s.personId === hq.me && s.present);
    const live = seat && await hq.db.hqBodySeat.findFirst({ where: { id: seat.seatId, ...liveAt(hq.now) } });
    if (!live) throw hqError("SCOPE_DENIED", "You do not hold an eligible seat in this meeting");
    if (body.choice === "RECUSED" && !body.conflictReason) throw hqError("INCOMPLETE_EVIDENCE", "State the conflict", { field: "conflictReason" });
    if (seat.conflicts.includes(row.agendaItem) && body.choice !== "RECUSED") throw hqError("CONFLICT_OF_DUTY", "You declared a conflict on this item");
    if (await hq.db.hqBallot.findFirst({ where: { resolutionId: row.id, OR: [{ personId: hq.me }, { seatId: seat.seatId }] } })) throw hqError("INVALID_TRANSITION", "This seat has already voted");
    await hq.create("BALLOT", { resolutionId: row.id, personId: hq.me, seatId: seat.seatId, choice: body.choice, conflictReason: body.conflictReason || null, representationRef: body.representationRef || null, weight: seat.weight });
    return { type: "MOTION", id: row.id };
  } });

// Pure tally so the recorded inputs reproduce the outcome.
function tally({ frozenSeats, ballots, quorumRule: quorum, votingRule: voting }) {
  const sum = (list) => list.reduce((n, x) => n.plus(x.weight), new Decimal(0));
  const by = (choice) => ballots.filter((b) => b.choice === choice);
  const inputs = { eligibleSeats: frozenSeats.length, present: frozenSeats.filter((s) => s.present).length, for: sum(by("FOR")).toFixed(), against: sum(by("AGAINST")).toFixed(), abstain: sum(by("ABSTAIN")).toFixed(), recused: by("RECUSED").length, quorumRule: quorum || null, votingRule: voting || null };
  if (!quorum || !voting) return { ...inputs, outcome: "UNRESOLVED", reason: "RULE_MISSING" };
  const participating = ballots.filter((b) => b.choice !== "RECUSED").length;
  const eligible = frozenSeats.length - (quorum.recusalReducesEligible ? inputs.recused : 0);
  const needed = quorum.type === "COUNT" ? quorum.value : Math.ceil((eligible * quorum.value) / 100);
  Object.assign(inputs, { quorumNeeded: needed, quorumMet: participating >= needed && participating > 0 });
  if (!inputs.quorumMet) return { ...inputs, outcome: "UNRESOLVED", reason: "QUORUM_NOT_MET" };
  const recusedIds = new Set(by("RECUSED").map((b) => b.personId));
  const base = voting.basis === "ELIGIBLE" ? sum(frozenSeats.filter((s) => !recusedIds.has(s.personId))) : new Decimal(inputs.for).plus(inputs.against);
  const yes = new Decimal(inputs.for);
  if (base.isZero()) return { ...inputs, outcome: "UNRESOLVED", reason: "NO_VOTES" };
  const passed = { MAJORITY: yes.times(2).gt(base), TWO_THIRDS: yes.times(3).gte(base.times(2)), THREE_QUARTERS: yes.times(4).gte(base.times(3)), UNANIMOUS: yes.eq(base) }[voting.threshold];
  if (!passed && yes.eq(inputs.against) && voting.tie !== "FAILS") return { ...inputs, outcome: "UNRESOLVED", reason: "TIE" };
  return { ...inputs, outcome: passed ? "PASSED" : "FAILED", reason: null };
}
op("POST", "/motions/{id}/decide", "motion.decide", { mfa: true, summary: "Record the calculated outcome", resource: "MOTION", body: { reason: t.reason, minutesRef: t.id },
  async run(hq, { body }, row) {
    if (row.state !== "VOTING" || row.meetingRef.state !== "OPEN") throw hqError("INVALID_TRANSITION");
    await hq.must("RECORD_VERSION", body.minutesRef, { field: "minutesRef" });
    const ballots = await hq.db.hqBallot.findMany({ where: { resolutionId: row.id } });
    const result = tally({ frozenSeats: row.meetingRef.frozenSeats || [], ballots, quorumRule: row.meetingRef.quorumRule, votingRule: row.meetingRef.votingRule });
    await hq.save("MOTION", row, { state: "DECIDED", outcome: result.outcome, tally: { ...result, reasonGiven: body.reason }, minutesVersionId: body.minutesRef, decidedAt: hq.now });
    return { type: "MOTION", id: row.id, extra: { signedRecordRequired: result.outcome === "PASSED" } };
  } });
op("POST", "/meetings/{id}/close", "meeting.manage", { mfa: true, summary: "Close with minutes", resource: "MEETING", body: { minutesVersionId: t.id, followUpRefs: z.array(t.ref).max(50) },
  async run(hq, { body }, row) {
    if (row.state !== "OPEN") throw hqError("INVALID_TRANSITION");
    const minutes = await hq.db.hqRecordVersion.findFirst({ where: { id: body.minutesVersionId, entityId: hq.entityId }, include: { recordRef: true } });
    if (minutes?.recordRef.kind !== "MINUTES") throw hqError("INCOMPLETE_EVIDENCE", "Attach the recorded minutes", { field: "minutesVersionId" });
    if (await hq.db.hqResolution.count({ where: { meetingId: row.id, state: "VOTING" } })) throw hqError("INVALID_TRANSITION", "Decide every open motion first");
    for (const ref of body.followUpRefs) await hq.ref(ref);
    await hq.save("MEETING", row, { state: "CLOSED", closedAt: hq.now, minutesVersionId: minutes.id });
    return { type: "MEETING", id: row.id, extra: { followUpRefs: body.followUpRefs } };
  } });

// --- Records ---------------------------------------------------------------------------
const RECORD_KINDS = ["INCORPORATION", "CONTRACT", "PERMIT", "INSURANCE", "FILING", "RESOLUTION", "PROCEDURE", "MINUTES", "OTHER"];
op("GET", "/records", "record.read", { summary: "Restricted record metadata", list: true, query: { kind: z.enum(RECORD_KINDS).optional(), ownerId: t.id.optional(), expiry: t.time.optional(), state: z.enum(["DRAFT", "IN_REVIEW", "APPROVED", "SIGNED", "ARCHIVED"]).optional() },
  run: (hq, { query }) => hq.list("RECORD", { query, where: { ...(query.kind ? { kind: query.kind } : {}), ...(query.ownerId ? { ownerId: query.ownerId } : {}), ...(query.expiry ? { expiresAt: { lt: query.expiry } } : {}), ...(query.state ? { state: query.state } : {}) } }) });
op("POST", "/records", "record.create", { summary: "Draft a record", body: { kind: z.enum(RECORD_KINDS), title: t.label(200), classification: z.enum(["INTERNAL", "CONFIDENTIAL", "RESTRICTED"]), ownerId: t.id, expiresAt: t.time.optional() },
  async run(hq, { body }) {
    await hq.member(body.ownerId, { field: "ownerId" });
    if (!hq.policy.has("record.create")) throw hqError("SCOPE_DENIED");
    const row = await hq.create("RECORD", { kind: body.kind, title: body.title, classification: body.classification, ownerId: body.ownerId, expiresAt: body.expiresAt || null });
    return { type: "RECORD", id: row.id, created: true };
  } });
op("GET", "/records/{id}", "record.read", { summary: "Versions and decision links", resource: "RECORD", auditRead: true, query: { revision: z.coerce.number().int().min(1).optional() },
  async run(hq, { query }, row) {
    const versions = await hq.db.hqRecordVersion.findMany({ where: { recordId: row.id, ...(query.revision ? { revision: query.revision } : {}) }, orderBy: { revision: "desc" }, take: 50 });
    if (query.revision && !versions.length) throw notFound();
    const shown = resources.get("RECORD_VERSION");
    return { ...(await hq.present("RECORD", row)), versions: versions.map((v) => resources.project(shown, v)), held: await held(hq, "RECORD", row.id) };
  } });
op("POST", "/records/{id}/versions", "record.edit", { summary: "Add an immutable revision", resource: "RECORD", body: { evidenceId: t.id, digest: t.digest, effectiveAt: t.time, reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state === "ARCHIVED") throw hqError("INVALID_TRANSITION");
    const [file] = await approvals.requireClean(hq, [body.evidenceId]);
    if (file.digest !== body.digest) throw hqError("INCOMPLETE_EVIDENCE", "The digest does not match the stored file", { field: "digest" });
    const revision = row.currentRevision + 1;
    await hq.create("RECORD_VERSION", { recordId: row.id, revision, evidenceId: file.id, digest: body.digest, reason: body.reason, effectiveAt: body.effectiveAt });
    await approvals.linkEvidence(hq, [file.id], { type: "RECORD", id: row.id, version: revision, purpose: `REVISION_${revision}` });
    // New terms end any review in progress and any legal clearance.
    if (row.requestId && row.state === "IN_REVIEW") {
      const request = await hq.raw("REQUEST", row.requestId, { lock: true });
      if (["IN_REVIEW", "BLOCKED", "APPROVED"].includes(request.status)) {
        await approvals.closeSteps(hq, request.currentVersionId, "SUPERSEDED");
        await hq.save("REQUEST", request, { status: "REVIEW_REQUIRED", blockedReason: "RECORD_CHANGED" });
      }
    }
    const old = (await hq.db.hqRecordVersion.findMany({ where: { recordId: row.id }, select: { id: true } })).map((v) => v.id);
    for (const m of await hq.db.hqMatter.findMany({ where: { entityId: hq.entityId, clearedVersionId: { in: old } } })) {
      await hq.save("MATTER", m, { state: "IN_REVIEW", clearedVersionId: null, clearanceDigest: null });
      await hq.create("MATTER_EVENT", { matterId: m.id, event: "CLEARANCE_INVALIDATED", publicNote: "The terms changed after clearance", evidenceIds: [], exceptions: [] });
    }
    await hq.save("RECORD", row, { currentRevision: revision, state: "DRAFT", requestId: null });
    return { type: "RECORD", id: row.id, created: true };
  } });
op("POST", "/records/{id}/submit", "record.submit", { summary: "Send for owner and Legal review", resource: "RECORD", body: { revision: t.int(1, 1e6), reviewerContext: t.text(1000, 3) },
  async onSettle(hq, { outcome, targetId }) {
    const row = await hq.raw("RECORD", targetId);
    if (row?.state === "IN_REVIEW" && outcome !== "APPROVED") await hq.save("RECORD", row, { state: "DRAFT", requestId: null });
  },
  async run(hq, { body }, row) {
    if (row.state !== "DRAFT" || row.currentRevision !== body.revision) throw hqError("INVALID_TRANSITION", "Submit the latest draft revision");
    const version = await hq.db.hqRecordVersion.findFirst({ where: { recordId: row.id, revision: body.revision } });
    const { request } = await reviewDraft(hq, { type: "RECORD", row, action: "record.sign", template: "RECORD_REVIEW", settles: "POST /records/{id}/submit", purpose: body.reviewerContext, evidenceRefs: [version.evidenceId], classification: row.classification, fields: { revision: body.revision, recordDigest: version.digest, versionId: version.id } });
    await hq.save("RECORD", row, { state: "IN_REVIEW", requestId: request.id });
    return { type: "RECORD", id: row.id, extra: { requestId: request.id } };
  } });
op("POST", "/records/{id}/sign", "record.sign", { mfa: true, summary: "Bind a verified signature", resource: "RECORD", body: { revision: t.int(1, 1e6), mandateId: t.id.optional(), approvalRef: t.id, signatureEvidenceId: t.id },
  async run(hq, { body }, row) {
    if (!["IN_REVIEW", "APPROVED", "DRAFT"].includes(row.state) || row.currentRevision !== body.revision) throw hqError("INVALID_TRANSITION", "Only the exact reviewed revision can be signed");
    const version = await hq.raw("RECORD_VERSION", (await hq.db.hqRecordVersion.findFirst({ where: { recordId: row.id, revision: body.revision } })).id, { lock: true });
    if (version.signedAt) throw hqError("INVALID_TRANSITION", "This revision is already signed");
    await approvals.requireClean(hq, [body.signatureEvidenceId]);
    if (body.signatureEvidenceId === version.evidenceId) throw hqError("INCOMPLETE_EVIDENCE", "Attach separate evidence of the signature", { field: "signatureEvidenceId" });
    const motion = row.kind === "RESOLUTION" ? await hq.db.hqResolution.findFirst({ where: { id: body.approvalRef, entityId: hq.entityId }, include: { meetingRef: { include: { bodyRef: true } } } }) : null;
    if (motion) {
      if (motion.outcome !== "PASSED" || motion.signedVersionId) throw hqError("INCOMPLETE_EVIDENCE", "Only a passed, unsigned motion can be recorded", { field: "approvalRef" });
      const body_ = motion.meetingRef.bodyRef;
      if (![body_.chairId, body_.secretaryId].includes(hq.me)) throw hqError("SCOPE_DENIED", "The chair or secretary of the body signs its resolutions");
    } else {
      if (row.state !== "IN_REVIEW") throw hqError("INVALID_TRANSITION");
      await requireSignatory(hq, body.mandateId, row.kind);
      await approvals.consumeApproval(hq, body.approvalRef, { row });
    }
    await hq.save("RECORD_VERSION", version, { signatoryId: hq.me, mandateId: motion ? null : body.mandateId, signatureEvidenceId: body.signatureEvidenceId, approvalRef: body.approvalRef, signedAt: hq.now });
    await approvals.linkEvidence(hq, [body.signatureEvidenceId], { type: "RECORD", id: row.id, version: body.revision, purpose: `SIGNATURE_${body.revision}` });
    await hq.save("RECORD", row, { state: "SIGNED", signedVersionId: version.id });
    if (motion) await hq.save("MOTION", motion, { signedVersionId: version.id, state: motion.effectiveAt <= hq.now ? "ENACTED" : "DECIDED" });
    return { type: "RECORD", id: row.id, extra: { signedVersionId: version.id } };
  } });
async function requireSignatory(hq, mandateId, category) {
  const mandate = mandateId && await hq.db.hqMandate.findFirst({ where: { id: mandateId, entityId: hq.entityId, state: "ACTIVE", actions: { has: "SIGN" }, ...liveAt(hq.now) } });
  const held_ = mandate && await activeAppointments(hq.db, { entityId: hq.entityId, personId: hq.me, officeId: mandate.officeId, at: hq.now });
  const mine = mandate && ((held_.length && (!mandate.personId || mandate.personId === hq.me)) || mandate.alternateId === hq.me);
  if (!mine || mandate.category !== category || mandate.exclusions.includes(category)) throw hqError("SCOPE_DENIED", "You hold no signing mandate for this kind of record", { field: "mandateId" });
  return mandate;
}
op("POST", "/records/{id}/archive", "record.archive", { mfa: true, summary: "Archive with retention", resource: "RECORD", body: { revision: t.int(1, 1e6), retentionClass: z.enum(["STATUTORY", "CONTRACT", "OPERATIONAL", "PERMANENT"]), reason: t.reason },
  async run(hq, { body }, row) {
    if (!["SIGNED", "APPROVED", "DRAFT"].includes(row.state) || row.currentRevision !== body.revision) throw hqError("INVALID_TRANSITION");
    if (await held(hq, "RECORD", row.id)) throw hqError("RETENTION_PROTECTED", "An active hold protects this record");
    await hq.save("RECORD", row, { state: "ARCHIVED", retentionClass: body.retentionClass });
    return { type: "RECORD", id: row.id };
  } });

// --- Holds --------------------------------------------------------------------------------
// Active when the item, or any item it is evidence for, is held.
async function held(hq, type, id) {
  const targets = [{ resourceKind: type, resourceId: id }];
  if (type === "EVIDENCE") for (const l of await hq.db.hqEvidenceLink.findMany({ where: { evidenceId: id } })) targets.push({ resourceKind: l.targetKind, resourceId: l.targetId });
  if (type === "RECORD_VERSION") targets.push({ resourceKind: "RECORD", resourceId: (await hq.db.hqRecordVersion.findUnique({ where: { id } }))?.recordId });
  return (await hq.db.hqHold.count({ where: { entityId: hq.entityId, releasedAt: null, OR: targets } })) > 0;
}
op("GET", "/holds", "hold.read", { mfa: true, summary: "Active and released holds", list: true, query: { targetRef: t.id.optional(), status: z.enum(["ACTIVE", "RELEASED"]).optional() }, run: (hq, { query }) => hq.list("HOLD", { query, where: { ...(query.targetRef ? { resourceId: query.targetRef } : {}), ...(query.status ? { releasedAt: query.status === "ACTIVE" ? null : { not: null } } : {}) } }) });
op("POST", "/holds", "hold.issue", { mfa: true, summary: "Protect an item and its descendants", body: { targetRef: t.ref, authorityRef: t.reference, reason: t.reason },
  async run(hq, { body }) {
    hq.require("hold.issue", { type: "HOLD" });
    if (!["RECORD", "EVIDENCE", "MATTER", "WORK", "REQUEST", "ENTITY", "DEPARTMENT", "SECURITY_CASE", "TICKET"].includes(body.targetRef.type)) throw hqError("INVALID_SCOPE", "This item cannot be held", { field: "targetRef" });
    const target = await hq.must(body.targetRef.type, body.targetRef.id, { field: "targetRef" });
    const row = await hq.create("HOLD", { resourceKind: body.targetRef.type, resourceId: target.id, issuedBy: hq.me, authorityRef: body.authorityRef, reason: body.reason });
    return { type: "HOLD", id: row.id, created: true };
  } });
op("POST", "/holds/{id}/release", "hold.release", { mfa: true, summary: "Release this hold only", resource: "HOLD", body: { decisionRef: t.id, reason: t.reason },
  async run(hq, { body }, row) {
    if (row.releasedAt) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, body.decisionRef, { row });
    await hq.save("HOLD", row, { releasedAt: hq.now, releasedBy: hq.me, releaseDecisionRef: body.decisionRef, releaseReason: body.reason });
    return { type: "HOLD", id: row.id, extra: { otherActiveHolds: await hq.db.hqHold.count({ where: { entityId: hq.entityId, resourceKind: row.resourceKind, resourceId: row.resourceId, releasedAt: null } }) } };
  } });

// --- Mandates ----------------------------------------------------------------------------------
op("GET", "/mandates", "mandate.read", { summary: "Authority schedule", list: true, query: { officeId: t.id.optional(), category: t.label(60).optional(), at: t.time.optional() }, run: (hq, { query }) => hq.list("MANDATE", { query, where: { ...(query.officeId ? { officeId: query.officeId } : {}), ...(query.category ? { category: query.category } : {}), ...(query.at ? liveAt(query.at) : {}) } }) });
op("POST", "/mandates", "mandate.manage", { mfa: true, summary: "Record a resolved mandate", body: { officeId: t.id, actions: z.array(z.enum(["COMMIT", "SIGN", "RELEASE", "APPROVE"])).min(1).max(4), category: t.code, amounts: z.strictObject({ currency: t.currency, perItem: t.money, periodCap: t.money, period: z.enum(["MONTH", "QUARTER", "YEAR"]) }).optional(), alternateId: t.id, term: t.term, resolutionId: t.id, exclusions: z.array(t.label(120)).max(50).optional() },
  async run(hq, { body }) {
    hq.require("mandate.manage", { type: "MANDATE" });
    if (body.actions.includes("RELEASE") && body.actions.length > 1) throw hqError("CONFLICT_OF_DUTY", "Release power cannot be combined with commitment or signature", { field: "actions" });
    if (body.actions.includes("COMMIT") && !body.amounts) throw hqError("INCOMPLETE_EVIDENCE", "A commitment mandate needs explicit amounts", { field: "amounts" });
    if (body.amounts && new Decimal(body.amounts.perItem).gt(body.amounts.periodCap)) throw hqError("INVALID_INPUT", "The item limit cannot exceed the period limit", { field: "amounts.perItem" });
    await requireResolution(hq, body.resolutionId, { reservedClass: "MANDATE" });
    const office = await hq.must("OFFICE", body.officeId, { where: { state: "ACTIVE" }, field: "officeId" });
    await hq.member(body.alternateId, { field: "alternateId" });
    const holders = await activeAppointments(hq.db, { officeId: office.id, at: hq.now });
    if (holders.some((a) => a.personId === body.alternateId)) throw hqError("CONFLICT_OF_DUTY", "The alternate must be a different person from the office holder", { field: "alternateId" });
    if (holders.some((a) => a.personId === hq.me)) throw hqError("CONFLICT_OF_DUTY", "You cannot record your own mandate");
    if (await hq.db.hqMandate.findFirst({ where: { resolutionId: body.resolutionId, state: "ACTIVE" } })) throw hqError("CONFLICTING_TERM", "This resolution already created a mandate");
    const overlap = await hq.db.hqMandate.findFirst({ where: { officeId: office.id, category: body.category, state: "ACTIVE", actions: { hasSome: body.actions }, OR: [{ validTo: null }, { validTo: { gt: body.term.startsAt } }], ...(body.term.endsAt ? { validFrom: { lt: body.term.endsAt } } : {}) } });
    if (overlap) throw hqError("CONFLICTING_TERM", "An overlapping mandate exists for this office and category");
    const row = await hq.create("MANDATE", { officeId: office.id, actions: body.actions, category: body.category, ...(body.amounts || {}), alternateId: body.alternateId, exclusions: body.exclusions || [], validFrom: body.term.startsAt, validTo: body.term.endsAt || null, resolutionId: body.resolutionId });
    return { type: "MANDATE", id: row.id, created: true };
  } });
op("POST", "/mandates/{id}/end", "mandate.manage", { mfa: true, summary: "End a mandate", resource: "MANDATE", body: { effectiveAt: t.time, resolutionId: t.id, reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state !== "ACTIVE" || body.effectiveAt <= row.validFrom) throw hqError("INVALID_TRANSITION");
    await requireResolution(hq, body.resolutionId, { reservedClass: "MANDATE" });
    const due = body.effectiveAt <= hq.now;
    await hq.save("MANDATE", row, { validTo: body.effectiveAt, endResolutionId: body.resolutionId, ...(due ? { state: "ENDED" } : {}) });
    const flagged = [];
    for (const r of await hq.db.hqReservation.findMany({ where: { mandateId: row.id, state: "RESERVED" } })) {
      const version = await hq.db.hqRequestVersion.findUnique({ where: { id: r.requestVersionId } });
      const request = await hq.raw("REQUEST", version.requestId, { lock: true });
      if (!due || request.status !== "APPROVED") continue;
      await hq.save("RESERVATION", r, { state: "RELEASED" });
      await hq.save("REQUEST", request, { status: "REVIEW_REQUIRED", blockedReason: "MANDATE_ENDED" });
      flagged.push(request.id);
    }
    return { type: "MANDATE", id: row.id, extra: { flaggedRequests: flagged } };
  } });

module.exports = { enacted, requireResolution, tally, held };
