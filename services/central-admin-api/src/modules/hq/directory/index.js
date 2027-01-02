"use strict";

// W04/W05/W11: departments, units, positions, appointments, reporting,
// plans, service catalogue, shares and the department inbox.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const approvals = require("../requests/approvals");
const corporate = require("../corporate");
const { assertNoCycle } = require("./graph");
const lifecycle = require("./appointments");
const grants = require("../access/grants");
const work = require("../work/service");
const actionCatalogue = require("../actions");
const { names, activeAppointments, requireStaff } = require("../people");

const LEADERSHIP = ["EXECUTIVE", "HOD", "DEPUTY"];
const inDepartment = (field) => (value) => ({ officeRef: { [field]: value } });
const live = (now) => ({ state: { in: ["ACTIVE", "SCHEDULED"] }, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] });

resources.define("TEMPLATE", { model: "HqDepartmentTemplate", status: null, tenant: false, readAction: "dept.catalogue", label: "name", fields: ["code", "divisionCode", "name", "unitSuggestions", "roleSuggestions", "leadTitle", "executiveOffice", "toolPhase", "legacyValues", "scopeVersion"] });
resources.define("DEPARTMENT", {
  model: "HqDepartment", readAction: "dept.read", label: "name", search: ["name", "code"], history: true, dims: { department: "id", self: ["serviceOwnerId"] }, fields: ["code", "templateId", "name", "parentId", "mandate", "leadOfficeId", "serviceOwnerId", "startAt", "endAt", "successorId", "updatedAt"],
  actions: { "dept.edit": ["ACTIVE", "PLANNED"], "dept.lifecycle": ["PLANNED", "ACTIVE", "PAUSED"] },
  extend: async (row, hq) => {
    const [units, leads, plan, openWork, overdue, staff] = await Promise.all([
      hq.db.hqUnit.findMany({ where: { departmentId: row.id, status: { not: "RETIRED" } }, select: { id: true, code: true, name: true, status: true, parentId: true }, orderBy: { code: "asc" }, take: 100 }),
      hq.db.hqAppointment.findMany({ where: { entityId: hq.entityId, officeRef: { departmentId: row.id, kind: { in: LEADERSHIP } }, ...live(hq.now) }, include: { officeRef: { select: { title: true, kind: true } }, personRef: { select: { displayName: true } } } }),
      hq.db.hqDepartmentPlan.findFirst({ where: { departmentId: row.id, status: "APPROVED" }, orderBy: [{ period: "desc" }, { revision: "desc" }], select: { id: true, period: true, revision: true, objectives: true } }),
      hq.db.hqWorkItem.count({ where: { departmentId: row.id, state: { in: work.OPEN } } }), hq.db.hqWorkItem.count({ where: { departmentId: row.id, state: { in: work.OPEN }, dueAt: { lt: hq.now } } }),
      hq.db.hqAppointment.findMany({ where: { entityId: hq.entityId, officeRef: { departmentId: row.id }, ...live(hq.now) }, distinct: ["personId"], select: { personId: true } }),
    ]);
    const manager = hq.policy.match("workload.read", { type: "WORK", department: "departmentId", unit: "unitId" }, { departmentId: row.id });
    return { leadership: leads.map((a) => ({ appointmentId: a.id, personId: a.personId, name: a.personRef.displayName, title: a.officeRef.title, kind: a.officeRef.kind, acting: Boolean(a.actingForId) })), units, plan, counters: manager ? { staff: staff.length, openWork, overdueWork: overdue } : { staff: staff.length } };
  },
});
resources.define("UNIT", { model: "HqUnit", readAction: "unit.read", label: "name", search: ["name", "code"], history: true, dims: { unit: "id" }, fields: ["departmentId", "parentId", "name", "code", "remit", "validFrom", "validTo", "successorId", "updatedAt"], actions: { "unit.manage": ["ACTIVE", "PAUSED"] } });
resources.define("TEAM_LINK", { model: "HqTeamLink", status: null, readAction: "unit.read", fields: ["unitId", "teamId", "purpose", "startAt", "endAt"] });
resources.define("OFFICE", { model: "HqOffice", status: "state", readAction: "office.read", label: "title", history: true, fields: ["departmentId", "unitId", "title", "kind", "seats", "reportsToOfficeId", "updatedAt"], actions: { "office.manage": ["ACTIVE"] } });
resources.define("APPOINTMENT", { model: "HqAppointment", status: "state", readAction: "appointment.read", include: { officeRef: { select: { departmentId: true, unitId: true, title: true, kind: true } }, personRef: { select: { displayName: true } } }, dims: { self: ["personId"], department: inDepartment("departmentId"), unit: inDepartment("unitId") }, history: true, fields: ["memberId", "personId", "officeId", "home", "actingForId", "startsAt", "endsAt", "reason", "endReason", "updatedAt"], actions: { "appointment.end": ["ACTIVE", "SCHEDULED"] },
  extend: async (row) => ({ personName: row.personRef?.displayName, officeTitle: row.officeRef?.title, officeKind: row.officeRef?.kind, departmentId: row.officeRef?.departmentId, unitId: row.officeRef?.unitId }) });
resources.define("REPORTING_LINE", { model: "HqReportingLine", status: null, readAction: "appointment.read", include: { fromAppointmentRef: { include: { officeRef: { select: { departmentId: true, unitId: true } } } } }, dims: { department: (v) => ({ fromAppointmentRef: { officeRef: { departmentId: v } } }), unit: (v) => ({ fromAppointmentRef: { officeRef: { unitId: v } } }) }, fields: ["fromAppointmentId", "toAppointmentId", "kind", "validFrom", "validTo", "replacementId", "updatedAt"], actions: { "line.manage": true } });
resources.define("PLAN", { model: "HqDepartmentPlan", readAction: "plan.read", fields: ["departmentId", "period", "revision", "objectives", "budgetRef", "staffingPlan", "serviceTargets", "requestId", "updatedAt"], actions: { "plan.submit": ["DRAFT", "RETURNED"] } });
resources.define("SERVICE", { model: "HqServiceOffer", readAction: "offer.read", label: "publicTitle", fields: ["departmentId", "code", "publicTitle", "intakeType", "category", "queueOfficeId", "firstResponseMins", "calendarId", "escalationId", "revision", "updatedAt"], actions: { "offer.publish": ["DRAFT"] } });
resources.define("SHARE", { model: "HqShare", status: null, readAction: "share.read", dims: { self: ["recipientId", "sharerId"] }, fields: ["targetType", "targetId", "targetVersion", "sharerId", "recipientId", "allowedFields", "actions", "purpose", "validFrom", "validTo", "revokedAt", "updatedAt"], actions: { "share.revoke": true }, extend: async (row, hq) => ({ state: row.revokedAt ? "REVOKED" : row.validTo <= hq.now ? "EXPIRED" : row.validFrom > hq.now ? "SCHEDULED" : "ACTIVE" }) });
resources.define("SERVICE_REQUEST", { model: "HqRequest", readAction: "queue.read", dims: { department: "destinationDepartmentId" }, fields: ["family", "typeVersionId", "requesterId", "beneficiaryId", "destinationDepartmentId", "purpose", "dueAt", "respondBy", "assignedToId", "assignedDueAt", "workId", "createdAt", "updatedAt"], actions: { "queue.assign": ["IN_REVIEW", "APPROVED", "EXECUTING"] } });

// --- Departments -------------------------------------------------------------------
op("GET", "/department-templates", "dept.catalogue", { summary: "Department templates", list: true, query: { division: z.string().regex(/^[A-Z0-9]{1,8}$/).optional() },
  run: (hq, { query }) => hq.list("TEMPLATE", { query, sort: { field: "code", dir: "asc" }, where: query.division ? { divisionCode: query.division } : {} }) });
op("GET", "/departments", "dept.read", { summary: "Visible departments", list: true, query: { parentId: t.id.optional(), asOf: t.time.optional(), status: z.enum(["PLANNED", "ACTIVE", "PAUSED", "RETIRED"]).optional() },
  run: (hq, { query }) => hq.list("DEPARTMENT", { query, asOf: query.asOf, sort: { field: "code", dir: "asc" }, where: { ...(query.parentId ? { parentId: query.parentId } : {}), ...(query.status ? { status: query.status } : {}) } }) });
op("POST", "/departments", "dept.create", { mfa: true, controlled: true, summary: "Propose a department", body: { code: t.code, templateId: t.id.optional(), name: t.name, mandate: t.text(1000, 10), parentId: t.id.optional(), leadOfficeId: t.id.optional() },
  async check(hq, { body }) {
    hq.require("dept.create", { type: "DEPARTMENT" });
    if (body.templateId) {
      const template = await hq.db.hqDepartmentTemplate.findUnique({ where: { id: body.templateId } });
      if (!template) throw hqError("INVALID_SCOPE", "That template was not found", { field: "templateId" });
      if (template.code !== body.code) throw hqError("INVALID_INPUT", "A template department keeps its template code", { field: "code" });
    } else if (/^D\d{2}$/.test(body.code)) throw hqError("INVALID_INPUT", "D codes are reserved for the template catalogue", { field: "code" });
    if (body.parentId) await hq.must("DEPARTMENT", body.parentId, { where: { status: { in: ["ACTIVE", "PLANNED"] } }, field: "parentId" });
    if (body.leadOfficeId) await hq.must("OFFICE", body.leadOfficeId, { field: "leadOfficeId" });
    if (await hq.db.hqDepartment.findFirst({ where: { entityId: hq.entityId, code: body.code } })) throw hqError("CONFLICTING_TERM", "This department code is already used", { field: "code" });
  },
  async run(hq, { body }) {
    const row = await hq.create("DEPARTMENT", { code: body.code, templateId: body.templateId || null, name: body.name, mandate: body.mandate, parentId: body.parentId || null, leadOfficeId: body.leadOfficeId || null, startAt: hq.now, requestVersionId: hq.approved?.requestVersionId || null });
    return { type: "DEPARTMENT", id: row.id, created: true };
  } });
op("GET", "/departments/{id}", "dept.read", { summary: "Leadership, units and plan", resource: "DEPARTMENT", query: { asOf: t.time.optional() }, run: (hq, { query }, row) => hq.asOf("DEPARTMENT", row.id, query.asOf) });
op("PATCH", "/departments/{id}", "dept.edit", { summary: "Edit within the mandate", resource: "DEPARTMENT", body: { name: t.name.optional(), remit: t.text(1000, 10).optional(), serviceOwnerId: t.id.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (["RETIRED", "PAUSED"].includes(row.status)) throw hqError("INVALID_TRANSITION");
    if (body.serviceOwnerId) await requireStaff(hq, { personId: body.serviceOwnerId, departmentId: row.id, field: "serviceOwnerId" });
    await hq.save("DEPARTMENT", row, { name: body.name, mandate: body.remit, serviceOwnerId: body.serviceOwnerId }, { reason: body.reason });
    return { type: "DEPARTMENT", id: row.id };
  } });

const DEPARTMENT_MOVES = { ACTIVE: ["PLANNED", "PAUSED"], PAUSED: ["ACTIVE"], RETIRED: ["PLANNED", "ACTIVE", "PAUSED"] };
async function setDepartmentState(hq, row, { state, change }) {
  if (!DEPARTMENT_MOVES[state].includes(row.status)) throw hqError("INVALID_TRANSITION");
  const successor = (change.successorMap || []).find((m) => m.from.id === row.id)?.to;
  let unfinished = 0;
  if (state === "RETIRED") {
    if (await hq.db.hqAppointment.count({ where: { officeRef: { departmentId: row.id }, ...live(hq.now) } })) throw hqError("INVALID_TRANSITION", "Move or end every appointment first");
    for (const item of await hq.db.hqServiceOffer.findMany({ where: { departmentId: row.id, status: "PUBLISHED" } })) await hq.save("SERVICE", item, { status: "RETIRED" });
    for (const g of await hq.db.hqGrant.findMany({ where: { revokedAt: null, scopeRef: { departmentId: row.id } } })) await grants.revoke(hq, g, "Department retired");
  }
  if (state !== "ACTIVE") {
    for (const s of await hq.db.hqSchedule.findMany({ where: { departmentId: row.id, state: "ACTIVE" } })) await hq.save("SCHEDULE", s, { state: "PAUSED", stateReason: `Department ${state.toLowerCase()}` });
    unfinished = await hq.db.hqWorkItem.count({ where: { departmentId: row.id, state: { in: work.OPEN } } });
    if (unfinished) await require("../platform/exceptions").raise(hq, { kind: "DEPARTMENT_UNFINISHED_WORK", severity: "HIGH", title: "Unfinished work in a closed department", departmentId: successor?.type === "DEPARTMENT" ? successor.id : row.id, resourceType: "DEPARTMENT", resourceId: row.id });
  }
  await hq.save("DEPARTMENT", row, { status: state, successorId: successor?.type === "DEPARTMENT" ? successor.id : undefined, endAt: state === "RETIRED" ? hq.now : undefined, requestVersionId: change.requestVersionId }, { changeId: change.id, reason: change.reason });
  await bumpEpoch(hq.db, { entityId: hq.entityId });
  return unfinished;
}
op("POST", "/departments/{id}/state", "dept.lifecycle", { mfa: true, summary: "Apply a reviewed state change", resource: "DEPARTMENT", body: { state: z.enum(["ACTIVE", "PAUSED", "RETIRED"]), effectiveAt: t.time, changeId: t.id },
  async run(hq, { body }, row) {
    await hq.lockEntity("graph");
    const change = await hq.raw("CHANGE", body.changeId, { lock: true });
    if (!change || change.kind !== "DEPARTMENT_STATE" || change.targetId !== row.id || change.state !== "IN_REVIEW") throw hqError("INCOMPLETE_EVIDENCE", "An approved department change is required", { field: "changeId" });
    if (body.effectiveAt < change.effectiveAt) throw hqError("INVALID_INPUT", "This is earlier than the approved date", { field: "effectiveAt" });
    if (!DEPARTMENT_MOVES[body.state].includes(row.status)) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, change.requestVersionId, { row: change, action: "change.apply" });
    if (!(await corporate.impactCurrent(hq, change))) {
      await hq.save("CHANGE", change, { state: "REVIEW_REQUIRED" });
      return { type: "DEPARTMENT", id: row.id, extra: { applied: false, reason: "IMPACT_CHANGED" } };
    }
    if (body.effectiveAt > hq.now) {
      const accepted = await hq.accept("DEPARTMENT_STATE", { type: "CHANGE", id: change.id, effectRef: `change:${change.id}:${change.impactVersion}`, departmentId: row.id, event: "change.scheduled", payload: { changeId: change.id, departmentState: body.state }, nextAt: body.effectiveAt });
      await hq.save("CHANGE", change, { state: "SCHEDULED", operationId: accepted.operationId });
      return { type: "DEPARTMENT", id: row.id, http: 202, extra: accepted };
    }
    const unfinished = await setDepartmentState(hq, row, { state: body.state, change });
    await hq.save("CHANGE", change, { state: "APPLIED", appliedAt: hq.now });
    return { type: "DEPARTMENT", id: row.id, extra: { applied: true, unfinishedWork: unfinished } };
  } });

// --- Units ---------------------------------------------------------------------------
op("GET", "/units", "unit.read", { summary: "Units of a department", list: true, query: { departmentId: t.id, parentId: t.id.optional() },
  run: (hq, { query }) => hq.list("UNIT", { query, sort: { field: "code", dir: "asc" }, where: { departmentId: query.departmentId, ...(query.parentId ? { parentId: query.parentId } : {}) }, map: async (row) => ({ leads: (await activeAppointments(hq.db, { unitIds: [row.id], at: hq.now })).filter((a) => ["MANAGER", "LEAD"].includes(a.officeRef.kind)).map((a) => ({ personId: a.personId, name: a.personRef.displayName, kind: a.officeRef.kind })) }) }) });
op("POST", "/units", "unit.manage", { summary: "Create a unit", body: { departmentId: t.id, code: t.code, name: t.name, parentId: t.id.optional(), remit: t.text(1000, 3) },
  async run(hq, { body }) {
    hq.require("unit.manage", { type: "UNIT", departmentId: body.departmentId, id: body.parentId });
    const department = await hq.must("DEPARTMENT", body.departmentId, { field: "departmentId" });
    if (!["ACTIVE", "PLANNED"].includes(department.status)) throw hqError("INVALID_TRANSITION", "This department is not active");
    if (body.parentId) await hq.must("UNIT", body.parentId, { where: { departmentId: department.id, status: "ACTIVE" }, field: "parentId" });
    if (await hq.db.hqUnit.findFirst({ where: { departmentId: department.id, code: body.code } })) throw hqError("CONFLICTING_TERM", "This unit code is already used", { field: "code" });
    const row = await hq.create("UNIT", { departmentId: department.id, code: body.code, name: body.name, parentId: body.parentId || null, remit: body.remit, validFrom: hq.now });
    return { type: "UNIT", id: row.id, created: true, departmentId: department.id };
  } });
op("PATCH", "/units/{id}", "unit.manage", { summary: "Revise a unit", resource: "UNIT", body: { name: t.name.optional(), remit: t.text(1000, 3).optional(), teamId: t.legacyId.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (row.status === "RETIRED") throw hqError("INVALID_TRANSITION");
    if (body.teamId) {
      if (!(await hq.db.team.findUnique({ where: { id: body.teamId }, select: { id: true } }))) throw hqError("INVALID_SCOPE", "That team was not found", { field: "teamId" });
      const open = await hq.db.hqTeamLink.findFirst({ where: { unitId: row.id, endAt: null } });
      if (open?.teamId !== body.teamId) {
        if (open) await hq.save("TEAM_LINK", open, { endAt: hq.now });
        await hq.create("TEAM_LINK", { unitId: row.id, teamId: body.teamId, purpose: body.reason.slice(0, 200), startAt: hq.now }); // a link grants no access
      }
    }
    await hq.save("UNIT", row, { name: body.name, remit: body.remit }, { reason: body.reason });
    return { type: "UNIT", id: row.id };
  } });
op("POST", "/units/{id}/state", "unit.manage", { mfa: true, summary: "Pause, resume or retire a unit", resource: "UNIT", body: { state: z.enum(["ACTIVE", "PAUSED", "RETIRED"]), successorId: t.id.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (!{ ACTIVE: ["PAUSED"], PAUSED: ["ACTIVE"], RETIRED: ["ACTIVE", "PAUSED"] }[body.state].includes(row.status)) throw hqError("INVALID_TRANSITION");
    const open = await hq.db.hqWorkItem.findMany({ where: { unitId: row.id, state: { in: work.OPEN } }, take: 2000 });
    const held = await hq.db.hqAppointment.findMany({ where: { officeRef: { unitId: row.id }, ...live(hq.now) } });
    if (body.state === "RETIRED") {
      if (await hq.db.hqUnit.count({ where: { parentId: row.id, status: { not: "RETIRED" } } })) throw hqError("INVALID_TRANSITION", "Retire or move the units below it first");
      const successor = body.successorId && await hq.must("UNIT", body.successorId, { where: { departmentId: row.departmentId, status: "ACTIVE", id: { not: row.id } }, field: "successorId" });
      if ((open.length || held.length) && !successor) throw hqError("INVALID_TRANSITION", "Name a successor unit for its people and open work");
      for (const o of await hq.db.hqOffice.findMany({ where: { unitId: row.id, state: "ACTIVE" } })) await hq.save("OFFICE", o, successor ? { unitId: successor.id } : { state: "CLOSED" });
      for (const w of open) { const next = await hq.save("WORK", w, { unitId: successor.id }); await work.log(hq, next, "TRANSFER", { body: body.reason, detail: { fromUnitId: row.id, toUnitId: successor.id } }); }
      for (const g of await hq.db.hqGrant.findMany({ where: { revokedAt: null, scopeRef: { unitId: row.id } } })) await grants.revoke(hq, g, "Unit retired");
    }
    if (body.state !== "ACTIVE") for (const s of await hq.db.hqSchedule.findMany({ where: { unitId: row.id, state: "ACTIVE" } })) await hq.save("SCHEDULE", s, { state: "PAUSED", stateReason: "Unit not active" });
    await hq.save("UNIT", row, { status: body.state, successorId: body.successorId, validTo: body.state === "RETIRED" ? hq.now : undefined }, { reason: body.reason });
    await bumpEpoch(hq.db, { entityId: hq.entityId });
    return { type: "UNIT", id: row.id, extra: { movedWork: body.state === "RETIRED" ? open.length : 0 } };
  } });

// --- Directory reads --------------------------------------------------------------------
op("GET", "/departments/{id}/staff", "staff.read", { summary: "Department directory", resource: "DEPARTMENT", list: true, query: { unitId: t.id.optional(), role: z.enum(["EXECUTIVE", "HOD", "DEPUTY", "MANAGER", "LEAD", "STAFF"]).optional(), status: z.enum(["ACTIVE", "SCHEDULED"]).optional(), q: t.label(80).optional() },
  async run(hq, { query }, row) {
    const manager = hq.policy.match("workload.read", { type: "WORK", department: "departmentId", unit: "unitId" }, { departmentId: row.id });
    const office = { departmentId: row.id, ...(query.unitId ? { unitId: query.unitId } : {}), ...(query.role ? { kind: query.role } : {}) };
    const term = query.status === "SCHEDULED" ? { state: { in: ["ACTIVE", "SCHEDULED"] }, startsAt: { gt: hq.now } } : live(hq.now);
    const page = await hq.list("APPOINTMENT", { query, action: "staff.read", sort: { field: "startsAt", dir: "asc" }, where: { officeRef: office, ...term, ...(query.q ? { personRef: { displayName: { contains: query.q, mode: "insensitive" } } } : {}) }, map: (a) => ({ personName: a.personRef.displayName, officeTitle: a.officeRef.title, officeKind: a.officeRef.kind, unitId: a.officeRef.unitId }) });
    // No contacts, pay or personal facts. Peers see names and titles only.
    const shown = ["id", "personId", "officeId", "personName", "officeTitle", "officeKind", "unitId", "home", ...(manager ? ["memberId", "startsAt", "endsAt", "actingForId", "status"] : [])];
    return { items: page.items.map((i) => Object.fromEntries(Object.entries(i).filter(([k]) => shown.includes(k)))), meta: page.meta };
  } });
op("GET", "/departments/{id}/workload", "workload.read", { summary: "Assignments and coverage", resource: "DEPARTMENT", query: { unitId: t.id.optional(), from: t.time, to: t.time },
  async run(hq, { query }, row) {
    if (query.to <= query.from || query.to - query.from > 93 * 86_400_000) throw hqError("INVALID_INPUT", "Use a period of up to 93 days", { field: "to" });
    const staff = await activeAppointments(hq.db, { entityId: hq.entityId, departmentId: row.id, unitIds: query.unitId ? [query.unitId] : undefined, at: hq.now });
    const people = [...new Map(staff.map((a) => [a.personId, a.personRef.displayName]))];
    const scope = { departmentId: row.id, ...(query.unitId ? { unitId: query.unitId } : {}), state: { in: work.OPEN } };
    const group = (where) => hq.db.hqWorkItem.groupBy({ by: ["ownerId"], where: { ...scope, ...where }, _count: { _all: true } });
    const [open, overdue, due, unassigned, accounts] = await Promise.all([group({}), group({ dueAt: { lt: hq.now } }), group({ dueAt: { gte: query.from, lt: query.to } }), hq.db.hqWorkItem.count({ where: { ...scope, ownerId: null } }), hq.db.hqAccountLink.findMany({ where: { personId: { in: people.map(([id]) => id) }, linkStatus: "VERIFIED", validTo: null }, select: { personId: true, adminUserId: true } })]);
    const away = new Set((await hq.db.leaveRequest.findMany({ where: { adminUserId: { in: accounts.map((a) => a.adminUserId) }, status: "APPROVED", startDate: { lt: query.to }, resumptionDate: { gt: query.from } }, select: { adminUserId: true } })).map((l) => accounts.find((a) => a.adminUserId === l.adminUserId).personId));
    const n = (rows, id) => rows.find((r) => r.ownerId === id)?._count._all || 0;
    return { data: { departmentId: row.id, staff: people.map(([id, name]) => ({ personId: id, name, open: n(open, id), overdue: n(overdue, id), dueInPeriod: n(due, id), awayInPeriod: away.has(id) })), unassigned, leaveCoverage: { total: people.length, away: away.size } }, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: null } };
  } });
op("GET", "/org/tree", "org.read", { summary: "Visible organization subtree", query: { rootId: t.id.optional(), depth: z.coerce.number().int().min(1).max(5).optional(), asOf: t.time.optional(), kind: z.enum(["DEPARTMENT", "OFFICE"]).optional() },
  async run(hq, { query }) {
    const at = query.asOf || hq.now;
    const depth = query.depth || 3;
    const scope = hq.where("DEPARTMENT", "org.read");
    const departments = await hq.db.hqDepartment.findMany({ where: { AND: [scope, { status: { not: "RETIRED" } }] }, orderBy: { code: "asc" }, take: 500 });
    const ids = departments.map((d) => d.id);
    const [units, offices, appointments] = await Promise.all([hq.db.hqUnit.findMany({ where: { departmentId: { in: ids }, status: { not: "RETIRED" } }, orderBy: { code: "asc" } }), hq.db.hqOffice.findMany({ where: { departmentId: { in: ids }, state: "ACTIVE" } }), hq.db.hqAppointment.findMany({ where: { officeRef: { departmentId: { in: ids } }, state: { notIn: ["CANCELLED"] }, startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gt: at } }] }, include: { personRef: { select: { displayName: true } } } })]);
    const nodes = new Map();
    const add = (id, parent, node) => nodes.set(id, { id, parent, ...node });
    const holders = (officeId) => appointments.filter((a) => a.officeId === officeId).map((a) => ({ personId: a.personId, name: a.personRef.displayName, acting: Boolean(a.actingForId), home: a.home }));
    if (query.kind === "OFFICE") for (const o of offices) add(o.id, offices.some((p) => p.id === o.reportsToOfficeId) ? o.reportsToOfficeId : null, { type: "OFFICE", title: o.title, kind: o.kind, seats: o.seats, holders: holders(o.id) });
    else {
      for (const d of departments) add(d.id, ids.includes(d.parentId) ? d.parentId : null, { type: "DEPARTMENT", code: d.code, title: d.name, status: d.status, offices: offices.filter((o) => o.departmentId === d.id && !o.unitId).map((o) => ({ id: o.id, title: o.title, kind: o.kind, seats: o.seats, holders: holders(o.id) })) });
      for (const u of units) add(u.id, u.parentId || u.departmentId, { type: "UNIT", code: u.code, title: u.name, status: u.status, offices: offices.filter((o) => o.unitId === u.id).map((o) => ({ id: o.id, title: o.title, kind: o.kind, seats: o.seats, holders: holders(o.id) })) });
    }
    const children = new Map();
    for (const node of nodes.values()) children.set(node.parent, [...(children.get(node.parent) || []), node]);
    const build = (node, level) => { const { parent: _p, ...rest } = node; const below = children.get(node.id) || []; return { ...rest, childCount: below.length, children: level < depth ? below.map((c) => build(c, level + 1)) : [] }; };
    const roots = query.rootId ? [nodes.get(query.rootId)].filter(Boolean) : children.get(null) || [];
    if (query.rootId && !roots.length) throw require("../../../shared/hq/request-errors").notFound();
    return { data: { nodes: roots.map((r) => build(r, 1)) }, meta: { asOf: at.toISOString(), coverage: departments.length === 500 ? "PARTIAL" : "COMPLETE", nextCursor: null } };
  } });

// --- Offices ------------------------------------------------------------------------------
op("GET", "/offices", "office.read", { summary: "Positions and vacancies", list: true, query: { departmentId: t.id.optional(), unitId: t.id.optional(), vacant: t.flag.optional() },
  async run(hq, { query }) {
    const filled = query.vacant === undefined ? null : (await hq.db.$queryRaw`SELECT o."id"::text AS id FROM "hq_offices" o WHERE o."entity_id" = ${hq.entityId}::uuid AND (SELECT count(*) FROM "hq_appointments" a WHERE a."office_id" = o."id" AND a."acting_for_id" IS NULL AND a."state" IN ('ACTIVE','SCHEDULED') AND a."starts_at" <= ${hq.now} AND (a."ends_at" IS NULL OR a."ends_at" > ${hq.now})) >= o."seats"`).map((r) => r.id);
    return hq.list("OFFICE", { query, where: { state: "ACTIVE", ...(query.departmentId ? { departmentId: query.departmentId } : {}), ...(query.unitId ? { unitId: query.unitId } : {}), ...(filled ? { id: query.vacant ? { notIn: filled } : { in: filled } } : {}) }, map: async (row) => { const held = await activeAppointments(hq.db, { officeId: row.id, at: hq.now }); return { occupied: held.filter((a) => !a.actingForId).length, holders: held.map((a) => ({ personId: a.personId, name: a.personRef.displayName, acting: Boolean(a.actingForId) })) }; } });
  } });
const officeScope = (hq, { body }) => ({ departmentId: body.departmentId, unitId: body.unitId });
op("POST", "/offices", "office.manage", { summary: "Create a position", body: { kind: z.enum(["EXECUTIVE", "HOD", "DEPUTY", "MANAGER", "LEAD", "STAFF"]), title: t.name, departmentId: t.id, unitId: t.id.optional(), reportsToId: t.id.optional(), seats: t.int(1, 500) },
  controlled: (_hq, { body }) => LEADERSHIP.includes(body.kind), reviewScope: officeScope,
  async check(hq, { body }) {
    hq.require("office.manage", { type: "OFFICE", departmentId: body.departmentId, unitId: body.unitId });
    await hq.must("DEPARTMENT", body.departmentId, { where: { status: { in: ["ACTIVE", "PLANNED"] } }, field: "departmentId" });
    if (body.unitId) await hq.must("UNIT", body.unitId, { where: { departmentId: body.departmentId, status: "ACTIVE" }, field: "unitId" });
    if (body.reportsToId) await hq.must("OFFICE", body.reportsToId, { where: { state: "ACTIVE" }, field: "reportsToId" });
    if (LEADERSHIP.includes(body.kind) && body.kind !== "DEPUTY" && body.seats !== 1) throw hqError("INVALID_INPUT", "A leadership office has one seat", { field: "seats" });
  },
  async run(hq, input) {
    if (!hq.approved) await this.check(hq, input);
    const { body } = input;
    const row = await hq.create("OFFICE", { kind: body.kind, title: body.title, departmentId: body.departmentId, unitId: body.unitId || null, reportsToOfficeId: body.reportsToId || null, seats: body.seats });
    if (["HOD", "EXECUTIVE"].includes(body.kind) && !body.unitId) {
      const department = await hq.raw("DEPARTMENT", body.departmentId);
      if (!department.leadOfficeId) await hq.save("DEPARTMENT", department, { leadOfficeId: row.id }, { reason: "Lead office created" });
    }
    return { type: "OFFICE", id: row.id, created: true, departmentId: body.departmentId };
  } });
op("PATCH", "/offices/{id}", "office.manage", { mfa: true, summary: "Revise a position", resource: "OFFICE", body: { title: t.name.optional(), seats: t.int(1, 500).optional(), reportsToId: t.id.optional(), reason: t.reason }, controlled: (_hq, _i, row) => LEADERSHIP.includes(row.kind),
  async run(hq, { body }, row) {
    if (row.founder) throw hqError("SCOPE_DENIED", "The Founder office is changed only through the recorded bootstrap");
    if (row.state !== "ACTIVE") throw hqError("INVALID_TRANSITION");
    await hq.lockEntity("appointments");
    if (body.seats && body.seats < (await activeAppointments(hq.db, { officeId: row.id, at: hq.now })).filter((a) => !a.actingForId).length) throw hqError("INVALID_TRANSITION", "More people hold this office than that", { field: "seats" });
    if (body.reportsToId) {
      await hq.must("OFFICE", body.reportsToId, { where: { state: "ACTIVE" }, field: "reportsToId" });
      await assertNoCycle(hq, "OFFICE", row.id, body.reportsToId);
    }
    await hq.save("OFFICE", row, { title: body.title, seats: body.seats, reportsToOfficeId: body.reportsToId }, { reason: body.reason });
    return { type: "OFFICE", id: row.id };
  } });

// --- Appointments ----------------------------------------------------------------------------
op("GET", "/appointments", "appointment.read", { summary: "Terms, home and acting", list: true, query: { personId: t.id.optional(), officeId: t.id.optional(), asOf: t.time.optional() },
  run: (hq, { query }) => hq.list("APPOINTMENT", { query, sort: { field: "startsAt", dir: "desc" }, where: { ...(query.personId ? { personId: query.personId } : {}), ...(query.officeId ? { officeId: query.officeId } : {}), ...(query.asOf ? { startsAt: { lte: query.asOf }, state: { not: "CANCELLED" }, OR: [{ endsAt: null }, { endsAt: { gt: query.asOf } }] } : {}) }, map: (a) => ({ personName: a.personRef.displayName, officeTitle: a.officeRef.title, officeKind: a.officeRef.kind, departmentId: a.officeRef.departmentId, unitId: a.officeRef.unitId }) }) });
async function appointable(hq, memberId) {
  const member = await hq.db.hqEntityMember.findFirst({ where: { id: memberId, entityId: hq.entityId, state: { in: ["ACTIVE", "PENDING"] }, OR: [{ endAt: null }, { endAt: { gt: hq.now } }], personRef: { status: { in: ["ACTIVE", "CANDIDATE"] } } } });
  if (!member) throw hqError("INVALID_SCOPE", "This person is not a member of this company", { field: "memberId" });
  return member;
}
op("POST", "/appointments", "appointment.assign", { mfa: true, summary: "Appoint a member", body: { memberId: t.id, officeId: t.id, home: t.bool, term: t.term, actingForId: t.id.optional(), reason: t.reason },
  async reviewScope(hq, { body }) { const o = await hq.raw("OFFICE", body.officeId); return { departmentId: o.departmentId, unitId: o.unitId, subjectId: (await appointable(hq, body.memberId)).personId }; },
  controlled: async (hq, { body }) => LEADERSHIP.includes((await hq.must("OFFICE", body.officeId, { field: "officeId" })).kind),
  async check(hq, { body }) {
    const office = await hq.must("OFFICE", body.officeId, { field: "officeId" });
    if (office.founder) throw hqError("SCOPE_DENIED", "The Founder is appointed only through the recorded bootstrap");
    hq.require("appointment.assign", { type: "APPOINTMENT", officeRef: { departmentId: office.departmentId, unitId: office.unitId } });
    if ((await appointable(hq, body.memberId)).personId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot appoint yourself");
  },
  async run(hq, input) {
    if (!hq.approved) await this.check(hq, input);
    const { body } = input;
    const office = await hq.must("OFFICE", body.officeId, { field: "officeId" });
    const row = await lifecycle.appoint(hq, { member: await appointable(hq, body.memberId), office, home: body.home, term: body.term, actingForId: body.actingForId, reason: body.reason, decisionRef: hq.approved?.requestVersionId });
    return { type: "APPOINTMENT", id: row.id, created: true, departmentId: office.departmentId };
  } });
op("POST", "/appointments/{id}/end", "appointment.end", { mfa: true, summary: "End an appointment", resource: "APPOINTMENT", body: { effectiveAt: t.time, successorId: t.id.optional(), reason: t.reason },
  controlled: (_hq, _i, row) => LEADERSHIP.includes(row.officeRef.kind), reviewScope: (_hq, _i, row) => ({ departmentId: row.officeRef.departmentId, unitId: row.officeRef.unitId, subjectId: row.personId }), effectiveAt: () => null,
  async run(hq, { body }, row) {
    if (row.personId === hq.me && !hq.approved) throw hqError("CONFLICT_OF_DUTY", "You cannot end your own appointment");
    if ((await hq.db.hqOffice.findUnique({ where: { id: row.officeId } })).founder) throw hqError("SCOPE_DENIED", "The Founder appointment is changed only through the recorded bootstrap");
    if (body.successorId) await requireStaff(hq, { personId: body.successorId, departmentId: row.officeRef.departmentId, field: "successorId" });
    if (body.effectiveAt <= row.startsAt && row.startsAt <= hq.now) throw hqError("INVALID_INPUT", "The end must be after the start", { field: "effectiveAt" });
    const result = await lifecycle.end(hq, row, { effectiveAt: body.effectiveAt, successorId: body.successorId, reason: body.reason });
    return { type: "APPOINTMENT", id: row.id, departmentId: row.officeRef.departmentId, extra: { reassignedWork: result.moved.length, unassignedWork: result.unassigned.length } };
  } });
op("POST", "/reporting-lines", "line.manage", { mfa: true, summary: "Add a reporting line", body: { fromId: t.id, toId: t.id, kind: z.enum(["LINE", "DOTTED", "ASSURANCE"]), term: t.term },
  async run(hq, { body }) {
    const [from, to] = await Promise.all([body.fromId, body.toId].map((id, i) => hq.db.hqAppointment.findFirst({ where: { id, entityId: hq.entityId, state: { in: ["ACTIVE", "SCHEDULED"] } }, include: { officeRef: true } }).then((a) => { if (!a) throw hqError("INVALID_SCOPE", "That appointment is not active", { field: i ? "toId" : "fromId" }); return a; })));
    hq.require("line.manage", { type: "REPORTING_LINE", fromAppointmentRef: from });
    if (from.personId === to.personId) throw hqError("INVALID_SCOPE", "A person cannot report to themselves", { field: "toId" });
    await hq.lockEntity("appointments");
    if (body.kind === "LINE") {
      await assertNoCycle(hq, "LINE", from.id, to.id);
      if (await hq.db.hqReportingLine.findFirst({ where: { fromAppointmentId: from.id, kind: "LINE", ...(body.term.endsAt ? { validFrom: { lt: body.term.endsAt } } : {}), OR: [{ validTo: null }, { validTo: { gt: body.term.startsAt } }] } })) throw hqError("CONFLICTING_TERM", "End the current line manager first");
    }
    const row = await hq.create("REPORTING_LINE", { fromAppointmentId: from.id, toAppointmentId: to.id, kind: body.kind, validFrom: body.term.startsAt, validTo: body.term.endsAt || null });
    return { type: "REPORTING_LINE", id: row.id, created: true, departmentId: from.officeRef.departmentId };
  } });
op("POST", "/reporting-lines/{id}/end", "line.manage", { mfa: true, summary: "End a reporting line", resource: "REPORTING_LINE", body: { effectiveAt: t.time, replacementId: t.id.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if ((row.validTo && row.validTo <= hq.now) || body.effectiveAt <= row.validFrom) throw hqError("INVALID_TRANSITION");
    // The independent route to the board survives ordinary manager changes.
    if (row.kind === "ASSURANCE" && !body.replacementId) throw hqError("INCOMPLETE_EVIDENCE", "An assurance line needs a replacement", { field: "replacementId" });
    await hq.save("REPORTING_LINE", row, { validTo: body.effectiveAt, endReason: body.reason });
    let replacement = null;
    if (body.replacementId) {
      const to = await hq.must("APPOINTMENT", body.replacementId, { where: { state: { in: ["ACTIVE", "SCHEDULED"] } }, field: "replacementId" });
      if (row.kind === "LINE") await assertNoCycle(hq, "LINE", row.fromAppointmentId, to.id);
      replacement = await hq.create("REPORTING_LINE", { fromAppointmentId: row.fromAppointmentId, toAppointmentId: to.id, kind: row.kind, validFrom: body.effectiveAt });
      await hq.save("REPORTING_LINE", await hq.raw("REPORTING_LINE", row.id), { replacementId: replacement.id });
    }
    return { type: "REPORTING_LINE", id: row.id, extra: { successorId: replacement?.id || null } };
  } });
op("GET", "/people/{id}/assignments", "appointment.read", { summary: "One person's roles and projects", list: true, query: { asOf: t.time.optional(), entityId: t.id.optional() },
  async run(hq, { params, query }) {
    if (query.entityId && query.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "Select that company first", { field: "entityId" });
    const at = query.asOf || hq.now;
    const page = await hq.list("APPOINTMENT", { query, sort: { field: "startsAt", dir: "desc" }, where: { personId: params.id, startsAt: { lte: at }, state: { not: "CANCELLED" }, OR: [{ endsAt: null }, { endsAt: { gt: at } }] }, map: async (a) => {
      const grantScope = hq.where("GRANT");
      const held = grantScope ? await hq.db.hqGrant.findMany({ where: { AND: [grantScope, { appointmentId: a.id, revokedAt: null }] }, include: { roleVersionRef: { select: { name: true, revision: true } } } }) : [];
      return { officeTitle: a.officeRef.title, officeKind: a.officeRef.kind, departmentId: a.officeRef.departmentId, unitId: a.officeRef.unitId, roles: held.map((g) => ({ grantId: g.id, role: g.roleVersionRef.name, revision: g.roleVersionRef.revision, expiresAt: g.expiresAt })) };
    } });
    if (!page.items.length) {
      // A person outside the caller's reach answers like one who does not exist.
      if (!query.cursor && params.id !== hq.me && !(await hq.list("APPOINTMENT", { query: { limit: 1 }, where: { personId: params.id } })).items.length) await hq.load("PERSON", params.id);
      return page;
    }
    const accounts = (await hq.db.hqAccountLink.findMany({ where: { personId: params.id, linkStatus: "VERIFIED", validTo: null }, select: { adminUserId: true } })).map((l) => l.adminUserId);
    const projects = await hq.db.projectMember.findMany({ where: { adminUserId: { in: accounts } }, include: { project: { select: { id: true, title: true } } }, take: 20 });
    page.items[0].projects = projects.map((p) => p.project); // participation, never authority
    return page;
  } });
op("POST", "/moves", "appointment.move", { mfa: true, summary: "Transfer a member", body: { memberId: t.id, sourceId: t.id, targetOfficeId: t.id, handover: z.strictObject({ successorId: t.id.optional(), note: t.text(1000).optional() }), effectiveAt: t.time },
  async load(hq, { body }) {
    const source = await hq.db.hqAppointment.findFirst({ where: { id: body.sourceId, memberId: body.memberId, entityId: hq.entityId, state: { in: ["ACTIVE", "SCHEDULED"] } }, include: { officeRef: true } });
    if (!source) throw hqError("INVALID_SCOPE", "That source assignment is not active", { field: "sourceId" });
    return { source, target: await hq.must("OFFICE", body.targetOfficeId, { where: { state: "ACTIVE" }, field: "targetOfficeId" }) };
  },
  async reviewScope(hq, input) { const { source, target } = await this.load(hq, input); return { departmentId: target.departmentId, subjectId: source.personId }; },
  async controlled(hq, input) {
    const { source, target } = await hq.op.load(hq, input);
    return LEADERSHIP.includes(target.kind) || LEADERSHIP.includes(source.officeRef.kind) || source.officeRef.departmentId !== target.departmentId;
  },
  async check(hq, input) {
    const { source, target } = await this.load(hq, input);
    if (target.founder || source.officeRef.founder) throw hqError("SCOPE_DENIED");
    if (source.personId === hq.me) throw hqError("CONFLICT_OF_DUTY", "You cannot transfer yourself");
    hq.require("appointment.move", { type: "APPOINTMENT", officeRef: { departmentId: source.officeRef.departmentId, unitId: source.officeRef.unitId } });
  },
  effectiveAt: ({ body }) => body.effectiveAt,
  async run(hq, input) {
    const { body } = input;
    if (!hq.approved) await this.check(hq, input);
    const { source, target } = await this.load(hq, input);
    if (body.handover.successorId) await requireStaff(hq, { personId: body.handover.successorId, departmentId: source.officeRef.departmentId, field: "handover.successorId" });
    const at = body.effectiveAt > hq.now ? body.effectiveAt : hq.now;
    const member = await appointable(hq, body.memberId);
    const reason = body.handover.note || "Transfer";
    const ended = await lifecycle.end(hq, source, { effectiveAt: at, successorId: body.handover.successorId, reason, releaseWork: source.officeRef.departmentId !== target.departmentId });
    const row = await lifecycle.appoint(hq, { member, office: target, home: source.home, term: { startsAt: at, endsAt: member.endAt || undefined }, reason, decisionRef: hq.approved?.requestVersionId, ignoreId: source.id });
    for (const g of await hq.db.hqReviewItem.findMany({ where: { entityId: hq.entityId, subjectPersonId: member.personId, state: "OPEN", dueAt: { gt: hq.now } } })) await hq.save("REVIEW", g, { dueAt: hq.now });
    return { type: "APPOINTMENT", id: row.id, created: true, departmentId: target.departmentId, extra: { sourceId: source.id, reassignedWork: ended.moved.length, unassignedWork: ended.unassigned.length } };
  } });

// --- Plans --------------------------------------------------------------------------------------
const period = z.string().regex(/^\d{4}(-(Q[1-4]|0[1-9]|1[0-2]))?$/);
op("GET", "/plans", "plan.read", { summary: "Plan revisions", list: true, query: { departmentId: t.id, period: period.optional() }, run: (hq, { query }) => hq.list("PLAN", { query, where: { departmentId: query.departmentId, ...(query.period ? { period: query.period } : {}) } }) });
op("POST", "/plans", "plan.manage", { summary: "Draft a department plan", body: { departmentId: t.id, period, objectives: z.array(t.text(500, 3)).min(1).max(50), budgetRef: t.reference.optional(), staffingPlan: z.array(z.strictObject({ title: t.label(120), headcount: t.int(0, 1000), note: t.text(300).optional() })).max(50), serviceTargets: z.array(z.strictObject({ measure: t.label(160), target: t.label(80) })).max(50) },
  async run(hq, { body }) {
    hq.require("plan.manage", { type: "PLAN", departmentId: body.departmentId });
    await hq.must("DEPARTMENT", body.departmentId, { where: { status: { in: ["ACTIVE", "PLANNED"] } }, field: "departmentId" });
    const last = await hq.db.hqDepartmentPlan.findFirst({ where: { departmentId: body.departmentId, period: body.period }, orderBy: { revision: "desc" } });
    if (last?.status === "IN_REVIEW") throw hqError("INVALID_TRANSITION", "This period's plan is being reviewed");
    if (["DRAFT", "RETURNED"].includes(last?.status)) await hq.save("PLAN", last, { status: "SUPERSEDED" });
    const row = await hq.create("PLAN", { departmentId: body.departmentId, period: body.period, revision: (last?.revision || 0) + 1, objectives: body.objectives, budgetRef: body.budgetRef || null, staffingPlan: plain(body.staffingPlan), serviceTargets: plain(body.serviceTargets) });
    return { type: "PLAN", id: row.id, created: true, departmentId: body.departmentId };
  } });
op("POST", "/plans/{id}/submit", "plan.submit", { summary: "Send a plan for review", resource: "PLAN", body: { revision: t.int(1, 1e6), reason: t.reason },
  async onSettle(hq, { outcome, targetId, version }) {
    const row = await hq.raw("PLAN", targetId);
    if (row?.status !== "IN_REVIEW") return;
    if (outcome !== "APPROVED") { await hq.save("PLAN", row, { status: "RETURNED" }); return; }
    for (const old of await hq.db.hqDepartmentPlan.findMany({ where: { departmentId: row.departmentId, period: row.period, status: "APPROVED" } })) await hq.save("PLAN", old, { status: "SUPERSEDED" });
    await hq.save("PLAN", row, { status: "APPROVED" });
    await approvals.fulfil(hq, version, { type: "PLAN", id: row.id });
  },
  async run(hq, { body }, row) {
    if (!["DRAFT", "RETURNED"].includes(row.status) || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    const { request } = await corporate.reviewDraft(hq, { type: "PLAN", row, action: "plan.submit", settles: "POST /plans/{id}/submit", departmentId: row.departmentId, purpose: body.reason, fields: { revision: row.revision, period: row.period } });
    await hq.save("PLAN", row, { status: "IN_REVIEW", requestId: request.id });
    return { type: "PLAN", id: row.id, extra: { requestId: request.id, budgetCommitted: false } };
  } });

// --- Service catalogue --------------------------------------------------------------------------
op("GET", "/services", "offer.read", { summary: "Published services", list: true, query: { category: t.label(80).optional(), query: t.label(80).optional() },
  async run(hq, { query }) {
    const managed = hq.where("SERVICE", "offer.manage");
    const page = await hq.list("SERVICE", { query, where: { AND: [managed ? { OR: [{ status: "PUBLISHED" }, { AND: [{ status: { not: "RETIRED" } }, managed] }] } : { status: "PUBLISHED" }], ...(query.category ? { category: query.category } : {}), ...(query.query ? { publicTitle: { contains: query.query, mode: "insensitive" } } : {}) }, map: async (row) => { const type = await hq.db.hqRequestType.findFirst({ where: { serviceOfferId: row.id, status: "PUBLISHED" } }); return { requestTypeId: type?.id || null, evidenceRequired: Boolean(type?.schema?.evidenceRequired), manages: Boolean(hq.policy.match("offer.manage", resources.get("SERVICE").dims, row)) }; } });
    // A requester sees the public label, never the receiving team's setup.
    return { items: page.items.map((i) => (i.manages ? i : { id: i.id, version: i.version, status: i.status, publicTitle: i.publicTitle, category: i.category, firstResponseMins: i.firstResponseMins, requestTypeId: i.requestTypeId, evidenceRequired: i.evidenceRequired })), meta: page.meta };
  } });
op("POST", "/services", "offer.manage", { summary: "Draft a service", body: { departmentId: t.id, code: t.code, intakeType: t.code, ownerOfficeId: t.id, calendarId: t.id, responseMins: t.int(15, 100_000), escalationId: t.id, title: t.name.optional(), category: t.label(80).optional() },
  async run(hq, { body }) {
    hq.require("offer.manage", { type: "SERVICE", departmentId: body.departmentId });
    for (const [field, id] of [["ownerOfficeId", body.ownerOfficeId], ["escalationId", body.escalationId]]) await hq.must("OFFICE", id, { where: { departmentId: body.departmentId, state: "ACTIVE" }, field });
    if (body.escalationId === body.ownerOfficeId) throw hqError("INVALID_SCOPE", "Escalation goes to a different office", { field: "escalationId" });
    const calendar = await hq.must("CALENDAR", body.calendarId, { where: { state: "ACTIVE" }, field: "calendarId" });
    if (!calendar.currentRevision) throw hqError("INVALID_SCOPE", "That calendar has no approved version", { field: "calendarId" });
    const last = await hq.db.hqServiceOffer.findFirst({ where: { departmentId: body.departmentId, code: body.code }, orderBy: { revision: "desc" } });
    const row = await hq.create("SERVICE", { departmentId: body.departmentId, code: body.code, publicTitle: body.title || body.code, intakeType: body.intakeType, category: body.category || null, queueOfficeId: body.ownerOfficeId, firstResponseMins: body.responseMins, calendarId: calendar.id, escalationId: body.escalationId, revision: (last?.revision || 0) + 1 });
    return { type: "SERVICE", id: row.id, created: true, departmentId: body.departmentId };
  } });
op("POST", "/services/{id}/publish", "offer.publish", { mfa: true, summary: "Publish a reviewed service", resource: "SERVICE", body: { revision: t.int(1, 1e6), decisionRef: t.id },
  async run(hq, { body }, row) {
    if (row.status !== "DRAFT" || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, body.decisionRef, { row });
    for (const old of await hq.db.hqServiceOffer.findMany({ where: { departmentId: row.departmentId, code: row.code, status: "PUBLISHED" } })) await hq.save("SERVICE", old, { status: "RETIRED" });
    await hq.save("SERVICE", row, { status: "PUBLISHED", decisionRef: body.decisionRef });
    return { type: "SERVICE", id: row.id };
  } });

// --- Shares ---------------------------------------------------------------------------------------
const SHAREABLE = ["WORK", "REQUEST", "RECORD", "PLAN", "DEPARTMENT", "BUSINESS", "OBLIGATION"];
op("POST", "/shares", "share.request", { summary: "Request a limited share", controlled: true, body: { targetRef: t.ref, recipientId: t.id, purpose: t.text(300, 5), actions: z.array(t.key).min(1).max(10), fields: z.array(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/)).min(1).max(50), endsAt: t.time },
  async reviewScope(hq, { body }) { const row = await hq.ref(body.targetRef, { types: SHAREABLE }); return { departmentId: row.departmentId || (body.targetRef.type === "DEPARTMENT" ? row.id : null), subjectId: body.recipientId }; },
  async check(hq, { body }) {
    const target = await hq.ref(body.targetRef, { types: SHAREABLE });
    const resource = resources.get(body.targetRef.type);
    hq.require("share.request", { type: "SHARE", departmentId: target.departmentId || (body.targetRef.type === "DEPARTMENT" ? target.id : null), unitId: target.unitId });
    await hq.member(body.recipientId, { field: "recipientId" });
    if (body.recipientId === hq.me) throw hqError("CONFLICT_OF_DUTY");
    for (const action of body.actions) {
      if (actionCatalogue.get(action)?.resourceType !== body.targetRef.type || !/\.(read|comment|review)$/.test(action)) throw hqError("INVALID_SCOPE", "Only reading, commenting or reviewing one item can be shared", { field: "actions" });
      const mine = hq.policy.match(action, resource.dims, target);
      if (!mine || (mine.fields.length && body.fields.some((f) => !mine.fields.includes(f)))) throw hqError("SCOPE_DENIED", "You can share only what you can do yourself");
    }
    for (const f of body.fields) if (!resource.fields.includes(f) && !resource.aliases[f]) throw hqError("INVALID_INPUT", "An unknown field was requested", { field: "fields" });
    if (body.endsAt <= hq.now || body.endsAt - hq.now > grants.MAX_TEMPORARY_MS) throw hqError("INVALID_SCOPE", "A share is limited to 30 days", { field: "endsAt" });
  },
  async run(hq, { body }) {
    const target = await hq.must(body.targetRef.type, body.targetRef.id, { field: "targetRef" });
    const sharerId = hq.approved ? (await hq.db.hqRequest.findUnique({ where: { id: hq.approved.requestId } })).requesterId : hq.me;
    const row = await hq.create("SHARE", { targetType: body.targetRef.type, targetId: target.id, targetVersion: body.targetRef.version || null, departmentId: target.departmentId || null, sharerId, recipientId: body.recipientId, allowedFields: body.fields, actions: body.actions, purpose: body.purpose, sourceGrantId: hq.used?.grantId || null, requestVersionId: hq.approved?.requestVersionId || null, validFrom: hq.now, validTo: body.endsAt });
    await bumpEpoch(hq.db, { personIds: [body.recipientId] });
    hq.emit("share.changed", { aggregateType: "SHARE", aggregateId: row.id, payload: { personId: body.recipientId } });
    return { type: "SHARE", id: row.id, created: true, departmentId: target.departmentId };
  } });
op("GET", "/shares", "share.read", { summary: "Visible shares", list: true, query: { mine: t.flag.optional(), targetRef: t.id.optional(), state: z.enum(["ACTIVE", "EXPIRED", "REVOKED"]).optional() },
  run: (hq, { query }) => hq.list("SHARE", { query, where: { ...(query.mine ? { OR: [{ recipientId: hq.me }, { sharerId: hq.me }] } : {}), ...(query.targetRef ? { targetId: query.targetRef } : {}), ...({ ACTIVE: { revokedAt: null, validTo: { gt: hq.now } }, EXPIRED: { revokedAt: null, validTo: { lte: hq.now } }, REVOKED: { revokedAt: { not: null } } }[query.state] || {}) } }) });
op("POST", "/shares/{id}/revoke", "share.revoke", { summary: "Withdraw a share now", resource: "SHARE", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (row.revokedAt) throw hqError("INVALID_TRANSITION");
    await hq.save("SHARE", row, { revokedAt: hq.now, revokeReason: body.reason });
    await bumpEpoch(hq.db, { personIds: [row.recipientId] });
    hq.emit("share.changed", { aggregateType: "SHARE", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { personId: row.recipientId } });
    return { type: "SHARE", id: row.id };
  } });

// --- Department inbox --------------------------------------------------------------------------------
op("GET", "/department-inbox", "queue.read", { summary: "Requests received by a department", list: true, query: { departmentId: t.id, unitId: t.id.optional(), status: t.label(30).optional(), dueBefore: t.time.optional() },
  run: async (hq, { query }) => hq.list("SERVICE_REQUEST", { query, where: { destinationDepartmentId: query.departmentId, family: { not: "CONTROLLED_CHANGE" }, requestVersionRequestIdList: { some: {} }, ...(query.status ? { status: query.status } : { status: { notIn: ["DRAFT", "WITHDRAWN"] } }), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}), ...(query.unitId ? { workId: { in: (await hq.db.hqWorkItem.findMany({ where: { unitId: query.unitId, sourceType: "REQUEST" }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 1000 })).map((w) => w.id) } } : {}) }, map: async (row) => { const people = await names(hq.db, [row.requesterId, row.assignedToId]); const type = await hq.db.hqRequestType.findUnique({ where: { id: row.typeVersionId }, select: { key: true, name: true } }); return { requesterName: people.get(row.requesterId), assignedToName: people.get(row.assignedToId) || null, typeKey: type.key, typeName: type.name, responseOverdue: Boolean(row.respondBy && row.respondBy < hq.now && !row.assignedToId) }; } }) });
op("POST", "/department-inbox/{id}/assign", "queue.assign", { summary: "Assign a received request", resource: "SERVICE_REQUEST", body: { staffId: t.id, dueAt: t.time, reason: t.reason },
  async run(hq, { body }, row) {
    if (!["IN_REVIEW", "APPROVED", "EXECUTING"].includes(row.status) || row.family === "CONTROLLED_CHANGE") throw hqError("INVALID_TRANSITION");
    await requireStaff(hq, { personId: body.staffId, departmentId: row.destinationDepartmentId, field: "staffId" });
    if (body.staffId === row.requesterId) throw hqError("CONFLICT_OF_DUTY", "The requester cannot handle their own request", { field: "staffId" });
    const linked = row.workId && await hq.db.hqWorkItem.findUnique({ where: { id: row.workId } });
    const item = linked && work.OPEN.includes(linked.state)
      ? await work.assign(hq, linked, { assigneeId: body.staffId, dueAt: body.dueAt, reason: body.reason })
      : await work.create(hq, { title: `Service request: ${row.purpose}`.slice(0, 200), assigneeId: body.staffId, departmentId: row.destinationDepartmentId, dueAt: body.dueAt, priority: "MEDIUM", sourceType: "REQUEST", sourceId: row.id, sourceRequestId: row.id });
    await hq.save("SERVICE_REQUEST", row, { assignedToId: body.staffId, assignedDueAt: body.dueAt, workId: item.id });
    hq.emit("request.assigned", { aggregateType: "REQUEST", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { requestId: row.id, recipients: [row.requesterId], title: "Your request was assigned", resource: { type: "REQUEST", id: row.id } } });
    return { type: "SERVICE_REQUEST", id: row.id, departmentId: row.destinationDepartmentId, extra: { workId: item.id } };
  } });

module.exports = { setDepartmentState, appointable };
