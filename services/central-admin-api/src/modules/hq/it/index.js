"use strict";

// D11: service desk, device custody and account recovery.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const approvals = require("../requests/approvals");
const { names } = require("../people");
const { addWorkingMinutes } = require("../calendar");
const { enrollmentRemoval } = require("../../../shared/auth/mfa.service");
const lifecycle = require("../lifecycle/service");

const TICKETS = ["OPEN", "ASSIGNED", "WAITING_INFO", "RESPONDED", "RESOLVED", "VERIFIED", "REOPENED"];
const RESPONSE = { CRITICAL: 60, HIGH: 240, NORMAL: 480, LOW: 1440 };
resources.define("IT_OFFER", { model: "HqItOffer", readAction: "it.catalogue", label: "name", fields: ["type", "code", "name", "revision", "eligibility", "siteId", "updatedAt"] });
// Recovery cases are visible only to officers who may run recovery, and to the affected person.
resources.define("TICKET", { model: "HqItTicket", status: "state", readAction: "it.read", label: "subject", dims: { self: ["requesterId"], assigned: ["assigneeId"] }, scopeWhere: (hq) => (hq.system || hq.policy?.has("recovery.open") ? {} : { OR: [{ restricted: false }, { requesterId: hq.me }] }), fields: ["requesterId", "kind", "subject", "affectedType", "affectedId", "urgency", "queue", "assigneeId", "workId", "recoveryState", "dueAt", "firstResponseAt", "resolvedAt", "createdAt", "updatedAt"], actions: { "it.handle": TICKETS.filter((s) => s !== "VERIFIED") },
  extend: async (row, hq) => { const events = await hq.db.hqItTicketEvent.findMany({ where: { ticketId: row.id }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }], take: 200 }); const people = await names(hq.db, [row.requesterId, row.assigneeId, ...events.map((e) => e.actorId)]); const request = row.requestRef && await hq.db.hqRequestVersion.findUnique({ where: { id: row.requestRef }, select: { requestRef: { select: { status: true } } } }).catch(() => null); return { requesterName: people.get(row.requesterId), assigneeName: people.get(row.assigneeId) || null, approval: request ? request.requestRef?.status : null, timeline: events.map((e) => ({ event: e.event, reason: e.reason, actorName: people.get(e.actorId) || "System", evidenceIds: e.evidenceIds, recordedAt: e.recordedAt })) }; } });
resources.define("TICKET_EVENT", { model: "HqItTicketEvent", status: null, readAction: "it.read", fields: ["ticketId", "event", "reason", "recordedAt"] });
resources.define("DEVICE", { model: "HqDevice", status: "state", readAction: "device.read", label: "assetRef", dims: { self: ["holderId", "pendingHolderId"], site: "siteId" }, fields: ["assetRef", "serial", "model", "siteId", "warrantyUntil", "ownerId", "holderId", "pendingHolderId", "dueBackAt", "condition", "createdAt", "updatedAt"], actions: { "device.transfer": true } });
resources.define("CUSTODY_EVENT", { model: "HqCustodyEvent", status: null, readAction: "device.read", fields: ["deviceId", "event", "holderId", "condition", "evidenceIds", "recordedAt"] });

const eligibility = z.strictObject({ memberKinds: z.array(z.enum(["STAFF", "TRAINEE", "CONTRACTOR", "PARTNER"])).min(1), departmentIds: t.ids.optional(), requestTypeKey: t.code.optional() });
op("GET", "/it/catalogue", "it.catalogue", { summary: "Approved software, devices and access", list: true, query: { siteId: t.id.optional(), kind: z.enum(["SOFTWARE", "DEVICE", "ENTITLEMENT", "SUPPORT"]).optional() },
  async run(hq, { query }) {
    const departments = hq.actor.appointments.filter((a) => a.entityId === hq.entityId).map((a) => a.officeRef.departmentId);
    return hq.list("IT_OFFER", { query, where: { status: "PUBLISHED", ...(query.kind ? { type: query.kind } : {}), ...(query.siteId ? { OR: [{ siteId: null }, { siteId: query.siteId }] } : {}) }, map: (row) => ({ eligible: Boolean(hq.actor.member && row.eligibility.memberKinds.includes(hq.actor.member.kind) && (!row.eligibility.departmentIds?.length || row.eligibility.departmentIds.some((d) => departments.includes(d)))) }) });
  } });
op("POST", "/it/catalogue", "it.catalogue.manage", { mfa: true, summary: "Publish a catalogue revision", body: { type: z.enum(["SOFTWARE", "DEVICE", "ENTITLEMENT", "SUPPORT"]), code: t.code, name: t.name, eligibility, ownerId: t.id, approvalRef: t.id, siteId: t.id.optional() },
  async run(hq, { body }) {
    await hq.member(body.ownerId, { field: "ownerId" });
    if (body.siteId) await hq.must("SITE", body.siteId, { where: { state: "ACTIVE" }, field: "siteId" });
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    await hq.lockEntity("it-catalogue");
    const last = await hq.db.hqItOffer.findFirst({ where: { entityId: hq.entityId, code: body.code }, orderBy: { revision: "desc" } });
    if (last && last.type !== body.type) throw hqError("CONFLICTING_TERM", "That code belongs to another kind of item", { field: "code" });
    if (last?.status === "PUBLISHED") await hq.save("IT_OFFER", last, { status: "SUPERSEDED" });
    const row = await hq.create("IT_OFFER", { type: body.type, code: body.code, name: body.name, eligibility: plain(body.eligibility), ownerId: body.ownerId, siteId: body.siteId || null, approvalRef: body.approvalRef, revision: (last?.revision || 0) + 1 });
    return { type: "IT_OFFER", id: row.id, created: true };
  } });

async function responseDue(hq, urgency) {
  if (urgency === "CRITICAL") return new Date(hq.now.getTime() + RESPONSE.CRITICAL * 60_000);
  const setting = await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, key: "businessCalendarId", departmentId: null, status: "PUBLISHED", validFrom: { lte: hq.now }, OR: [{ validTo: null }, { validTo: { gt: hq.now } }] } });
  return addWorkingMinutes(hq, setting?.typedValue || null, hq.now, RESPONSE[urgency]);
}
const event = (hq, ticket, name, data = {}) => hq.create("TICKET_EVENT", { ticketId: ticket.id, event: name, ...data });
const tell = (hq, ticket, recipients, title) => hq.emit("ticket.changed", { aggregateType: "TICKET", aggregateId: ticket.id, aggregateVersion: ticket.version, payload: { recipients: recipients.filter((r) => r && r !== hq.me), title, resource: { type: "TICKET", id: ticket.id } } });

op("POST", "/it/tickets", "it.open", { summary: "Ask IT for help", body: { kind: z.enum(["INCIDENT", "ACCESS", "DEVICE", "SOFTWARE"]), subject: t.label(200, 3), affectedRef: t.ref.optional(), urgency: z.enum(["LOW", "NORMAL", "HIGH", "CRITICAL"]), proofIds: t.ids.optional() },
  async run(hq, { body }) {
    if (!hq.actor.member) throw hqError("INVALID_SCOPE", "Only members of this company can open a ticket");
    if (body.affectedRef) await hq.ref(body.affectedRef, { types: ["DEVICE", "IT_OFFER", "WORK"] });
    await approvals.requireClean(hq, body.proofIds, { owner: hq.me });
    const row = await hq.create("TICKET", { memberId: hq.actor.member.id, requesterId: hq.me, kind: body.kind, subject: body.subject, affectedType: body.affectedRef?.type || null, affectedId: body.affectedRef?.id || null, urgency: body.urgency, dueAt: await responseDue(hq, body.urgency) });
    await approvals.linkEvidence(hq, body.proofIds, { type: "TICKET", id: row.id, purpose: "PROOF" });
    await event(hq, row, "OPEN", { evidenceIds: body.proofIds || [] });
    tell(hq, row, [], "A support ticket was opened");
    return { type: "TICKET", id: row.id, created: true };
  } });
op("GET", "/it/tickets", "it.read", { summary: "Your own or assigned tickets", list: true, query: { mine: t.flag.optional(), queue: t.code.optional(), state: z.enum(TICKETS).optional() },
  run: (hq, { query }) => hq.list("TICKET", { query, where: { ...(query.mine ? { requesterId: hq.me } : {}), ...(query.queue ? { queue: query.queue } : {}), ...(query.state ? { state: query.state } : {}) }, map: (row) => ({ responseOverdue: !row.firstResponseAt && row.dueAt < hq.now }) }) });
op("GET", "/it/tickets/{id}", "it.read", { summary: "Ticket timeline", resource: "TICKET", run: (hq, _i, row) => hq.present("TICKET", row) });
const TICKET_MOVES = { ASSIGN: [["OPEN", "ASSIGNED", "WAITING_INFO", "RESPONDED", "REOPENED"], "ASSIGNED"], REQUEST_INFO: [["ASSIGNED", "RESPONDED"], "WAITING_INFO"], RESPOND: [["ASSIGNED", "WAITING_INFO", "RESPONDED"], "RESPONDED"], RESOLVE: [["ASSIGNED", "RESPONDED"], "RESOLVED"], VERIFY: [["RESOLVED"], "VERIFIED"], REOPEN: [["RESOLVED", "VERIFIED"], "REOPENED"] };
op("POST", "/it/tickets/{id}/events", "it.handle", { summary: "Move a ticket on", resource: "TICKET", body: { event: z.enum(Object.keys(TICKET_MOVES)), reason: t.text(1000, 3), evidenceIds: t.ids.optional(), assigneeId: t.id.optional() },
  async run(hq, { body }, row) {
    const [from, to] = TICKET_MOVES[body.event];
    if (!from.includes(row.state)) throw hqError("INVALID_TRANSITION");
    const requester = row.requesterId === hq.me;
    const handler = !requester && (row.assigneeId === hq.me || hq.used?.source !== "MEMBERSHIP");
    if (["VERIFY", "REOPEN"].includes(body.event) ? !requester : body.event === "RESPOND" ? !(handler || (requester && row.state === "WAITING_INFO")) : !handler) throw hqError(requester ? "CONFLICT_OF_DUTY" : "SCOPE_DENIED", requester ? "An IT officer must do this" : "Only the person who asked can confirm the result");
    if (body.event === "ASSIGN") {
      if (!body.assigneeId) throw hqError("INVALID_INPUT", "Name the officer", { field: "assigneeId" });
      if (body.assigneeId === row.requesterId) throw hqError("CONFLICT_OF_DUTY", "The requester cannot handle their own ticket", { field: "assigneeId" });
      const held = await approvals.personPolicy(hq, body.assigneeId);
      if (!held?.policy.has(row.restricted ? "recovery.open" : "it.handle")) throw hqError("INVALID_SCOPE", "That person is not an IT officer here", { field: "assigneeId" });
    }
    await approvals.requireClean(hq, body.evidenceIds, requester ? { owner: hq.me } : {});
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "TICKET", id: row.id, version: row.version, purpose: body.event });
    const next = await hq.save("TICKET", row, { state: to, assigneeId: body.event === "ASSIGN" ? body.assigneeId : undefined, firstResponseAt: handler && !row.firstResponseAt && body.event !== "ASSIGN" ? hq.now : undefined, resolvedAt: body.event === "RESOLVE" ? hq.now : body.event === "REOPEN" ? null : undefined, dueAt: body.event === "REOPEN" ? await responseDue(hq, row.urgency) : undefined });
    await event(hq, row, body.event, { reason: body.reason, evidenceIds: body.evidenceIds || [], toPersonId: body.assigneeId || null });
    tell(hq, next, [requester ? next.assigneeId : next.requesterId, body.event === "ASSIGN" ? next.assigneeId : null], "Your support ticket was updated");
    return { type: "TICKET", id: row.id };
  } });

// --- Devices ------------------------------------------------------------------------------
op("POST", "/it/devices", "device.register", { summary: "Register a device", body: { assetRef: t.label(80), serial: t.label(120), model: t.label(120), siteId: t.id, warrantyUntil: t.time.optional(), ownerId: t.id },
  async run(hq, { body }) {
    await hq.must("SITE", body.siteId, { where: { state: "ACTIVE" }, field: "siteId" });
    await hq.member(body.ownerId, { field: "ownerId" });
    const row = await hq.create("DEVICE", { ...body, serial: body.serial.toUpperCase(), warrantyUntil: body.warrantyUntil || null });
    await hq.create("CUSTODY_EVENT", { deviceId: row.id, event: "REGISTER", condition: "Registered" });
    return { type: "DEVICE", id: row.id, created: true };
  } });
op("GET", "/it/devices", "device.read", { summary: "Custody register", list: true, query: { holderId: t.id.optional(), siteId: t.id.optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("DEVICE", { query, where: { ...(query.holderId ? { holderId: query.holderId } : {}), ...(query.siteId ? { siteId: query.siteId } : {}), ...(query.dueBefore ? { dueBackAt: { lt: query.dueBefore } } : {}) }, map: async (row) => ({ holderName: (await names(hq.db, [row.holderId])).get(row.holderId) || null }) }) });
const CUSTODY = { ISSUE: [["IN_STOCK", "RETURNED"], "ISSUED"], ACCEPT: [["ISSUED"], "ACCEPTED"], RETURN: [["ACCEPTED", "ISSUED", "DISPUTED"], "RETURNED"], INSPECT: [["RETURNED", "IN_STOCK", "DISPUTED"], "IN_STOCK"], DISPUTE: [["ISSUED", "ACCEPTED", "RETURNED"], "DISPUTED"] };
op("POST", "/it/devices/{id}/custody", "device.transfer", { mfa: true, summary: "Record custody", resource: "DEVICE", body: { event: z.enum(Object.keys(CUSTODY)), holderId: t.id.optional(), condition: t.text(500, 3), evidenceIds: t.ids, dueBackAt: t.time.optional() },
  async run(hq, { body }, row) {
    const [from, to] = CUSTODY[body.event];
    if (!from.includes(row.state)) throw hqError("INVALID_TRANSITION");
    const officer = hq.used?.source !== "MEMBERSHIP";
    const holder = row.pendingHolderId || row.holderId;
    // The receiving person accepts for themselves; an officer records the rest.
    if (body.event === "ACCEPT" ? holder !== hq.me : body.event === "DISPUTE" ? !(officer || holder === hq.me) : !officer) throw hqError("SCOPE_DENIED", body.event === "ACCEPT" ? "Only the person receiving the device can accept it" : "An IT officer must record this");
    if (["ISSUE", "RETURN", "INSPECT"].includes(body.event) && holder === hq.me) throw hqError("CONFLICT_OF_DUTY", "Another officer must record a device you hold");
    if (body.event === "ISSUE") {
      if (!body.holderId) throw hqError("INVALID_INPUT", "Name the person receiving it", { field: "holderId" });
      if (body.holderId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot issue a device to yourself", { field: "holderId" });
      await hq.member(body.holderId, { field: "holderId" });
    } else if (body.holderId && body.holderId !== holder) throw hqError("INVALID_SCOPE", "That person does not hold this device", { field: "holderId" });
    if (["RETURN", "INSPECT"].includes(body.event) && !body.evidenceIds.length) throw hqError("INCOMPLETE_EVIDENCE", "Attach the condition evidence");
    await approvals.requireClean(hq, body.evidenceIds, officer ? {} : { owner: hq.me });
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "DEVICE", id: row.id, version: row.version, purpose: `CUSTODY_${row.version}` });
    const change = { ISSUE: { pendingHolderId: body.holderId, holderId: null, dueBackAt: body.dueBackAt || null }, ACCEPT: { holderId: hq.me, pendingHolderId: null }, RETURN: { holderId: null, pendingHolderId: null, dueBackAt: null }, INSPECT: { holderId: null, pendingHolderId: null }, DISPUTE: {} }[body.event];
    const next = await hq.save("DEVICE", row, { ...change, state: to, condition: body.condition });
    await hq.create("CUSTODY_EVENT", { deviceId: row.id, event: body.event, holderId: body.event === "ISSUE" ? body.holderId : holder, condition: body.condition, evidenceIds: body.evidenceIds });
    hq.emit("custody.changed", { aggregateType: "DEVICE", aggregateId: row.id, aggregateVersion: next.version, payload: { recipients: [body.holderId || holder].filter((r) => r && r !== hq.me), title: "A device custody record changed", resource: { type: "DEVICE", id: row.id } } });
    return { type: "DEVICE", id: row.id };
  } });

// --- Recovery ----------------------------------------------------------------------------------
op("POST", "/it/recovery", "recovery.open", { mfa: true, summary: "Recover a verified person's access", body: { accountId: t.id, verificationEvidence: t.ids.min(1), requestRef: t.id },
  async run(hq, { body }) {
    const link = await hq.db.hqAccountLink.findFirst({ where: { adminUserId: body.accountId, linkStatus: "VERIFIED", validTo: null }, include: { personRef: true } });
    if (!link) throw hqError("INVALID_SCOPE", "That account has no verified owner", { field: "accountId" });
    const member = await hq.member(link.personId, { field: "accountId" });
    if (link.personId === hq.me) throw hqError("CONFLICT_OF_DUTY", "Another officer must recover your account");
    await lifecycle.protectedOffice(hq, link.personId);
    await approvals.requireClean(hq, body.verificationEvidence);
    await approvals.consumeApproval(hq, body.requestRef, { body, omit: ["requestRef"] });
    const row = await hq.create("TICKET", { memberId: member.id, requesterId: link.personId, kind: "RECOVERY", subject: "Account recovery", urgency: "HIGH", queue: "RECOVERY", assigneeId: hq.me, restricted: true, accountId: body.accountId, verificationRef: body.verificationEvidence[0], requestRef: body.requestRef, recoveryState: "AWAITING_ENROLLMENT", dueAt: await responseDue(hq, "HIGH"), firstResponseAt: hq.now, state: "RESPONDED" });
    await approvals.linkEvidence(hq, body.verificationEvidence, { type: "TICKET", id: row.id, purpose: "IDENTITY", visibility: "RESTRICTED" });
    await event(hq, row, "OPEN", { reason: "Verified recovery", evidenceIds: body.verificationEvidence });
    const sessionsEnded = await lifecycle.endSessions(hq, [body.accountId], "HQ_ACCOUNT_RECOVERY", { inviteToo: false });
    for (const write of enrollmentRemoval(hq.db, body.accountId)) await write;
    await hq.db.adminAuthEvent.create({ data: { adminUserId: hq.actor.adminUserId, action: "MFA_ADMIN_RESET", targetType: "admin_user", targetId: body.accountId, metadata: { source: "HQ_RECOVERY", ticketId: row.id, sessionsRevoked: sessionsEnded } } });
    hq.emit("session.revoked", { aggregateType: "ACCOUNT", aggregateId: body.accountId, payload: { recipients: [link.personId], mandatory: true, title: "Your two-factor authentication was reset. Set it up again when you sign in" } });
    return { type: "TICKET", id: row.id, created: true, extra: { sessionsEnded, next: "The person signs in and enrolls a new authenticator" } };
  } });
op("GET", "/it/metrics", "it.report", { summary: "Service desk measures", query: { from: t.time, to: t.time, queue: t.code.optional() },
  async run(hq, { query }) {
    if (query.to <= query.from || query.to - query.from > 366 * 86_400_000) throw hqError("INVALID_INPUT", "Use a period of up to a year", { field: "to" });
    const [made] = await hq.db.$queryRaw`SELECT count(*)::int AS opened, count("resolved_at")::int AS resolved, avg(EXTRACT(EPOCH FROM ("first_response_at" - "created_at")) / 60)::float AS response, avg(EXTRACT(EPOCH FROM ("resolved_at" - "created_at")) / 3600)::float AS resolution, avg(EXTRACT(EPOCH FROM ("resolved_at" - "created_at")) / 3600) FILTER (WHERE "kind" IN ('ACCESS','SOFTWARE','DEVICE'))::float AS provisioning FROM "hq_it_tickets" WHERE "entity_id" = ${hq.entityId}::uuid AND "created_at" >= ${query.from} AND "created_at" < ${query.to} AND (${query.queue || null}::text IS NULL OR "queue" = ${query.queue || null})`;
    const [open] = await hq.db.$queryRaw`SELECT count(*)::int AS n, max(EXTRACT(EPOCH FROM (${hq.now}::timestamptz - "created_at")) / 3600)::float AS oldest FROM "hq_it_tickets" WHERE "entity_id" = ${hq.entityId}::uuid AND "state" NOT IN ('RESOLVED','VERIFIED') AND (${query.queue || null}::text IS NULL OR "queue" = ${query.queue || null})`;
    const round = (v) => (v === null ? null : Math.round(v * 10) / 10);
    return { from: query.from.toISOString(), to: query.to.toISOString(), opened: made.opened, resolved: made.resolved, averageResponseMinutes: round(made.response), averageResolutionHours: round(made.resolution), averageProvisioningHours: round(made.provisioning), unresolved: open.n, oldestUnresolvedHours: round(open.oldest), overdueReturns: await hq.db.hqDevice.count({ where: { entityId: hq.entityId, dueBackAt: { lt: hq.now }, holderId: { not: null } } }) };
  } });

module.exports = {};
