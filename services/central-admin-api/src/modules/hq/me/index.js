"use strict";

// W02/W03: an employee's own HQ. Every query is bound to the signed-in
// person; no identifier for another employee is accepted anywhere here.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const { encodeCursor, decodeCursor } = require("../../../shared/hq/pagination");
const { listContexts } = require("../../../shared/auth/hq-actor");
const { projectPayslip, loadPayEvidence, PAYSLIP_INCLUDE } = require("../../hrm/payroll/payslip.projection");
const { accountsOf } = require("../people");
const { zoned, localDate, addDays } = require("../calendar");
const { OPEN } = require("../work/service");

const DAY = 86_400_000;
resources.define("PREFERENCE", { model: "HqPreference", status: null, tenant: false, readAction: "self.preferences", dims: { self: ["personId"] }, fields: ["locale", "zone", "channels", "quietHours", "updatedAt"],
  extend: async (row, hq) => ({ emailAvailable: hq.deps.config.noticeEmail }) });
resources.define("SAVED_VIEW", { model: "HqSavedView", status: null, readAction: "self.view", dims: { self: ["ownerId"] }, fields: ["name", "type", "filters", "sort", "updatedAt"] });
resources.define("FOLLOW", { model: "HqFollow", status: "state", readAction: "self.follow", dims: { self: ["ownerId"] }, fields: ["targetType", "targetId", "updatedAt"] });
resources.define("NOTICE", { model: "HqNotice", status: "state", tenant: false, readAction: "self.inbox", scopeWhere: (hq) => ({ OR: [{ entityId: hq.entityId }, { entityId: null }] }), dims: { self: ["personId"] }, orderBy: { field: "createdAt", dir: "desc" }, fields: ["category", "mandatory", "title", "resourceType", "resourceId", "createdAt", "readAt", "ackAt"] });

const mine = (hq) => accountsOf(hq.db, hq.me);
function period({ from, to }, max = 93) {
  if (to <= from || to - from > max * DAY) throw hqError("INVALID_INPUT", `Use a period of up to ${max} days`, { field: "to" });
}
// Optional widgets fail alone, and say so, instead of showing zeros.
async function widget(hq, load) {
  try {
    return { state: "READY", ...(await load()) };
  } catch (error) {
    hq.deps.logger?.warn?.("HQ home widget unavailable", { code: error?.code || error?.errors?.[0]?.code || "ERROR" });
    return { state: "UNAVAILABLE", reason: "This information cannot be loaded right now" };
  }
}

op("GET", "/me/contexts", "self.context", { entity: false, summary: "Companies and assignments you can select",
  async run(hq, { identity }) {
    const { person, entities, appointments } = await listContexts(hq.db, { adminUserId: identity.adminUserId, now: hq.now });
    const { config } = hq.deps;
    const live = entities.filter(({ entity }) => !config.cohort.length || config.cohort.includes(entity.id));
    return {
      person: { id: person.id, displayName: person.displayName }, environment: hq.deps.environment, policyEpoch: String(person.policyEpoch), asOf: hq.now.toISOString(),
      entities: live.map(({ entity, member }) => ({ id: entity.id, code: entity.code, name: entity.publicName, zone: entity.zone, membership: member && { id: member.id, kind: member.kind, endAt: member.endAt?.toISOString() || null } })),
      assignments: appointments.map((a) => ({ id: a.id, entityId: a.entityId, title: a.officeRef.title, kind: a.officeRef.kind, home: a.home, acting: Boolean(a.actingForId), departmentId: a.officeRef.departmentId, unitId: a.officeRef.unitId, endsAt: a.endsAt?.toISOString() || null })),
      capabilities: { reads: config.reads, writes: config.writes, worker: config.worker, files: Boolean(hq.deps.storage?.available) },
    };
  } });

op("GET", "/me/home", "self.home", { summary: "Your day at a glance", query: { date: t.date.optional(), zone: t.zone.optional() },
  async run(hq, { query }) {
    const zone = query.zone || (await hq.db.hqPreference.findUnique({ where: { personId: hq.me } }))?.zone || hq.actor.entityZone;
    const date = query.date || localDate(hq.now, zone);
    const [start, end] = [zoned(date, "00:00", zone), zoned(addDays(date, 1), "00:00", zone)];
    const scope = { entityId: hq.entityId, ownerId: hq.me, state: { in: OPEN } };
    const steps = hq.where("STEP");
    const notices = hq.where("ANNOUNCEMENT");
    const [work, decisions, unread, events, announcements, requests] = await Promise.all([
      widget(hq, async () => { const [open, overdue, due, items] = await Promise.all([hq.db.hqWorkItem.count({ where: scope }), hq.db.hqWorkItem.count({ where: { ...scope, dueAt: { lt: hq.now } } }), hq.db.hqWorkItem.count({ where: { ...scope, dueAt: { gte: start, lt: end } } }), hq.db.hqWorkItem.findMany({ where: scope, orderBy: [{ dueAt: "asc" }, { id: "asc" }], take: 10, select: { id: true, title: true, state: true, dueAt: true, priority: true } })]); return { open, overdue, dueOnDate: due, items: items.map(({ state, ...w }) => ({ ...plain(w), status: state })) }; }),
      widget(hq, async () => { const rows = steps ? await hq.db.hqRequestStep.findMany({ where: { AND: [steps, { state: { in: ["READY", "CLAIMED"] } }] }, orderBy: [{ dueAt: "asc" }], take: 10, select: { id: true, requestId: true, stage: true, state: true, dueAt: true } }) : []; return { items: rows.map(({ state, ...s }) => ({ ...plain(s), status: state })) }; }),
      widget(hq, async () => ({ unread: (await inbox(hq, { unread: true, limit: 100 })).unseen })),
      widget(hq, async () => ({ items: (await hq.db.event.findMany({ where: { date: { gte: start, lt: end } }, orderBy: { date: "asc" }, take: 20 })).map((e) => ({ id: e.id, title: e.title, date: e.date.toISOString(), time: e.time, location: e.location })) })),
      widget(hq, async () => ({ items: notices ? (await hq.db.hqAnnouncement.findMany({ where: { AND: [notices, { state: "PUBLISHED", publishAt: { lte: hq.now }, expiresAt: { gt: hq.now } }] }, orderBy: { publishAt: "desc" }, take: 10 })).map((a) => ({ id: a.id, title: a.title, publishAt: a.publishAt.toISOString() })) : [] })),
      widget(hq, async () => ({ items: (await hq.db.hqRequest.findMany({ where: { entityId: hq.entityId, requesterId: hq.me, status: { notIn: ["CLOSED", "WITHDRAWN", "CANCELLED"] } }, orderBy: { updatedAt: "desc" }, take: 10, select: { id: true, family: true, purpose: true, status: true, updatedAt: true } })).map(plain) })),
    ]);
    const sources = { work, decisions, notices: unread, events, announcements, requests };
    return { data: { date, zone, ...sources }, meta: { asOf: hq.now.toISOString(), coverage: Object.values(sources).every((s) => s.state === "READY") ? "COMPLETE" : "PARTIAL" } };
  } });

const SECTIONS = { work: "work.read", departmentInbox: "queue.read", staff: "staff.read", workload: "workload.read", companies: "entity.read", governance: "body.read", records: "record.read", legal: "legal.read", access: "grant.read", reviews: "decision.read", offboarding: "exit.read", settings: "settings.read", readiness: "health.read", exceptions: "exception.read", jobs: "job.read", audit: "audit.read", it: "it.handle", security: "security.read", exports: "export.create" };
op("GET", "/me/capabilities", "self.context", { summary: "What you can do here", query: { resourceType: z.string().regex(/^[A-Z][A-Z_]{1,31}$/).optional(), resourceId: t.id.optional() },
  async run(hq, { query }) {
    if (Boolean(query.resourceId) !== Boolean(query.resourceType) && query.resourceId) throw hqError("INVALID_INPUT", "Send resourceType with resourceId", { field: "resourceType" });
    const sections = Object.fromEntries(Object.entries(SECTIONS).map(([name, action]) => [name, hq.policy.has(action)]));
    if (!query.resourceType) return { sections, actions: hq.policy.actions(), restricted: hq.policy.restricted };
    if (!resources.has(query.resourceType)) throw hqError("INVALID_INPUT", "Unknown item type", { field: "resourceType" });
    const resource = resources.get(query.resourceType);
    if (!query.resourceId) return { sections, resourceType: query.resourceType, permittedActions: Object.keys(resource.actions).map((a) => a.split("#")[0]).filter((a) => hq.policy.has(a)) };
    const scope = hq.where(query.resourceType);
    const row = scope && await hq.db[resource.delegate].findFirst({ where: { AND: [{ id: query.resourceId }, scope] }, include: resource.include });
    // Absent and hidden items get the same answer.
    if (!row) return { sections, resourceType: query.resourceType, resourceId: query.resourceId, permittedActions: [], denial: { code: "RESOURCE_NOT_FOUND", message: "This item is not available to you", requestRoute: "ACCESS" } };
    return { sections, resourceType: query.resourceType, resourceId: row.id, permittedActions: hq.permitted(resource, row) };
  } });

op("GET", "/me/profile", "self.profile", { summary: "Your own profile",
  async run(hq) {
    const u = await hq.db.adminUser.findUnique({ where: { id: hq.actor.adminUserId }, select: { name: true, preferredName: true, email: true, position: true, avatarUrl: true, birthday: true, nationality: true, gender: true, maritalStatus: true, workPhone: true, homePhone: true, personalPhone: true, address: true, state: true, country: true, emergencyName: true, emergencyPhone: true, emergencyEmail: true, emergencyRelation: true, employmentType: true, employmentCategory: true, location: true } });
    return { personId: hq.me, ...plain(u), membership: hq.actor.member && { kind: hq.actor.member.kind, startAt: hq.actor.member.startAt.toISOString(), endAt: hq.actor.member.endAt?.toISOString() || null },
      assignments: hq.actor.appointments.filter((a) => a.entityId === hq.entityId).map((a) => ({ id: a.id, title: a.officeRef.title, kind: a.officeRef.kind, home: a.home })), links: { edit: "/api/profile/me", documents: "/api/v1/hq/me/documents" } };
  } });
op("GET", "/me/leave", "self.leave", { summary: "Your leave", query: { from: t.time.optional(), to: t.time.optional(), status: z.enum(["PENDING", "APPROVED", "DENIED"]).optional() },
  async run(hq, { query }) {
    const ids = await mine(hq);
    if (query.from && query.to) period(query, 731);
    const [balances, rows] = await Promise.all([hq.db.leaveBalance.findMany({ where: { adminUserId: { in: ids } }, orderBy: [{ year: "desc" }, { leaveType: "asc" }] }),
      hq.db.leaveRequest.findMany({ where: { adminUserId: { in: ids }, ...(query.status ? { status: query.status } : {}), ...(query.to ? { startDate: { lt: query.to } } : {}), ...(query.from ? { resumptionDate: { gte: query.from } } : {}) }, orderBy: { startDate: "desc" }, take: 200 })]);
    return { balances: balances.map((b) => ({ leaveType: b.leaveType, year: b.year, availableDays: b.availableDays, usedDays: b.usedDays })), requests: rows.map((r) => ({ id: r.id, leaveType: r.leaveType, startDate: r.startDate.toISOString(), resumptionDate: r.resumptionDate.toISOString(), reason: r.reason, status: r.status, reviewedAt: r.reviewedAt?.toISOString() || null })), owner: "HR" };
  } });
op("GET", "/me/attendance", "self.attendance", { summary: "Your attendance", query: { from: t.time, to: t.time },
  async run(hq, { query }) {
    period(query);
    const rows = await hq.db.attendanceLog.findMany({ where: { adminUserId: { in: await mine(hq) }, date: { gte: query.from, lt: query.to } }, orderBy: { date: "asc" }, take: 200 });
    return { entries: rows.map((r) => ({ id: r.id, date: r.date.toISOString(), clockIn: r.clockIn?.toISOString() || null, clockOut: r.clockOut?.toISOString() || null, status: r.status })), corrections: { available: false, reason: "Attendance corrections are handled by HR" } };
  } });
op("GET", "/me/documents", "self.document", { summary: "Your documents", query: { type: z.string().regex(/^[A-Za-z0-9]{1,12}$/).optional(), expiresBefore: t.time.optional() },
  async run(hq, { query }) {
    const rows = await hq.db.adminDocument.findMany({ where: { adminUserId: { in: await mine(hq) }, ...(query.type ? { type: { equals: query.type, mode: "insensitive" } } : {}), ...(query.expiresBefore ? { expiryDate: { lt: query.expiresBefore } } : {}) }, orderBy: { uploadedAt: "desc" }, take: 200 });
    // The stored public link is never returned; the owner-checked route serves it.
    return { documents: rows.map((d) => ({ id: d.id, name: d.title || d.name, type: d.type, uploadedAt: d.uploadedAt.toISOString(), expiryDate: d.expiryDate?.toISOString() || null, download: `/api/profile/me/documents/${d.id}/download` })) };
  } });
op("GET", "/me/pay-history", "self.pay", { mfa: true, summary: "Your pay, with verified state", query: { year: z.coerce.number().int().min(2000).max(2100).optional(), month: z.coerce.number().int().min(1).max(12).optional() },
  async run(hq, { query }) {
    const rows = await hq.db.payslip.findMany({ where: { adminUserId: { in: await mine(hq) }, ...(query.year ? { year: query.year } : {}), ...(query.month ? { month: query.month } : {}) }, include: PAYSLIP_INCLUDE, orderBy: [{ year: "desc" }, { month: "desc" }, { id: "asc" }], take: 120 });
    const evidence = await loadPayEvidence(hq.db, rows.map((r) => r.id));
    return { payslips: rows.map((r) => { const p = projectPayslip(r, evidence.get(r.id)); return { id: r.id, year: r.year, month: r.month, currency: p.currency, basicSalary: plain(r.basicSalary), allowance: plain(r.allowance), bonus: plain(r.bonus), grossPay: p.grossPay, deductions: p.deductionsTotal, netPay: p.netPayAmount, recordedStatus: p.recordedStatus, paymentState: p.paymentState, verifiedAt: p.verifiedAt, underReview: p.contradiction }; }) };
  } });

const LATER = [["CLAIMS", "Expense claims", 4], ["TRAINING", "Training", 2], ["HIRING", "Hiring", 2], ["ASSETS", "Asset register", 4], ["PERFORMANCE", "Performance reviews", 2]];
op("GET", "/me/services", "self.home", { summary: "Services open to you",
  async run(hq) {
    const types = await hq.db.hqRequestType.findMany({ where: { entityId: hq.entityId, status: "PUBLISHED", family: { not: "CONTROLLED_CHANGE" } }, orderBy: { name: "asc" }, take: 100 });
    return { services: [
      ...types.map((x) => ({ key: x.key, name: x.name, eligible: hq.policy.has("request.submit"), readiness: x.availability, requestTypeId: x.id })),
      { key: "LEAVE_RECORDS", name: "Leave", eligible: hq.policy.has("self.leave"), readiness: "OWNER_MANAGED", owner: "HR" }, { key: "IT_SUPPORT", name: "IT support", eligible: hq.policy.has("it.open"), readiness: "ENABLED" },
      ...LATER.map(([key, name, phase]) => ({ key, name, eligible: false, readiness: "UNAVAILABLE", reason: `Not available yet (planned for phase ${phase})` })),
    ] };
  } });

op("GET", "/me/calendar", "self.calendar", { summary: "Your calendar", query: { from: t.time, to: t.time, zone: t.zone },
  async run(hq, { query }) {
    period(query);
    const within = { gte: query.from, lt: query.to };
    const seats = (await hq.db.hqBodySeat.findMany({ where: { entityId: hq.entityId, personId: hq.me, OR: [{ validTo: null }, { validTo: { gt: hq.now } }] }, select: { bodyId: true } })).map((s) => s.bodyId);
    const steps = hq.where("STEP");
    const [events, leave, work, reviews, meetings] = await Promise.all([
      hq.db.event.findMany({ where: { date: within }, orderBy: { date: "asc" }, take: 200 }), hq.db.leaveRequest.findMany({ where: { adminUserId: { in: await mine(hq) }, status: "APPROVED", startDate: { lt: query.to }, resumptionDate: { gt: query.from } }, take: 50 }),
      hq.db.hqWorkItem.findMany({ where: { entityId: hq.entityId, ownerId: hq.me, state: { in: OPEN }, dueAt: within }, orderBy: { dueAt: "asc" }, take: 200 }), steps ? hq.db.hqRequestStep.findMany({ where: { AND: [steps, { state: { in: ["READY", "CLAIMED"] }, dueAt: within }] }, take: 100 }) : [],
      hq.db.hqMeeting.findMany({ where: { bodyId: { in: seats }, state: { in: ["SCHEDULED", "OPEN"] }, scheduledAt: within }, take: 100 }),
    ]);
    const entries = [
      ...events.map((e) => ({ kind: "EVENT", id: e.id, title: e.title, at: e.date, time: e.time })), ...leave.map((l) => ({ kind: "LEAVE", id: l.id, title: "Approved leave", at: l.startDate, until: l.resumptionDate })),
      ...work.map((w) => ({ kind: "WORK", id: w.id, title: w.title, at: w.dueAt })), ...reviews.map((s) => ({ kind: "REVIEW", id: s.id, title: "Decision due", at: s.dueAt })), ...meetings.map((m) => ({ kind: "MEETING", id: m.id, title: "Committee meeting", at: m.scheduledAt })),
    ].sort((a, b) => a.at - b.at);
    return { zone: query.zone, entries: entries.map((e) => ({ ...plain(e), localDate: localDate(e.at, query.zone) })) };
  } });

// --- Views, follows, preferences -----------------------------------------------------
const VIEWABLE = ["WORK", "REQUEST", "DEPARTMENT", "RECORD", "OBLIGATION", "TICKET", "DEVICE", "EXCEPTION", "STAFF"];
op("GET", "/me/views", "self.view", { summary: "Your saved filters", list: true, query: { type: z.enum(VIEWABLE).optional() }, run: (hq, { query }) => hq.list("SAVED_VIEW", { query, where: query.type ? { type: query.type } : {} }) });
op("POST", "/me/views", "self.view", { summary: "Save a filter", body: { name: t.label(80), type: z.enum(VIEWABLE), filters: z.record(z.string().regex(/^[A-Za-z]{1,40}$/), z.union([t.label(200), z.number(), z.boolean()])).refine((v) => Object.keys(v).length <= 20, "Up to 20 filters"), sort: z.string().regex(/^-?[A-Za-z]{1,40}$/).optional() },
  async run(hq, { body }) {
    if (await hq.db.hqSavedView.count({ where: { ownerId: hq.me, entityId: hq.entityId } }) >= 100) throw hqError("INVALID_TRANSITION", "Remove a saved view first");
    const row = await hq.create("SAVED_VIEW", { ownerId: hq.me, name: body.name, type: body.type, filters: body.filters, sort: body.sort || null });
    return { type: "SAVED_VIEW", id: row.id, created: true };
  } });
op("DELETE", "/me/views/{id}", "self.view", { match: false, summary: "Remove your filter", resource: "SAVED_VIEW",
  async run(hq, _i, row) {
    await hq.db.hqSavedView.delete({ where: { id: row.id } });
    hq.note(`SAVED_VIEW:${row.id}`, { removed: true });
    return { type: "SAVED_VIEW", id: row.id, extra: { removed: true } };
  } });
op("PUT", "/me/follows/{type}/{id}", "self.follow", { match: false, subject: false, summary: "Follow or stop following", body: { enabled: t.bool },
  async run(hq, { params, body }) {
    await hq.lockEntity("follow", hq.me);
    const existing = await hq.db.hqFollow.findUnique({ where: { ownerId_targetType_targetId: { ownerId: hq.me, targetType: params.type, targetId: params.id } } });
    if (body.enabled) {
      if (!resources.has(params.type) || !["WORK", "REQUEST", "DEPARTMENT", "RECORD", "OBLIGATION", "MATTER"].includes(params.type)) throw hqError("INVALID_INPUT", "This kind of item cannot be followed", { field: "type" });
      await hq.load(params.type, params.id); // following never widens access
    } else if (!existing) throw notFound();
    const state = body.enabled ? "ACTIVE" : "REMOVED";
    const row = existing ? await hq.save("FOLLOW", existing, { state }) : await hq.create("FOLLOW", { ownerId: hq.me, targetType: params.type, targetId: params.id });
    return { type: "FOLLOW", id: row.id };
  } });
const CHANNELS = ["IN_APP", "EMAIL"];
op("PUT", "/me/preferences", "self.preferences", { summary: "Language, zone and channels", body: { locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/), zone: t.zone, channels: z.array(z.enum(CHANNELS)).min(1).refine((v) => v.includes("IN_APP"), "In-app notices stay on"), quietHours: z.strictObject({ from: t.localTime, to: t.localTime }).optional() },
  async run(hq, { body }) {
    await hq.lockEntity("preferences", hq.me);
    const data = { locale: body.locale, zone: body.zone, channels: [...new Set(body.channels)], quietHours: body.quietHours || null };
    const existing = await hq.db.hqPreference.findUnique({ where: { personId: hq.me } });
    const { Prisma } = require("../../../generated/admin-client");
    const stored = { ...data, quietHours: data.quietHours || Prisma.DbNull };
    const row = existing ? await hq.save("PREFERENCE", existing, stored) : await hq.create("PREFERENCE", { personId: hq.me, ...stored });
    return { type: "PREFERENCE", id: row.id };
  } });

// --- Inbox ------------------------------------------------------------------------------
// A notice whose item is no longer accessible is left out before counting.
async function eligible(hq, rows) {
  const byType = new Map();
  for (const n of rows) if (n.resourceType && n.resourceId) byType.set(n.resourceType, [...(byType.get(n.resourceType) || []), n.resourceId]);
  const allowed = new Set();
  for (const [type, ids] of byType) {
    if (!resources.has(type)) continue;
    const scope = hq.where(type);
    if (scope) for (const r of await hq.db[resources.get(type).delegate].findMany({ where: { AND: [{ id: { in: ids } }, scope] }, select: { id: true } })) allowed.add(`${type}:${r.id}`);
  }
  return rows.filter((n) => !n.resourceType || allowed.has(`${n.resourceType}:${n.resourceId}`));
}
async function inbox(hq, { unread, category, cursor, limit = 25, binding }) {
  const scope = { personId: hq.me, state: "DELIVERED", channel: "IN_APP", OR: [{ entityId: hq.entityId }, { entityId: null }] };
  const at = cursor ? decodeCursor(binding, cursor, { now: hq.now.getTime(), env: hq.deps.env }) : null;
  const where = { AND: [scope, category ? { category } : {}, unread === undefined ? {} : { readAt: unread ? null : { not: null } }, at ? { OR: [{ createdAt: { lt: new Date(at[0]) } }, { createdAt: new Date(at[0]), id: { lt: at[1] } }] } : {}] };
  const page = await hq.db.hqNotice.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1 });
  const unseen = await hq.db.hqNotice.findMany({ where: { AND: [scope, { readAt: null }] }, orderBy: { createdAt: "desc" }, take: 500 });
  const last = page[limit - 1];
  return { items: await eligible(hq, page.slice(0, limit)), unseen: (await eligible(hq, unseen)).length, capped: unseen.length === 500, next: page.length > limit ? [last.createdAt.toISOString(), last.id] : null };
}
op("GET", "/me/inbox", "self.inbox", { summary: "Your notices", list: true, query: { unread: t.flag.optional(), category: z.string().regex(/^[A-Z_]{2,32}$/).optional() },
  async run(hq, { query }) {
    const binding = { actor: hq.actor, route: hq.op.id, filters: { unread: query.unread ?? null, category: query.category ?? null }, sort: "createdAt" };
    const found = await inbox(hq, { ...query, binding });
    return { data: { items: found.items.map((n) => resources.project(resources.get("NOTICE"), n)), unseenCount: found.unseen, unseenCapped: found.capped }, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: found.next ? encodeCursor(binding, found.next, { now: hq.now.getTime(), env: hq.deps.env }) : null } };
  } });
op("POST", "/me/inbox/{id}/ack", "self.inbox", { match: false, summary: "Acknowledge a notice", resource: "NOTICE",
  async run(hq, _i, row) {
    await hq.save("NOTICE", row, { readAt: row.readAt || hq.now, ackAt: row.ackAt || hq.now });
    if (row.notificationId) await hq.db.notification.updateMany({ where: { id: row.notificationId, adminUserId: { in: await mine(hq) } }, data: { isRead: true } });
    return { type: "NOTICE", id: row.id };
  } });

// --- Search ---------------------------------------------------------------------------------
const SEARCHABLE = { WORK: "WORK", REQUEST: "REQUEST", DEPARTMENT: "DEPARTMENT", UNIT: "UNIT", RECORD: "RECORD", BUSINESS: "BUSINESS", STAFF: "APPOINTMENT" };
const snippet = (value, q) => {
  const text = String(value || "");
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  return at < 0 ? null : { before: text.slice(Math.max(0, at - 30), at), match: text.slice(at, at + q.length), after: text.slice(at + q.length, at + q.length + 30) };
};
op("GET", "/search", "search.use", { summary: "Search what you can see", list: true, query: { q: t.label(120, 2), types: z.string().transform((v) => v.split(",")).pipe(z.array(z.enum(Object.keys(SEARCHABLE))).min(1).max(8)).optional(), departmentId: t.id.optional() },
  async run(hq, { query }) {
    const limit = query.limit || 25;
    const types = query.types || Object.keys(SEARCHABLE);
    const binding = { actor: hq.actor, route: hq.op.id, filters: { q: query.q, types, departmentId: query.departmentId || null }, sort: "updatedAt" };
    const at = query.cursor ? decodeCursor(binding, query.cursor, { now: hq.now.getTime(), env: hq.deps.env }) : null;
    const after = at ? { OR: [{ updatedAt: { lt: new Date(at[0]) } }, { updatedAt: new Date(at[0]), id: { lt: at[1] } }] } : {};
    const contains = { contains: query.q, mode: "insensitive" };
    const found = (await Promise.all(types.map(async (type) => {
      const resource = resources.get(SEARCHABLE[type]);
      const staff = type === "STAFF";
      const scope = staff ? hq.where("APPOINTMENT", "staff.read") : hq.where(resource.type);
      if (!scope || (!staff && !resource.search)) return [];
      const text = staff ? { personRef: { displayName: contains }, state: "ACTIVE", startsAt: { lte: hq.now }, AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: hq.now } }] }] } : { OR: resource.search.map((f) => ({ [f]: contains })) };
      const inside = !query.departmentId ? {} : resource.dims.department ? (typeof resource.dims.department === "function" ? resource.dims.department(query.departmentId) : { [resource.dims.department]: query.departmentId }) : { id: { in: [] } };
      const rows = await hq.db[resource.delegate].findMany({ where: { AND: [scope, text, inside, after] }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: limit + 1, include: resource.include });
      return rows.map((row) => {
        // Only fields this person may read can match or be highlighted.
        const allowed = hq.policy.match(staff ? "staff.read" : resource.readAction, resource.dims, row)?.fields || [];
        const fields = staff ? [["name", row.personRef.displayName]] : resource.search.filter((f) => !allowed.length || allowed.includes(f)).map((f) => [f, row[f]]);
        const hit = fields.map(([field, value]) => [field, snippet(value, query.q)]).find(([, s]) => s);
        return hit && { type, id: staff ? row.personId : row.id, sortId: row.id, updatedAt: row.updatedAt, title: staff ? row.personRef.displayName : !allowed.length || allowed.includes(resource.label) ? row[resource.label] : null, status: staff ? row.officeRef.title : row[resource.status], highlight: { field: hit[0], ...hit[1] } };
      }).filter(Boolean);
    }))).flat().sort((a, b) => b.updatedAt - a.updatedAt || (a.sortId < b.sortId ? 1 : -1));
    const page = found.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(({ sortId: _s, ...r }) => plain(r)), meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: found.length > limit ? encodeCursor(binding, [last.updatedAt.toISOString(), last.sortId], { now: hq.now.getTime(), env: hq.deps.env }) : null } };
  } });

module.exports = { eligible };
