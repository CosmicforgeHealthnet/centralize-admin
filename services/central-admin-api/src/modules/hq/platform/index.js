"use strict";

// W25: versioned settings, readiness, exceptions, jobs, audit, calendars,
// announcements and restricted exports.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const approvals = require("../requests/approvals");
const { names } = require("../people");
const health = require("./health");
const { ticket } = require("../evidence");
const { EXPORTS } = require("./exports");

const DAY = 86_400_000;
resources.define("SETTING", { model: "HqSettingVersion", readAction: "settings.read", fields: ["departmentId", "scopeKey", "key", "revision", "typedValue", "mandatory", "reason", "restoredFrom", "validFrom", "validTo", "updatedAt"], actions: { "settings.publish": ["DRAFT", "PUBLISHED"] } });
resources.define("EXCEPTION", { model: "HqExceptionCase", status: "state", readAction: "exception.read", label: "title", dims: { assigned: ["ownerId"] }, fields: ["kind", "title", "severity", "departmentId", "ownerId", "resourceType", "resourceId", "firstSeen", "lastSeen", "occurrences", "dueAt", "resolutionRef", "updatedAt"], actions: { "exception.manage": true },
  extend: async (row, hq) => { const events = await hq.db.hqExceptionEvent.findMany({ where: { exceptionId: row.id }, orderBy: [{ recordedAt: "asc" }, { id: "asc" }], take: 200 }); const people = await names(hq.db, [row.ownerId, ...events.flatMap((e) => [e.actorId, e.toOwnerId])]); return { ownerName: people.get(row.ownerId) || null, timeline: events.map((e) => ({ event: e.event, reason: e.reason, severity: e.severity, evidenceIds: e.evidenceIds, actorName: people.get(e.actorId) || "System", toOwnerName: people.get(e.toOwnerId) || null, recordedAt: e.recordedAt })) }; } });
resources.define("JOB", { model: "HqOutbox", status: "state", readAction: "job.read", orderBy: { field: "occurredAt", dir: "desc" }, fields: ["type", "queue", "aggregateType", "aggregateId", "attempt", "maxAttempts", "nextAt", "leaseUntil", "lastErrorCode", "occurredAt", "finishedAt"], actions: { "job.retry": ["DEAD", "UNKNOWN"] } });
resources.define("AUDIT", { model: "HqAuditEntry", status: null, readAction: "audit.read", fields: ["actorKind", "actorId", "representedOfficeId", "assignmentId", "decision", "action", "resourceType", "resourceId", "departmentId", "grantId", "ruleVersion", "reasonCode", "correlationId", "redactedDiff", "recordedAt"] });
resources.define("MIGRATION_RUN", { model: "HqTransitionRun", status: "state", tenant: false, readAction: "migration.read", fields: ["kind", "watermark", "dryRun", "startedAt", "finishedAt", "counts", "changeReference", "targetEnvironment"] });
resources.define("CALENDAR", { model: "HqCalendar", status: "state", readAction: "calendar.read", label: "name", fields: ["name", "departmentId", "currentRevision", "updatedAt"] });
resources.define("CALENDAR_VERSION", { model: "HqCalendarVersion", status: null, readAction: "calendar.read", fields: ["calendarId", "revision", "zone", "weekdayPeriods", "holidays", "validFrom", "validTo"] });
// Department notices reach people assigned there, not the whole company.
resources.define("ANNOUNCEMENT", { model: "HqAnnouncement", status: "state", readAction: "notice.read", label: "title", orderBy: { field: "publishAt", dir: "desc" }, fields: ["departmentId", "unitId", "title", "body", "publishAt", "expiresAt", "authorId"],
  scopeWhere: (hq) => { if (!hq.me) return {}; const here = (hq.actor.appointments || []).filter((a) => a.entityId === hq.entityId).map((a) => a.officeRef); return { AND: [{ OR: [{ authorId: hq.me }, { departmentId: null }, { departmentId: { in: here.map((o) => o.departmentId).filter(Boolean) }, OR: [{ unitId: null }, { unitId: { in: here.map((o) => o.unitId).filter(Boolean) } }] }] }] }; } });
resources.define("EXPORT", { model: "HqExportJob", status: "state", readAction: "export.read", dims: { self: ["requesterId"] }, fields: ["type", "departmentId", "filter", "fields", "purpose", "rowCount", "bytes", "expiresAt", "failureCode", "operationId", "createdAt"] });

// --- Settings --------------------------------------------------------------------------
const SETTINGS = {
  locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/), zone: t.zone, displayName: t.name, currency: t.currency, businessCalendarId: t.id, weekStartsOn: t.int(0, 6),
  requestNoticeTemplate: t.text(500, 3), announcementFooter: t.text(300), quietHours: z.strictObject({ from: t.localTime, to: t.localTime }), exportRetentionHours: t.int(1, 72), productReadiness: z.record(z.string().regex(/^[a-z0-9-]{2,64}$/), z.enum(["VISIBLE", "HIDDEN"])), featureAvailability: z.record(z.string().regex(/^[a-z][A-Za-z0-9]{1,40}$/), z.boolean()),
};
const SETTING_KEYS = Object.keys(SETTINGS);
const settingScope = z.strictObject({ departmentId: t.id.optional() });
const scopeKey = (departmentId) => (departmentId ? `DEPARTMENT:${departmentId}` : "ENTITY");
const inForce = (now) => ({ status: "PUBLISHED", validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] });

op("GET", "/settings", "settings.read", { summary: "Effective settings", query: { departmentId: t.id.optional(), key: z.enum(SETTING_KEYS).optional() },
  async run(hq, { query }) {
    const scope = hq.where("SETTING");
    if (query.departmentId) await hq.must("DEPARTMENT", query.departmentId, { field: "departmentId" });
    const own = scope ? await hq.db.hqSettingVersion.findMany({ where: { AND: [{ entityId: hq.entityId, ...inForce(hq.now), ...(query.key ? { key: query.key } : {}) }, { OR: [{ departmentId: null }, ...(query.departmentId ? [{ AND: [{ departmentId: query.departmentId }, scope] }] : [])] }] } }) : [];
    const keys = query.key ? [query.key] : SETTING_KEYS;
    return { scope: query.departmentId ? { departmentId: query.departmentId } : {}, settings: keys.map((key) => {
      const company = own.find((r) => r.key === key && !r.departmentId);
      const local = own.find((r) => r.key === key && r.departmentId);
      const row = company?.mandatory ? company : local || company;
      const fallback = { zone: hq.actor.entityZone, currency: hq.actor.entityCurrency }[key] ?? null;
      return { key, value: row ? row.typedValue : fallback, origin: row ? (row.departmentId ? "DEPARTMENT" : "COMPANY") : fallback ? "COMPANY_RECORD" : "UNSET", mandatory: Boolean(row?.mandatory), id: row?.id || null, revision: row?.revision || null, validFrom: row?.validFrom.toISOString() || null };
    }) };
  } });
async function parentRule(hq, { key, departmentId }) {
  if (departmentId && await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, key, departmentId: null, mandatory: true, ...inForce(hq.now) } })) throw hqError("INVALID_SCOPE", "The company rule for this setting is mandatory", { field: "key" });
}
op("POST", "/settings", "settings.edit", { mfa: true, summary: "Draft a setting change", body: { scope: settingScope, key: z.enum(SETTING_KEYS), typedValue: z.unknown(), mandatory: t.bool.optional(), effectiveAt: t.time, reason: t.reason },
  async run(hq, { body }) {
    const { departmentId } = body.scope;
    hq.require("settings.edit", { type: "SETTING", departmentId: departmentId || null });
    if (departmentId) await hq.must("DEPARTMENT", departmentId, { field: "scope.departmentId" });
    if (departmentId && body.mandatory) throw hqError("INVALID_INPUT", "Only a company setting can be mandatory", { field: "mandatory" });
    const parsed = SETTINGS[body.key].safeParse(body.typedValue);
    if (!parsed.success) throw hqError("INVALID_INPUT", `This is not a valid value for ${body.key}`, { field: "typedValue" });
    if (/https?:\/\//i.test(JSON.stringify(parsed.data))) throw hqError("INVALID_INPUT", "Links are not accepted in settings", { field: "typedValue" });
    if (body.key === "businessCalendarId") await hq.must("CALENDAR", parsed.data, { where: { state: "ACTIVE" }, field: "typedValue" });
    await parentRule(hq, { key: body.key, departmentId });
    await hq.lockEntity("settings");
    const last = await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, scopeKey: scopeKey(departmentId), key: body.key }, orderBy: { revision: "desc" } });
    const row = await hq.create("SETTING", { departmentId: departmentId || null, scopeKey: scopeKey(departmentId), key: body.key, revision: (last?.revision || 0) + 1, typedValue: parsed.data, mandatory: Boolean(body.mandatory), reason: body.reason, validFrom: body.effectiveAt });
    return { type: "SETTING", id: row.id, created: true, departmentId };
  } });
async function publishSetting(hq, row, approvalRef) {
  await parentRule(hq, row);
  const from = row.validFrom > hq.now ? row.validFrom : hq.now;
  for (const old of await hq.db.hqSettingVersion.findMany({ where: { entityId: hq.entityId, scopeKey: row.scopeKey, key: row.key, status: "PUBLISHED", id: { not: row.id }, OR: [{ validTo: null }, { validTo: { gt: from } }] } })) {
    await hq.save("SETTING", old, old.validFrom >= from ? { status: "SUPERSEDED", validTo: old.validFrom } : { validTo: from });
  }
  const next = await hq.save("SETTING", row, { status: "PUBLISHED", validFrom: from, approvalId: approvalRef });
  hq.emit("policy.changed", { aggregateType: "SETTING", aggregateId: row.id, aggregateVersion: next.version, payload: { key: row.key } });
  return next;
}
op("POST", "/settings/{id}/publish", "settings.publish", { mfa: true, summary: "Publish a reviewed setting", resource: "SETTING", body: { approvalRef: t.id, revision: t.int(1, 1e6) },
  async run(hq, { body }, row) {
    if (row.status !== "DRAFT" || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    await hq.lockEntity("settings");
    await approvals.consumeApproval(hq, body.approvalRef, { row });
    await publishSetting(hq, row, body.approvalRef);
    return { type: "SETTING", id: row.id, departmentId: row.departmentId };
  } });
op("POST", "/settings/{id}/restore", "settings.publish", { mfa: true, summary: "Restore an earlier value as a new version", resource: "SETTING", body: { priorRevision: t.int(1, 1e6), reason: t.reason, approvalRef: t.id },
  async run(hq, { body }, row) {
    if (row.status !== "PUBLISHED") throw hqError("INVALID_TRANSITION", "Restore from the version in force");
    await hq.lockEntity("settings");
    const prior = await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, scopeKey: row.scopeKey, key: row.key, revision: body.priorRevision, status: { not: "DRAFT" }, id: { not: row.id } } });
    if (!prior) throw hqError("INVALID_SCOPE", "That earlier version was never in force", { field: "priorRevision" });
    await approvals.consumeApproval(hq, body.approvalRef, { row, body });
    const last = await hq.db.hqSettingVersion.findFirst({ where: { entityId: hq.entityId, scopeKey: row.scopeKey, key: row.key }, orderBy: { revision: "desc" } });
    const made = await hq.create("SETTING", { departmentId: row.departmentId, scopeKey: row.scopeKey, key: row.key, revision: last.revision + 1, typedValue: prior.typedValue, mandatory: prior.mandatory, reason: body.reason, restoredFrom: prior.revision, validFrom: hq.now });
    await publishSetting(hq, made, body.approvalRef);
    return { type: "SETTING", id: made.id, created: true, departmentId: row.departmentId };
  } });

// --- Readiness, exceptions, jobs, audit ------------------------------------------------------
op("GET", "/readiness", "health.read", { summary: "Dependency states", query: { scope: z.enum(["GLOBAL"]).optional(), component: z.enum(health.COMPONENTS).optional() },
  async run(hq, { query }) {
    const components = await health.current(hq.db, { environment: hq.deps.environment, now: hq.now, component: query.component });
    const states = components.filter((c) => c.required).map((c) => c.state);
    const overall = states.includes("UNAVAILABLE") ? "UNAVAILABLE" : states.some((s) => s !== "READY") ? "UNKNOWN" : components.some((c) => ["DEGRADED", "UNAVAILABLE", "UNKNOWN"].includes(c.state)) ? "DEGRADED" : "READY";
    return { overall, environment: hq.deps.environment, components };
  } });
op("GET", "/exceptions", "exception.read", { summary: "Open operational issues", list: true, query: { ownerId: t.id.optional(), severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).optional(), state: z.enum(["OPEN", "ACKNOWLEDGED", "MITIGATED", "RESOLVED"]).optional() },
  run: (hq, { query }) => hq.list("EXCEPTION", { query, where: { state: query.state || { not: "RESOLVED" }, ...(query.ownerId ? { ownerId: query.ownerId } : {}), ...(query.severity ? { severity: query.severity } : {}) } }) });
op("GET", "/exceptions/{id}", "exception.read", { summary: "Issue and timeline", resource: "EXCEPTION", run: (hq, _i, row) => hq.present("EXCEPTION", row) });
const MOVES = { ACK: [["OPEN"], "ACKNOWLEDGED"], ASSIGN: [["OPEN", "ACKNOWLEDGED", "MITIGATED"], null], ESCALATE: [["OPEN", "ACKNOWLEDGED", "MITIGATED"], null], RESOLVE: [["ACKNOWLEDGED", "MITIGATED"], "RESOLVED"], REOPEN: [["RESOLVED"], "OPEN"] };
op("POST", "/exceptions/{id}/events", "exception.manage", { summary: "Acknowledge, assign, escalate or resolve", resource: "EXCEPTION", body: { event: z.enum(Object.keys(MOVES)), reason: t.reason, evidenceIds: t.ids.optional(), ownerId: t.id.optional() },
  async run(hq, { body }, row) {
    const [from, to] = MOVES[body.event];
    if (!from.includes(row.state)) throw hqError("INVALID_TRANSITION");
    if (["ASSIGN", "ESCALATE"].includes(body.event)) {
      if (!body.ownerId) throw hqError("INVALID_INPUT", "Name the new owner", { field: "ownerId" });
      await hq.member(body.ownerId, { field: "ownerId" });
    }
    await approvals.requireClean(hq, body.evidenceIds);
    if (body.event === "RESOLVE") {
      if (!body.evidenceIds?.length && !row.resourceType) throw hqError("INCOMPLETE_EVIDENCE", "Attach the recovery check");
      if (row.resourceType === "COMPONENT") { // recovery needs a fresh observation, not an assertion
        const [now] = await health.current(hq.db, { environment: hq.deps.environment, now: hq.now, component: row.resourceId });
        if (!["READY", "DISABLED"].includes(now?.state)) throw hqError("INCOMPLETE_EVIDENCE", "The component has not been observed healthy since this issue");
      }
      if (row.resourceType === "JOB" && await hq.db.hqOutbox.count({ where: { id: row.resourceId, state: { in: ["DEAD", "UNKNOWN"] } } })) throw hqError("INCOMPLETE_EVIDENCE", "The failed job is still unresolved");
    }
    await approvals.linkEvidence(hq, body.evidenceIds, { type: "EXCEPTION", id: row.id, version: row.version, purpose: body.event });
    const worse = { INFO: "WARNING", WARNING: "HIGH", HIGH: "CRITICAL", CRITICAL: "CRITICAL" }[row.severity];
    const next = await hq.save("EXCEPTION", row, { state: to || undefined, ownerId: body.ownerId || (body.event === "ACK" && !row.ownerId ? hq.me : undefined), severity: body.event === "ESCALATE" ? worse : undefined, resolutionRef: body.event === "RESOLVE" ? body.reason.slice(0, 200) : undefined });
    await hq.db.hqExceptionEvent.create({ data: { exceptionId: row.id, event: body.event, reason: body.reason, evidenceIds: body.evidenceIds || [], toOwnerId: body.ownerId || null, severity: next.severity, actorId: hq.me } });
    hq.emit("exception.changed", { aggregateType: "EXCEPTION", aggregateId: row.id, aggregateVersion: next.version, payload: { exceptionId: row.id, recipients: next.ownerId && next.ownerId !== hq.me ? [next.ownerId] : [], title: "An operational issue was updated", resource: { type: "EXCEPTION", id: row.id } } });
    return { type: "EXCEPTION", id: row.id, departmentId: row.departmentId };
  } });
op("GET", "/jobs", "job.read", { mfa: true, summary: "Background work status", list: true, query: { kind: z.string().regex(/^[a-z][a-z.]{2,60}$/).optional(), state: z.enum(["PENDING", "LEASED", "DONE", "DEAD", "UNKNOWN", "SUPPRESSED"]).optional(), age: z.coerce.number().int().min(1).max(43_200).optional() },
  run: (hq, { query }) => hq.list("JOB", { query, where: { ...(query.kind ? { type: query.kind } : {}), ...(query.state ? { state: query.state } : { state: { not: "DONE" } }), ...(query.age ? { occurredAt: { lte: new Date(hq.now.getTime() - query.age * 60_000) } } : {}) } }) });
op("POST", "/jobs/{id}/retry", "job.retry", { mfa: true, match: false, summary: "Retry a stopped job", resource: "JOB", body: { reason: t.reason, reviewRef: t.id.optional() },
  async run(hq, { body }, row) {
    if (!["DEAD", "UNKNOWN"].includes(row.state)) throw hqError("INVALID_TRANSITION", "Only a stopped job can be retried");
    if (row.state === "UNKNOWN") throw hqError("INVALID_TRANSITION", "Its outcome is unknown. Check it with the owner instead of sending it again");
    if (["executions", "exits"].includes(row.queue) && !body.reviewRef) throw hqError("INCOMPLETE_EVIDENCE", "Name the review that cleared this retry", { field: "reviewRef" });
    if (body.reviewRef && !(await hq.db.hqRequestVersion.count({ where: { id: body.reviewRef, entityId: hq.entityId } })) && !(await hq.db.hqExceptionCase.count({ where: { id: body.reviewRef, entityId: hq.entityId, state: { not: "OPEN" } } }))) throw hqError("INVALID_SCOPE", "That review was not found", { field: "reviewRef" });
    await hq.save("JOB", row, { state: "PENDING", attempt: 0, nextAt: hq.now, leaseUntil: null, workerId: null, finishedAt: null });
    hq.note(`JOB:${row.id}:reason`, { reason: body.reason, reviewRef: body.reviewRef || null });
    return { type: "JOB", id: row.id, http: 202 };
  } });
op("GET", "/audit", "audit.read", { mfa: true, summary: "Immutable audit entries", list: true, query: { targetRef: t.legacyId.optional(), actorId: t.id.optional(), action: z.string().regex(/^[a-z][A-Za-z.:]{2,60}$/).optional(), from: t.time, to: t.time },
  async run(hq, { query }) {
    if (query.to <= query.from || query.to - query.from > 93 * DAY) throw hqError("INVALID_INPUT", "Use a period of up to 93 days", { field: "to" });
    return hq.list("AUDIT", { query, where: { recordedAt: { gte: query.from, lt: query.to }, ...(query.targetRef ? { resourceId: query.targetRef } : {}), ...(query.actorId ? { actorId: query.actorId } : {}), ...(query.action ? { action: query.action } : {}) } });
  } });
op("GET", "/migration-runs/{id}", "migration.read", { mfa: true, summary: "Reconciliation evidence", resource: "MIGRATION_RUN",
  async run(hq, _i, row) {
    const group = await hq.db.hqLegacyMap.groupBy({ by: ["sourceType", "result"], where: { runId: row.id }, _count: { _all: true } });
    return { ...(await hq.present("MIGRATION_RUN", row)), results: group.map((g) => ({ sourceType: g.sourceType, result: g.result, count: g._count._all })), unresolved: group.filter((g) => g.result === "UNRESOLVED").reduce((n, g) => n + g._count._all, 0) };
  } });

// --- Business calendars ------------------------------------------------------------------------
const periods = z.array(z.strictObject({ from: t.localTime, to: t.localTime }).refine((v) => v.to > v.from, "to must be after from")).max(4).refine((v) => v.every((p, i) => !i || p.from >= v[i - 1].to), "Periods must be in order and not overlap");
op("GET", "/calendars", "calendar.read", { summary: "Working periods and holidays", list: true, query: { departmentId: t.id.optional(), at: t.time.optional() },
  run: (hq, { query }) => hq.list("CALENDAR", { query, where: query.departmentId ? { OR: [{ departmentId: query.departmentId }, { departmentId: null }] } : {}, map: async (row) => { const v = await require("../calendar").calendarAt(hq, row.id, query.at || hq.now); return { effective: v ? resources.project(resources.get("CALENDAR_VERSION"), v) : null }; } }) });
op("POST", "/calendars", "calendar.manage", { mfa: true, summary: "Publish a calendar version", body: { scope: z.strictObject({ departmentId: t.id.optional(), name: t.name }), zone: t.zone, weekdayPeriods: z.strictObject(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), periods.optional()]))).refine((v) => Object.values(v).some((p) => p?.length), "Add at least one working period"), holidays: z.array(t.date).max(200).refine((v) => new Set(v).size === v.length, "Holidays must be distinct"), term: t.term, approvalRef: t.id },
  async run(hq, { body }) {
    hq.require("calendar.manage", { type: "CALENDAR", departmentId: body.scope.departmentId || null });
    if (body.scope.departmentId) await hq.must("DEPARTMENT", body.scope.departmentId, { field: "scope.departmentId" });
    await hq.lockEntity("calendars");
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    const existing = await hq.db.hqCalendar.findUnique({ where: { entityId_name: { entityId: hq.entityId, name: body.scope.name } } });
    if (existing && existing.departmentId !== (body.scope.departmentId || null)) throw hqError("CONFLICTING_TERM", "That calendar name belongs to another scope", { field: "scope.name" });
    const calendar = existing || await hq.create("CALENDAR", { name: body.scope.name, departmentId: body.scope.departmentId || null });
    await hq.create("CALENDAR_VERSION", { calendarId: calendar.id, revision: calendar.currentRevision + 1, zone: body.zone, weekdayPeriods: plain(body.weekdayPeriods), holidays: [...body.holidays].sort(), validFrom: body.term.startsAt, validTo: body.term.endsAt || null, approvalRef: body.approvalRef });
    await hq.save("CALENDAR", calendar, { currentRevision: calendar.currentRevision + 1 });
    return { type: "CALENDAR", id: calendar.id, created: true, departmentId: body.scope.departmentId };
  } });

// --- Announcements ------------------------------------------------------------------------------
op("GET", "/announcements", "notice.read", { summary: "Current announcements", list: true, query: { activeAt: t.time.optional() },
  run: (hq, { query }) => { const at = query.activeAt && query.activeAt < hq.now ? query.activeAt : hq.now; return hq.list("ANNOUNCEMENT", { query, where: { state: { in: ["PUBLISHED", "EXPIRED"] }, publishAt: { lte: at }, expiresAt: { gt: at } } }); } });
op("POST", "/announcements", "notice.publish", { mfa: true, summary: "Schedule an announcement", body: { audienceScope: z.strictObject({ departmentId: t.id.optional(), unitId: t.id.optional() }), title: t.label(160, 3), body: t.text(4000, 3), publishAt: t.time, expiresAt: t.time, approvalRef: t.id },
  async run(hq, { body }) {
    const { departmentId, unitId } = body.audienceScope;
    if (unitId && !departmentId) throw hqError("INVALID_INPUT", "Send departmentId with unitId", { field: "audienceScope.departmentId" });
    hq.require("notice.publish", { type: "ANNOUNCEMENT", departmentId: departmentId || null, unitId: unitId || null });
    if (departmentId) await hq.must("DEPARTMENT", departmentId, { where: { status: "ACTIVE" }, field: "audienceScope.departmentId" });
    if (unitId) await hq.must("UNIT", unitId, { where: { departmentId, status: "ACTIVE" }, field: "audienceScope.unitId" });
    if (body.expiresAt <= body.publishAt || body.expiresAt <= hq.now || body.expiresAt - body.publishAt > 366 * DAY) throw hqError("INVALID_INPUT", "Use an expiry after the publish time and within a year", { field: "expiresAt" });
    await approvals.consumeApproval(hq, body.approvalRef, { body });
    const row = await hq.create("ANNOUNCEMENT", { departmentId: departmentId || null, unitId: unitId || null, title: body.title, body: body.body, publishAt: body.publishAt, expiresAt: body.expiresAt, approvalRef: body.approvalRef, authorId: hq.me });
    hq.emit("announcement.due", { aggregateType: "ANNOUNCEMENT", aggregateId: row.id, payload: { announcementId: row.id }, nextAt: body.publishAt > hq.now ? body.publishAt : hq.now });
    return { type: "ANNOUNCEMENT", id: row.id, created: true, departmentId };
  } });

// --- Exports --------------------------------------------------------------------------------------
op("POST", "/exports", "export.create", { mfa: true, summary: "Request a restricted export", body: { type: z.enum(Object.keys(EXPORTS)), filter: z.strictObject({ departmentId: t.id.optional(), status: t.label(40).optional(), from: t.time.optional(), to: t.time.optional() }), fields: z.array(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/)).min(1).max(30).refine((v) => new Set(v).size === v.length, "Fields must be distinct"), purpose: t.text(300, 10), decisionRef: t.id },
  async run(hq, { body }) {
    const spec = EXPORTS[body.type];
    if (!hq.deps.storage?.available || !hq.deps.config.worker) throw hqError("SOURCE_UNAVAILABLE", "Exports are not available in this environment");
    hq.require("export.create", { type: "EXPORT", departmentId: body.filter.departmentId || null });
    if (!hq.policy.has(spec.action)) throw hqError("SCOPE_DENIED");
    const unknown = body.fields.find((f) => !spec.fields.includes(f));
    if (unknown) throw hqError("INVALID_INPUT", `${unknown} cannot be exported`, { field: "fields" });
    await approvals.consumeApproval(hq, body.decisionRef, { body });
    const row = await hq.create("EXPORT", { type: body.type, departmentId: body.filter.departmentId || null, filter: plain(body.filter), fields: body.fields, purpose: body.purpose, decisionRef: body.decisionRef, requesterId: hq.me, assignmentId: hq.actor.assignment?.id || null, policyEpoch: hq.actor.epoch });
    const accepted = await hq.accept("EXPORT", { type: "EXPORT", id: row.id, effectRef: `export:${row.id}`, departmentId: row.departmentId, event: "export.requested", payload: { exportId: row.id } });
    await hq.save("EXPORT", row, { operationId: accepted.operationId });
    return { type: "EXPORT", id: row.id, http: 202, departmentId: row.departmentId, extra: accepted };
  } });
op("GET", "/exports/{id}", "export.read", { mfa: true, summary: "Export status and one-use result", resource: "EXPORT",
  async run(hq, _i, row) {
    if (row.requesterId !== hq.me) throw notFound();
    const view = await hq.present("EXPORT", row);
    if (row.state !== "READY") return view;
    if (row.expiresAt <= hq.now) return { ...view, status: "EXPIRED" };
    // A role, scope or membership change since the request voids the file.
    if (row.policyEpoch !== hq.actor.epoch) return { ...view, status: "REVOKED", reason: "Your access changed. Request a new export" };
    const made = await ticket(hq, { exportId: row.id, targetKind: "EXPORT", targetId: row.id, purpose: row.purpose });
    return { ...view, result: { header: "X-HQ-Download-Ticket", ticket: made.value, url: `/api/v1/hq/evidence/${row.id}/content`, expiresAt: made.row.expiresAt.toISOString() } };
  } });

module.exports = { publishSetting, SETTINGS };
