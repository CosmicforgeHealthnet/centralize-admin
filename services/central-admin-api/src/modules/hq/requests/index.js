"use strict";

// W23: request catalogue, routing policy, request lifecycle, decisions and
// owner execution.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { plain } = require("../../../shared/hq/values");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const approvals = require("./approvals");
const execution = require("./execution");
const { HANDLERS } = require("./handlers");
const forms = require("./forms");
const { names } = require("../people");
const { addWorkingMinutes } = require("../calendar");
const actionCatalogue = require("../actions");

const FAMILIES = ["STAFFING", "SPENDING", "ACCESS", "TRAVEL", "LEAVE", "PURCHASING", "POLICY_EXCEPTION", "PUBLICATION", "PRODUCT_ACTION", "CONTROLLED_CHANGE"];
const STATUSES = ["DRAFT", "SUBMITTED", "IN_REVIEW", "BLOCKED", "RETURNED", "REJECTED", "APPROVED", "REVIEW_REQUIRED", "EXECUTING", "PARTIAL", "FAILED", "UNKNOWN", "SUCCEEDED", "CLOSED", "WITHDRAWN", "CANCELLED"];

resources.define("REQUEST_TYPE", { model: "HqRequestType", readAction: "type.read", label: "name", fields: ["key", "revision", "family", "name", "category", "schema", "handlerKey", "ownerOfficeId", "serviceOfferId", "policyId", "availability", "effectiveAt", "updatedAt"], actions: { "type.publish": ["DRAFT"] },
  extend: async (row) => ({ readiness: row.availability, owner: HANDLERS[row.handlerKey]?.owner || null }) });
resources.define("POLICY", { model: "HqApprovalPolicy", readAction: "policy.read", label: "key", fields: ["key", "revision", "kind", "conditions", "steps", "deadlines", "escalation", "calendarId", "riskClass", "validFrom", "validTo", "successorId", "retireReason", "updatedAt"], actions: { "policy.publish": ["DRAFT"], "policy.retire": ["PUBLISHED"] } });

const reviewing = (personId) => ({ requestStepRequestIdList: { some: { OR: [{ assigneeId: personId }, { claimedBy: personId }, { alternateId: personId }] } } });
resources.define("REQUEST", {
  model: "HqRequest", readAction: "request.read", label: "purpose", search: ["purpose"],
  dims: { department: "destinationDepartmentId", unit: undefined, self: ["requesterId", "beneficiaryId", "assignedToId", reviewing] },
  include: { requestStepRequestIdList: { select: { assigneeId: true, claimedBy: true, alternateId: true } } },
  fields: ["family", "typeVersionId", "requesterId", "beneficiaryId", "departmentId", "destinationDepartmentId", "purpose", "currentRevision", "currentVersionId", "blockedReason", "dueAt", "respondBy", "parentRequestId", "parentRelation", "assignedToId", "assignedDueAt", "closedAt", "createdAt", "updatedAt"],
  actions: { "request.edit": ["DRAFT", "RETURNED"], "request.submit": ["DRAFT", "RETURNED"], "request.withdraw": ["SUBMITTED", "IN_REVIEW", "BLOCKED", "RETURNED", "DRAFT"], "request.revise": ["REJECTED", "REVIEW_REQUIRED", "WITHDRAWN", "BLOCKED"], "execution.start": ["APPROVED"], "request.cancel": ["APPROVED", "EXECUTING", "BLOCKED", "REVIEW_REQUIRED"], "request.appeal": ["REJECTED"], "request.close": ["SUCCEEDED", "APPROVED", "FAILED", "CANCELLED"], "request.reopen": ["CLOSED"] },
  extend: async (row, hq) => {
    const [version, draft, people, type, executions] = await Promise.all([
      row.currentVersionId ? hq.db.hqRequestVersion.findUnique({ where: { id: row.currentVersionId } }) : null,
      row.requesterId === hq.me && ["DRAFT", "RETURNED"].includes(row.status) ? hq.db.hqRequestDraft.findFirst({ where: { requestId: row.id } }) : null,
      names(hq.db, [row.requesterId, row.beneficiaryId]), hq.db.hqRequestType.findUnique({ where: { id: row.typeVersionId } }),
      hq.db.hqExecution.findMany({ where: { requestId: row.id }, select: { id: true, destinationKey: true, state: true, resultType: true, resultId: true }, take: 50 }),
    ]);
    const party = [row.requesterId, row.beneficiaryId].includes(hq.me) || row.requestStepRequestIdList?.some((s) => [s.assigneeId, s.claimedBy, s.alternateId].includes(hq.me));
    return {
      requesterName: people.get(row.requesterId) || null, beneficiaryName: people.get(row.beneficiaryId) || null, typeKey: type.key, readiness: type.availability,
      submittedVersion: version && { id: version.id, number: version.number, digest: version.digest, submittedAt: version.submittedAt, payload: redact(version.normalizedPayload, type.schema, [row.requesterId, row.beneficiaryId].includes(hq.me)), evidenceIds: party ? version.evidenceRefs : [] },
      draft: draft && { revision: draft.revision, payload: draft.payload, evidenceIds: draft.evidenceRefs, reason: draft.revisionReason }, executions, exceptionInForce: inForce(row, version, hq.now),
    };
  },
});
// Whether an approved exception counts at this moment; null for everything else.
function inForce(row, version, now) {
  const { startsAt, endsAt } = version?.normalizedPayload?.fields || {};
  if (row.family !== "POLICY_EXCEPTION" || !endsAt) return null;
  return ["APPROVED", "SUCCEEDED"].includes(row.status) && new Date(startsAt || 0) <= now && now < new Date(endsAt);
}
// Personal answers stay with the person they concern. A reviewer decides on the
// rest and is told that something was withheld.
function redact(payload, schema, mine) {
  const personal = Object.keys(payload?.fields || {}).filter((k) => schema.fields?.[k]?.personal);
  if (mine || !personal.length) return payload;
  return { ...payload, fields: Object.fromEntries(Object.entries(payload.fields).filter(([k]) => !personal.includes(k))), withheldFields: personal };
}
resources.define("REQUEST_VERSION", { model: "HqRequestVersion", status: null, readAction: "request.read", dims: { department: undefined }, fields: ["requestId", "number", "digest", "submittedAt", "policyVersion"] });
resources.define("DRAFT", { model: "HqRequestDraft", status: null, readAction: "request.read", dims: { self: ["editorId"] }, fields: ["requestId", "revision", "expiresAt"] });
// Requests, frozen versions and form rules behind a page of decisions.
async function stepSources(hq, steps) {
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const ids = (key) => ({ where: { id: { in: [...new Set(steps.map((s) => s[key]))] } } });
  const [requests, versions] = await Promise.all([hq.db.hqRequest.findMany(ids("requestId")), hq.db.hqRequestVersion.findMany(ids("requestVersionId"))]);
  const types = await hq.db.hqRequestType.findMany({ where: { id: { in: [...new Set(requests.map((r) => r.typeVersionId))] } }, select: { id: true, schema: true } });
  return { requests: byId(requests), versions: byId(versions), types: byId(types) };
}
resources.define("STEP", {
  model: "HqRequestStep", status: "state", readAction: "decision.read", dims: { assigned: ["assigneeId", "alternateId", "claimedBy"] },
  fields: ["requestId", "requestVersionId", "stage", "slot", "mandatory", "quorum", "requiredAction", "assigneeId", "eligibleOfficeId", "dueAt", "claimedAt", "claimedBy", "escalatedAt", "escalationCount", "updatedAt"],
  actions: { "decision.claim": ["READY"], "decision.vote": ["READY", "CLAIMED"], "decision.escalate": ["READY", "CLAIMED"], "decision.route": ["READY", "CLAIMED"] },
  extend: async (row, hq, known) => {
    const { requests, versions, types } = known || await stepSources(hq, [row]);
    const [request, version] = [requests.get(row.requestId), versions.get(row.requestVersionId)];
    const type = types.get(request.typeVersionId);
    const ref = request.family === "ACCESS" && request.destinationScope?.resourceRef;
    const accessTarget = ref ? await require("../access/grants").accessTarget(hq, request).then((row) => ({ type: ref.type, id: ref.id, title: row[resources.get(ref.type).label] || null, valid: true }), () => ({ type: ref.type, id: ref.id, valid: false })) : undefined;
    return { request: { id: request.id, family: request.family, purpose: request.purpose, status: request.status, requesterId: request.requesterId, dueAt: request.dueAt }, accessTarget, digest: version.digest, payload: redact(version.normalizedPayload, type.schema, request.beneficiaryId === hq.me), evidenceIds: version.evidenceRefs };
  },
});
resources.define("DECISION", { model: "HqDecision", status: "decision", readAction: "decision.read", dims: { assigned: ["personId"] }, fields: ["stepId", "requestVersionId", "stage", "decision", "recordedAt"] });
resources.define("EXECUTION", { model: "HqExecution", status: "state", readAction: "execution.read", dims: { self: ["executorId", (p) => ({ requestRef: { requesterId: p } })] }, include: { requestRef: { select: { requesterId: true } } }, fields: ["requestId", "requestVersionId", "destinationKey", "handler", "externalRef", "attempt", "state", "resultType", "resultId", "safeStatus", "confirmedAt", "lastReadbackAt", "failureCode", "updatedAt"], actions: { "execution.check": ["DISPATCHED", "UNKNOWN"], "execution.retry": ["FAILED"], "execution.correct": ["SUCCEEDED", "FAILED", "UNKNOWN", "CANCELLED"] } });
resources.define("RESERVATION", { model: "HqReservation", status: "state", readAction: "mandate.read", fields: ["mandateId", "period", "amount", "currency", "state"] });
resources.define("OWNER_LINK", { model: "HqOwnerLink", status: "outcome", readAction: "execution.read", fields: ["domain", "externalRef", "ownerStatus", "outcome"] });
resources.define("OPERATION", { model: "HqOperation", readAction: "operation.read", dims: { self: ["requestedBy"] }, fields: ["kind", "aggregateType", "aggregateId", "submittedAt", "finishedAt", "progress", "resultType", "resultId", "lastFailureCode", "updatedAt"], extend: async (row) => ({ retryEligible: row.status === "FAILED" }) });

// --- Catalogue and policy --------------------------------------------------
op("GET", "/request-types", "type.read", { summary: "List request templates and readiness", list: true, query: { category: t.label(80).optional(), scope: z.enum(FAMILIES).optional() },
  run: (hq, { query }) => hq.list("REQUEST_TYPE", { query, where: { ...(hq.policy.has("type.design") ? {} : { status: "PUBLISHED" }), ...(query.category ? { category: query.category } : {}), ...(query.scope ? { family: query.scope } : {}) } }) });
op("GET", "/request-types/{id}", "type.read", { summary: "Read one request template", resource: "REQUEST_TYPE", query: { revision: z.coerce.number().int().min(1).optional() },
  run: async (hq, { query }, row) => {
    const found = query.revision && query.revision !== row.revision ? await hq.db.hqRequestType.findFirst({ where: { entityId: hq.entityId, key: row.key, revision: query.revision } }) : row;
    if (!found || (found.status === "DRAFT" && !hq.policy.has("type.design"))) throw notFound();
    const policy = await hq.db.hqApprovalPolicy.findUnique({ where: { id: found.policyId } });
    return { ...(await hq.present("REQUEST_TYPE", found)), approvalHints: policy.steps.map((s) => ({ stage: s.stage, label: s.label, quorum: s.quorum })), submittable: found.status === "PUBLISHED" && policy.status === "PUBLISHED" };
  } });
op("POST", "/request-types", "type.design", { mfa: true, summary: "Draft a request template", body: { key: t.code, name: t.name.optional(), family: z.enum(FAMILIES.slice(0, 9)).optional(), category: t.label(80).optional(), form: forms.formSpec, ownerOfficeId: t.id, handlerKey: z.enum(Object.keys(HANDLERS)), policyId: t.id, serviceOfferId: t.id.optional() },
  async run(hq, { body }) {
    hq.require("type.design", { type: "REQUEST_TYPE" });
    if (["HQ_CONTROLLED", "HQ_ACCESS"].includes(body.handlerKey) && body.family !== "ACCESS") throw hqError("INVALID_INPUT", "That handler is reserved", { field: "handlerKey" });
    const office = await hq.must("OFFICE", body.ownerOfficeId, { field: "ownerOfficeId" });
    await hq.must("POLICY", body.policyId, { field: "policyId" });
    if (body.serviceOfferId) await hq.must("SERVICE", body.serviceOfferId, { field: "serviceOfferId" });
    const last = await hq.db.hqRequestType.findFirst({ where: { entityId: hq.entityId, key: body.key }, orderBy: { revision: "desc" } });
    const row = await hq.create("REQUEST_TYPE", { key: body.key, revision: (last?.revision || 0) + 1, family: body.family || last?.family || "POLICY_EXCEPTION", name: body.name || last?.name || body.key, category: body.category || null, schema: body.form, policyId: body.policyId, handlerKey: body.handlerKey, ownerOfficeId: office.id, serviceOfferId: body.serviceOfferId || null, availability: HANDLERS[body.handlerKey].readiness });
    return { type: "REQUEST_TYPE", id: row.id, created: true };
  } });
op("POST", "/request-types/{id}/publish", "type.publish", { mfa: true, resource: "REQUEST_TYPE", summary: "Publish a reviewed template", body: { revision: t.int(1, 1e6), approvalRef: t.id },
  async run(hq, { body }, row) {
    if (row.status !== "DRAFT" || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    await approvals.consumeApproval(hq, body.approvalRef, { row });
    for (const old of await hq.db.hqRequestType.findMany({ where: { entityId: hq.entityId, key: row.key, status: "PUBLISHED" } })) await hq.save("REQUEST_TYPE", old, { status: "RETIRED" });
    await hq.save("REQUEST_TYPE", row, { status: "PUBLISHED", approvalRef: body.approvalRef, effectiveAt: hq.now });
    return { type: "REQUEST_TYPE", id: row.id };
  } });
op("GET", "/policies", "policy.read", { summary: "List approval policies", list: true, query: { kind: t.label(40).optional(), activeAt: t.time.optional() },
  run: (hq, { query }) => hq.list("POLICY", { query, where: { ...(query.kind ? { kind: query.kind } : {}), ...(query.activeAt ? { status: "PUBLISHED", validFrom: { lte: query.activeAt }, OR: [{ validTo: null }, { validTo: { gt: query.activeAt } }] } : {}) } }) });
op("POST", "/policies", "policy.design", { mfa: true, summary: "Draft an approval policy", body: { key: t.code, kind: t.label(40), conditions: z.strictObject({ family: z.enum(FAMILIES).optional(), maxAmount: t.money.optional(), currency: t.currency.optional() }), stages: forms.policySteps, deadlines: z.strictObject({ overallMinutes: t.int(15, 525600).optional() }).optional(), escalation: z.strictObject({ afterMinutes: t.int(15, 43200), officeId: t.id.optional() }).optional(), calendarId: t.id.optional(), term: t.term, riskClass: z.enum(["ROUTINE", "ELEVATED", "RESERVED"]).optional() },
  async run(hq, { body }) {
    hq.require("policy.design", { type: "POLICY" });
    for (const s of body.stages) {
      if (s.requiredAction !== "@controlled" && !actionCatalogue.has(s.requiredAction)) throw hqError("INVALID_INPUT", "A stage uses an unknown action", { field: "stages" });
      if (s.officeId) await hq.must("OFFICE", s.officeId, { field: "stages" });
    }
    if (body.calendarId) await hq.must("CALENDAR", body.calendarId, { field: "calendarId" });
    const last = await hq.db.hqApprovalPolicy.findFirst({ where: { entityId: hq.entityId, key: body.key }, orderBy: { revision: "desc" } });
    const row = await hq.create("POLICY", { key: body.key, revision: (last?.revision || 0) + 1, kind: body.kind, conditions: body.conditions, steps: body.stages, deadlines: body.deadlines, escalation: body.escalation, calendarId: body.calendarId || null, riskClass: body.riskClass || "ROUTINE", validFrom: body.term.startsAt, validTo: body.term.endsAt || null });
    return { type: "POLICY", id: row.id, created: true };
  } });
op("POST", "/policies/{id}/simulate", "policy.preview", { mfa: true, match: false, resource: "POLICY", summary: "Preview routing without any effect", body: { scenario: z.strictObject({ requesterId: t.id, beneficiaryId: t.id.optional(), controlledAction: t.key.optional(), amount: t.money.optional(), currency: t.currency.optional() }), scope: t.scope },
  async run(hq, { body }, row) {
    await hq.member(body.scenario.requesterId, { field: "scenario.requesterId" });
    const request = { id: row.id, entityId: hq.entityId, requesterId: body.scenario.requesterId, beneficiaryId: body.scenario.beneficiaryId || null, destinationDepartmentId: body.scope.departmentId || null, destinationScope: body.scope };
    const steps = [];
    for (const s of row.steps) {
      const people = await approvals.candidates(hq, { step: { requiredAction: s.requiredAction === "@controlled" ? body.scenario.controlledAction || "__none__" : s.requiredAction, eligibleOfficeId: s.officeId || null }, request, payload: {} });
      steps.push({ stage: s.stage, label: s.label, quorum: s.quorum, mandatory: s.mandatory, eligibleReviewers: people.length, satisfied: people.length >= s.quorum });
    }
    return { extra: { policyId: row.id, steps, routable: steps.every((s) => s.satisfied || !s.mandatory), unmet: steps.filter((s) => s.mandatory && !s.satisfied).map((s) => `NO_ELIGIBLE_REVIEWER_STAGE_${s.stage}`), liveEffect: false } };
  } });
op("POST", "/policies/{id}/publish", "policy.publish", { mfa: true, resource: "POLICY", summary: "Publish a reviewed policy", body: { revision: t.int(1, 1e6), approvalRef: t.id },
  async run(hq, { body }, row) {
    if (row.status !== "DRAFT" || row.revision !== body.revision) throw hqError("INVALID_TRANSITION");
    await hq.lockEntity("policy");
    await approvals.consumeApproval(hq, body.approvalRef, { row });
    const overlap = await hq.db.hqApprovalPolicy.findFirst({ where: { entityId: hq.entityId, key: row.key, status: "PUBLISHED", ...(row.validTo ? { validFrom: { lt: row.validTo } } : {}), OR: [{ validTo: null }, { validTo: { gt: row.validFrom } }] } });
    if (overlap) throw hqError("CONFLICTING_TERM", "Another published version covers this period. Retire it first");
    await hq.save("POLICY", row, { status: "PUBLISHED", approvalRef: body.approvalRef });
    await bumpEpoch(hq.db, { entityId: hq.entityId });
    hq.emit("policy.changed", { aggregateType: "POLICY", aggregateId: row.id, aggregateVersion: row.version + 1 });
    return { type: "POLICY", id: row.id };
  } });
op("POST", "/policies/{id}/retire", "policy.retire", { mfa: true, resource: "POLICY", summary: "Retire a policy for new cases", body: { successorId: t.id.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (row.status !== "PUBLISHED") throw hqError("INVALID_TRANSITION");
    if (body.successorId) await hq.must("POLICY", body.successorId, { where: { status: "PUBLISHED" }, field: "successorId" });
    const pending = await hq.db.hqRequest.count({ where: { entityId: hq.entityId, status: { in: approvals.OPEN }, requestVersionRequestIdList: { some: { policyId: row.id } } } });
    await hq.save("POLICY", row, { status: "RETIRED", validTo: hq.now > row.validFrom ? hq.now : row.validTo, successorId: body.successorId || null, retireReason: body.reason });
    await bumpEpoch(hq.db, { entityId: hq.entityId });
    hq.emit("policy.changed", { aggregateType: "POLICY", aggregateId: row.id, aggregateVersion: row.version + 1 });
    return { type: "POLICY", id: row.id, extra: { pendingRequests: pending } };
  } });
op("GET", "/queues", "queue.read", { summary: "Open decisions, exceptions and deadlines", list: true, query: { scope: t.id.optional(), type: z.enum(["DECISION", "SERVICE", "EXCEPTION"]).optional(), state: t.label(30).optional() },
  async run(hq, { query }) {
    const type = query.type || "DECISION";
    if (type === "EXCEPTION") return hq.policy.has("exception.read") ? hq.list("EXCEPTION", { query, where: { state: query.state || { not: "RESOLVED" }, ...(query.scope ? { departmentId: query.scope } : {}) } }) : { items: [], meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: null } };
    if (type === "SERVICE") return hq.list("SERVICE_REQUEST", { query, action: "queue.read", where: { status: query.state || { notIn: ["DRAFT", "CLOSED", "WITHDRAWN", "CANCELLED", "REJECTED"] }, ...(query.scope ? { destinationDepartmentId: query.scope } : {}) } });
    return hq.list("STEP", { query, action: "queue.read", where: { state: query.state || { in: ["READY", "CLAIMED"] }, ...(query.scope ? { departmentId: query.scope } : {}) }, sort: { field: "dueAt", dir: "asc" } });
  } });

// --- Lifecycle ---------------------------------------------------------------
const requestFields = z.record(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/), z.any()).refine((v) => Object.keys(v).length <= 40, "Too many fields");

function checkDraft(type, fields) {
  const result = forms.draftForm(type.schema).safeParse(fields);
  if (!result.success) throw hqError("INVALID_INPUT", "A request field is not valid", { field: `fields.${result.error.issues[0].path.join(".") || (result.error.issues[0].keys || [""])[0]}` });
  return plain(result.data);
}

async function resolveScope(hq, type, scope, beneficiaryId) {
  if (scope.entityId !== hq.entityId) throw hqError("INVALID_SCOPE", "The target company must be the selected company", { field: "targetScope.entityId" });
  if (scope.environment !== hq.deps.environment) throw hqError("INVALID_SCOPE", "The target environment is not served here", { field: "targetScope.environment" });
  let departmentId = scope.departmentId || null;
  let officeId = null;
  let offer = null;
  if (type.serviceOfferId) {
    offer = await hq.db.hqServiceOffer.findUnique({ where: { id: type.serviceOfferId } });
    if (!offer || offer.status !== "PUBLISHED") throw hqError("ROUTE_UNAVAILABLE", "That service is not open for requests");
    departmentId = offer.departmentId;
    officeId = offer.queueOfficeId;
  } else if (departmentId) {
    await hq.must("DEPARTMENT", departmentId, { where: { status: { in: ["ACTIVE", "PLANNED"] } }, field: "targetScope.departmentId" });
  } else if (!(type.handlerKey === "HQ_ACCESS" && scope.resourceRef)) departmentId = hq.actor.home?.officeRef?.departmentId || null;
  if (scope.unitId) await hq.must("UNIT", scope.unitId, { where: { departmentId }, field: "targetScope.unitId" });
  if (scope.siteId) await hq.must("SITE", scope.siteId, { field: "targetScope.siteId" });
  if (scope.productId) await hq.must("BUSINESS", scope.productId, { where: { kind: "PRODUCT" }, field: "targetScope.productId" });
  if (beneficiaryId) await hq.member(beneficiaryId, { field: "beneficiaryId" });
  if (scope.resourceRef) {
    if (!resources.has(scope.resourceRef.type)) throw hqError("INVALID_SCOPE", "This reference type is not allowed here", { field: "targetScope.resourceRef" });
    // People ask for access to items they cannot see. Saying here whether the
    // item exists would leak it, so the reviewer sees the check and issuing
    // access verifies the owner again.
    if (type.handlerKey === "HQ_ACCESS") return { departmentId, officeId, offer };
    const target = await hq.load(scope.resourceRef.type, scope.resourceRef.id);
    if (scope.resourceRef.version && target.version !== scope.resourceRef.version) throw hqError("STALE_VERSION");
    if (target.departmentId && departmentId && target.departmentId !== departmentId) throw hqError("INVALID_SCOPE", "The item belongs to another department", { field: "targetScope.resourceRef" });
  }
  return { departmentId, officeId, offer };
}

const liveType = async (hq, id) => {
  const type = await hq.db.hqRequestType.findFirst({ where: { id, entityId: hq.entityId, status: "PUBLISHED" }, include: { policyRef: true } });
  if (!type) throw hqError("ROUTE_UNAVAILABLE", "That request template is not available", { field: "typeVersionId" });
  return type;
};

op("POST", "/requests", "request.create", { summary: "Draft a request", body: { typeVersionId: t.id, targetScope: t.scope, purpose: t.text(1000, 3), fields: requestFields, beneficiaryId: t.id.optional(), evidenceIds: t.ids.optional(), dueAt: t.time.optional() },
  async run(hq, { body }) {
    const type = await liveType(hq, body.typeVersionId);
    if (type.family === "CONTROLLED_CHANGE") {
      const action = body.fields.action;
      if (!hq.policy.has(String(action))) throw hqError("SCOPE_DENIED", "You can request review only for actions you may perform");
      if (body.fields.targetRef) {
        const parsed = t.ref.safeParse(body.fields.targetRef);
        if (!parsed.success) throw hqError("INVALID_INPUT", undefined, { field: "fields.targetRef" });
        await hq.ref(parsed.data, { action });
      }
      if (body.fields.operation || body.fields.params) throw hqError("INVALID_INPUT", "That field is managed by the service", { field: "fields" });
    }
    const fields = checkDraft(type, body.fields);
    const scope = await resolveScope(hq, type, body.targetScope, body.beneficiaryId);
    await approvals.requireClean(hq, body.evidenceIds);
    const row = await hq.create("REQUEST", { typeVersionId: type.id, family: type.family, requesterId: hq.me, beneficiaryId: body.beneficiaryId || null, assignmentId: hq.actor.assignment?.id || null, departmentId: hq.actor.home?.officeRef?.departmentId || null, destinationDepartmentId: scope.departmentId, destinationOfficeId: scope.officeId, destinationScope: plain(body.targetScope), purpose: body.purpose, dueAt: body.dueAt || null });
    await approvals.openDraft(hq, row, { payload: { fields }, evidenceRefs: body.evidenceIds || [] });
    return { type: "REQUEST", id: row.id, created: true };
  } });
op("GET", "/requests", "request.read", { summary: "List visible requests", list: true, query: { mine: t.flag.optional(), queue: t.id.optional(), state: z.enum(STATUSES).optional(), type: z.enum(FAMILIES).optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("REQUEST", { query, where: { ...(query.mine ? { OR: [{ requesterId: hq.me }, { beneficiaryId: hq.me }] } : {}), ...(query.queue ? { destinationDepartmentId: query.queue } : {}), ...(query.state ? { status: query.state } : {}), ...(query.type ? { family: query.type } : {}), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}), ...(query.mine ? {} : { NOT: { status: "DRAFT", requesterId: { not: hq.me } } }) },
    map: async (row) => ({ nextActor: { DRAFT: "REQUESTER", RETURNED: "REQUESTER", IN_REVIEW: "REVIEWER", BLOCKED: "ROUTING_OWNER", APPROVED: "REQUESTER", EXECUTING: "OWNER", UNKNOWN: "OWNER", REVIEW_REQUIRED: "REQUESTER" }[row.status] || null }) }) });
op("GET", "/requests/{id}", "request.read", { summary: "Read one request", resource: "REQUEST", query: { revision: z.coerce.number().int().min(1).optional() },
  async run(hq, { query }, row) {
    if (row.status === "DRAFT" && row.requesterId !== hq.me) throw notFound();
    const data = await hq.present("REQUEST", row);
    const version = row.currentVersionId && await hq.db.hqRequestVersion.findFirst({ where: { requestId: row.id, ...(query.revision ? { number: query.revision } : { id: row.currentVersionId }) } });
    if (query.revision && !version) throw notFound();
    const decisions = version ? await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id }, orderBy: { recordedAt: "asc" } }) : [];
    const party = row.requestStepRequestIdList.some((s) => [s.assigneeId, s.claimedBy].includes(hq.me));
    return { ...data, ...(query.revision ? { submittedVersion: { id: version.id, number: version.number, digest: version.digest, submittedAt: version.submittedAt } } : {}), decisions: decisions.map((d) => ({ stage: d.stage, decision: d.decision, at: d.recordedAt.toISOString(), rationale: party || d.decision !== "APPROVE" ? d.rationale : null, ...(party ? { personId: d.personId } : {}) })) };
  } });
op("PATCH", "/requests/{id}", "request.edit", { summary: "Edit your own draft", resource: "REQUEST", body: { fields: requestFields.optional(), evidenceIds: t.ids.optional(), dueAt: t.time.optional(), targetScope: t.scope.optional() },
  async run(hq, { body }, row) {
    if (row.requesterId !== hq.me) throw hqError("SCOPE_DENIED");
    if (!["DRAFT", "RETURNED"].includes(row.status)) throw hqError("INVALID_TRANSITION", "Only a draft can be edited");
    const draft = await hq.db.hqRequestDraft.findFirst({ where: { requestId: row.id } });
    const type = await hq.db.hqRequestType.findUnique({ where: { id: row.typeVersionId } });
    const fields = body.fields ? checkDraft(type, { ...draft.payload.fields, ...body.fields }) : draft.payload.fields;
    await approvals.requireClean(hq, body.evidenceIds);
    const scope = body.targetScope ? await resolveScope(hq, type, body.targetScope) : null;
    await hq.save("DRAFT", draft, { payload: { fields }, evidenceRefs: body.evidenceIds || draft.evidenceRefs, revision: draft.revision + 1 });
    await hq.save("REQUEST", row, { dueAt: body.dueAt, ...(scope ? { destinationScope: plain(body.targetScope), destinationDepartmentId: scope.departmentId, destinationOfficeId: scope.officeId } : {}) });
    return { type: "REQUEST", id: row.id };
  } });
op("POST", "/requests/{id}/submit", "request.submit", { summary: "Freeze and route a request", resource: "REQUEST", body: { draftVersion: t.int(1, 1e6), acknowledgement: t.text(1000).optional() },
  async run(hq, { body }, row) {
    if (row.requesterId !== hq.me) throw hqError("SCOPE_DENIED");
    if (!["DRAFT", "RETURNED"].includes(row.status)) throw hqError("INVALID_TRANSITION");
    const draft = await hq.db.hqRequestDraft.findFirst({ where: { requestId: row.id } });
    if (!draft || draft.revision !== body.draftVersion) throw hqError("STALE_VERSION");
    const type = await liveType(hq, row.typeVersionId);
    if (type.policyRef.status !== "PUBLISHED" || type.policyRef.validFrom > hq.now || (type.policyRef.validTo && type.policyRef.validTo <= hq.now)) throw hqError("ROUTE_UNAVAILABLE", "No approval policy is in force for this request");
    const parsed = forms.compileForm(type.schema).safeParse(draft.payload.fields);
    if (!parsed.success) throw hqError("INCOMPLETE_EVIDENCE", "Complete every required field before submitting", { field: `fields.${parsed.error.issues[0].path.join(".")}` });
    const fields = plain(parsed.data);
    if (fields.startsAt && fields.endsAt && fields.startsAt >= fields.endsAt) throw hqError("INCOMPLETE_EVIDENCE", "The end must be after the start", { field: "fields.endsAt" });
    if (fields.amount && !fields.currency) throw hqError("INCOMPLETE_EVIDENCE", "State the currency", { field: "fields.currency" });
    if (type.schema.evidenceRequired && !draft.evidenceRefs.length) throw hqError("INCOMPLETE_EVIDENCE", "Attach the required evidence");
    await approvals.requireClean(hq, draft.evidenceRefs);
    await resolveScope(hq, type, t.scope.parse(row.destinationScope), row.beneficiaryId);
    if (type.family === "ACCESS" && type.handlerKey === "HQ_ACCESS") require("../access/grants").assertRequestable(fields, row.destinationScope, type);
    const controlled = type.family === "CONTROLLED_CHANGE";
    const offer = type.serviceOfferId && await hq.db.hqServiceOffer.findUnique({ where: { id: type.serviceOfferId } });
    if (offer) await hq.db.hqRequest.update({ where: { id: row.id }, data: { respondBy: await addWorkingMinutes(hq, offer.calendarId, hq.now, offer.firstResponseMins) } });
    await hq.db.hqRequestDraft.delete({ where: { id: draft.id } });
    const payload = { fields, purpose: row.purpose, scope: row.destinationScope, beneficiaryId: row.beneficiaryId, acknowledgement: body.acknowledgement };
    const target = controlled ? fields.targetRef : row.destinationScope.resourceRef;
    await approvals.submitVersion(hq, { request: row, payload, evidenceRefs: draft.evidenceRefs, policy: type.policyRef, target, controlledAction: controlled ? fields.action : null });
    return { type: "REQUEST", id: row.id };
  } });
op("POST", "/requests/{id}/revise", "request.revise", { summary: "Start a new revision", resource: "REQUEST", body: { reason: t.reason, priorRevision: t.int(1, 1e6) },
  async run(hq, { body }, row) {
    if (row.requesterId !== hq.me) throw hqError("SCOPE_DENIED");
    if (!["REJECTED", "WITHDRAWN", "REVIEW_REQUIRED", "BLOCKED", "APPROVED"].includes(row.status) || row.currentRevision !== body.priorRevision || row.family === "CONTROLLED_CHANGE") throw hqError("INVALID_TRANSITION");
    if (await hq.db.hqExecution.count({ where: { requestVersionId: row.currentVersionId, state: { not: "CANCELLED" } } })) throw hqError("INVALID_TRANSITION", "Execution started. Open a correction instead");
    const prior = await hq.db.hqRequestVersion.findUnique({ where: { id: row.currentVersionId } });
    await approvals.closeSteps(hq, prior.id, "SUPERSEDED");
    await approvals.releaseReservations(hq, prior.id);
    const next = await hq.save("REQUEST", row, { status: "RETURNED", blockedReason: null });
    await approvals.openDraft(hq, next, { payload: { fields: prior.normalizedPayload.fields }, evidenceRefs: prior.evidenceRefs, priorVersionId: prior.id, reason: body.reason });
    hq.emit("request.superseded", { aggregateType: "REQUEST", aggregateId: row.id, aggregateVersion: next.version, payload: { versionId: prior.id } });
    return { type: "REQUEST", id: row.id };
  } });
op("POST", "/requests/{id}/withdraw", "request.withdraw", { summary: "Withdraw before a final decision", resource: "REQUEST", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (row.requesterId !== hq.me) throw hqError("SCOPE_DENIED");
    if (!["DRAFT", "RETURNED", ...approvals.OPEN].includes(row.status)) throw hqError("INVALID_TRANSITION", "A decided request cannot be withdrawn");
    if (row.currentVersionId) await approvals.closeSteps(hq, row.currentVersionId, "CANCELLED");
    await hq.save("REQUEST", row, { status: "WITHDRAWN", closeNote: body.reason });
    if (row.currentVersionId) await approvals.settle(hq, await hq.db.hqRequestVersion.findUnique({ where: { id: row.currentVersionId } }), "WITHDRAWN");
    return { type: "REQUEST", id: row.id };
  } });
op("POST", "/requests/{id}/cancel", "request.cancel", { summary: "Cancel eligible pending work", resource: "REQUEST", body: { reason: t.reason },
  async run(hq, { body }, row) {
    if (!["APPROVED", "EXECUTING", "REVIEW_REQUIRED", ...approvals.OPEN].includes(row.status)) throw hqError("INVALID_TRANSITION");
    const dispatched = await hq.db.hqExecution.findMany({ where: { requestId: row.id, state: { in: ["CLAIMED", "DISPATCHED", "UNKNOWN"] } } });
    if (dispatched.length) throw hqError("INVALID_TRANSITION", "The owner already has this. Ask the owner to cancel, then read the result back");
    await approvals.closeSteps(hq, row.currentVersionId, "CANCELLED");
    await approvals.releaseReservations(hq, row.currentVersionId);
    await hq.save("REQUEST", row, { status: "CANCELLED", closeNote: body.reason });
    await approvals.settle(hq, await hq.db.hqRequestVersion.findUnique({ where: { id: row.currentVersionId } }), "CANCELLED");
    return { type: "REQUEST", id: row.id };
  } });

async function openAppeal(hq, { parent, denialRef, reason, evidenceIds, departmentId, excluded }) {
  const type = await hq.db.hqRequestType.findFirst({ where: { entityId: hq.entityId, key: "ACCESS_APPEAL", status: "PUBLISHED" }, include: { policyRef: true }, orderBy: { revision: "desc" } });
  if (!type) throw hqError("ROUTE_UNAVAILABLE", "No appeal route is published");
  await approvals.requireClean(hq, evidenceIds);
  for (let id = parent?.parentRequestId, depth = 0; id; depth += 1) { // no cyclic or endless appeals
    const ancestor = await hq.db.hqRequest.findUnique({ where: { id } });
    if (ancestor.parentRelation === "APPEAL" || depth > 5) throw hqError("INVALID_TRANSITION", "This decision was already appealed");
    id = ancestor.parentRequestId;
  }
  if (parent && await hq.db.hqRequest.findFirst({ where: { parentRequestId: parent.id, parentRelation: "APPEAL", status: { notIn: ["WITHDRAWN"] } } })) throw hqError("INVALID_TRANSITION", "This decision was already appealed");
  const request = await hq.create("REQUEST", { typeVersionId: type.id, family: type.family, requesterId: hq.me, departmentId: hq.actor.home?.officeRef?.departmentId || null, destinationDepartmentId: departmentId || null, destinationScope: { entityId: hq.entityId, environment: hq.deps.environment, purpose: "Appeal" }, purpose: reason, parentRequestId: parent?.id || null, parentRelation: parent ? "APPEAL" : null });
  await approvals.submitVersion(hq, { request, payload: { fields: { denialRef: denialRef || parent.id, justification: reason, excludedPersonIds: excluded } }, evidenceRefs: evidenceIds || [], policy: type.policyRef, title: "Appeal submitted" });
  return { type: "REQUEST", id: request.id, created: true };
}
op("POST", "/requests/{id}/appeal", "request.appeal", { summary: "Appeal a rejection independently", resource: "REQUEST", body: { reason: t.reason, evidenceIds: t.ids },
  async run(hq, { body }, row) {
    if (row.requesterId !== hq.me && row.beneficiaryId !== hq.me) throw hqError("SCOPE_DENIED");
    if (row.status !== "REJECTED") throw hqError("INVALID_TRANSITION", "Only a rejected request can be appealed");
    const voters = await hq.db.hqDecision.findMany({ where: { requestVersionId: row.currentVersionId }, select: { personId: true } });
    return openAppeal(hq, { parent: row, reason: body.reason, evidenceIds: body.evidenceIds, departmentId: row.destinationDepartmentId, excluded: [...new Set(voters.map((v) => v.personId))] });
  } });
op("GET", "/requests/{id}/timeline", "request.read", { summary: "Read the request timeline", resource: "REQUEST", list: true,
  async run(hq, { query }, row) {
    const limit = query.limit || 25;
    const [versions, decisions, executions, audits] = await Promise.all([
      hq.db.hqRequestVersion.findMany({ where: { requestId: row.id } }), hq.db.hqDecision.findMany({ where: { requestVersionRef: { requestId: row.id } } }), hq.db.hqExecution.findMany({ where: { requestId: row.id } }),
      hq.db.hqAuditEntry.findMany({ where: { entityId: hq.entityId, resourceType: "REQUEST", resourceId: row.id, decision: "ALLOW" }, take: 200, orderBy: { recordedAt: "asc" } }),
    ]);
    const all = [
      { at: row.createdAt, event: "CREATED" }, ...versions.map((v) => ({ at: v.submittedAt, event: "SUBMITTED", revision: v.number, id: v.id })), ...decisions.map((d) => ({ at: d.recordedAt, event: `DECISION_${d.decision}`, stage: d.stage, id: d.id })),
      ...executions.filter((e) => e.confirmedAt || e.lastReadbackAt).map((e) => ({ at: e.confirmedAt || e.lastReadbackAt, event: `EXECUTION_${e.state}`, id: e.id })), ...audits.filter((a) => /withdraw|cancel|close|reopen|assign/.test(a.action)).map((a) => ({ at: a.recordedAt, event: a.action.split(".")[1].toUpperCase(), id: a.id })),
    ].sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
    const { encodeCursor, decodeCursor } = require("../../../shared/hq/pagination");
    const binding = { actor: hq.actor, route: hq.op.id + row.id, filters: {}, sort: "at" };
    const from = query.cursor ? decodeCursor(binding, query.cursor, { now: hq.now.getTime(), env: hq.deps.env })[0] : 0;
    const items = plain(all.slice(from, from + limit));
    return { items, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: from + limit < all.length ? encodeCursor(binding, [from + limit], { now: hq.now.getTime(), env: hq.deps.env }) : null } };
  } });
op("POST", "/requests/{id}/close", "request.close", { summary: "Close after every outcome is proven", resource: "REQUEST", body: { evidenceIds: t.ids, acceptanceNote: t.reason },
  async run(hq, { body }, row) {
    const type = await hq.db.hqRequestType.findUnique({ where: { id: row.typeVersionId } });
    const intake = type.availability === "INTAKE_ONLY" && row.status === "APPROVED";
    if (!intake && !["SUCCEEDED", "FAILED", "CANCELLED"].includes(row.status)) throw hqError("INVALID_TRANSITION", "Every required outcome must be confirmed before closing");
    await approvals.requireClean(hq, body.evidenceIds);
    await hq.save("REQUEST", row, { status: "CLOSED", closedAt: hq.now, closeNote: body.acceptanceNote });
    return { type: "REQUEST", id: row.id, extra: { closure: intake ? "PLANNING_DECISION_RECORDED" : "OUTCOME_CONFIRMED", executedByHq: !intake } };
  } });
op("POST", "/requests/{id}/reopen", "request.reopen", { summary: "Open a linked follow-up", resource: "REQUEST", body: { reason: t.reason, evidenceIds: t.ids },
  async run(hq, { body }, row) {
    if (row.status !== "CLOSED") throw hqError("INVALID_TRANSITION");
    return linked(hq, row, { relation: "REOPEN", reason: body.reason, evidenceIds: body.evidenceIds });
  } });
async function linked(hq, row, { relation, reason, evidenceIds }) {
  await approvals.requireClean(hq, evidenceIds);
  const prior = await hq.db.hqRequestVersion.findUnique({ where: { id: row.currentVersionId } });
  const child = await hq.create("REQUEST", { typeVersionId: row.typeVersionId, family: row.family, requesterId: hq.me, beneficiaryId: row.beneficiaryId, assignmentId: hq.actor.assignment?.id || null, departmentId: row.departmentId, destinationDepartmentId: row.destinationDepartmentId, destinationOfficeId: row.destinationOfficeId, destinationScope: row.destinationScope, purpose: reason, parentRequestId: row.id, parentRelation: relation });
  await approvals.openDraft(hq, child, { payload: { fields: prior.normalizedPayload.fields }, evidenceRefs: evidenceIds, priorVersionId: prior.id, reason });
  return { type: "REQUEST", id: child.id, created: true };
}

// --- Decisions and execution ---------------------------------------------------
op("GET", "/decisions/pending", "decision.read", { summary: "Decisions you may take now", list: true, query: { officeId: t.id.optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("STEP", { query, sort: { field: "dueAt", dir: "asc" }, where: { state: { in: ["READY", "CLAIMED"] }, OR: [{ claimedBy: null }, { claimedBy: hq.me }], requestRef: { status: "IN_REVIEW", requesterId: { not: hq.me }, OR: [{ beneficiaryId: null }, { beneficiaryId: { not: hq.me } }] }, ...(query.officeId ? { eligibleOfficeId: query.officeId } : {}), ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}) },
    // What the reviewer must see and echo back, and whether their vote counts.
    prepare: async (steps) => ({ ...(await stepSources(hq, steps)), reviewer: await approvals.reviewerOf(hq) }),
    map: async (step, known) => {
      const view = await resources.get("STEP").extend(step, hq, known);
      const check = await approvals.eligibility(hq, hq.me, { step, request: known.requests.get(step.requestId), payload: known.versions.get(step.requestVersionId).normalizedPayload, reviewer: known.reviewer });
      return { ...view, eligible: check.ok };
    } }) });

async function stepContext(hq, step) {
  const request = await hq.db.hqRequest.findUnique({ where: { id: step.requestId } });
  const version = await hq.db.hqRequestVersion.findUnique({ where: { id: step.requestVersionId } });
  if (request.status !== "IN_REVIEW" || !["READY", "CLAIMED"].includes(step.state)) throw hqError("INVALID_TRANSITION", "This decision is no longer open");
  return { step, request, payload: version.normalizedPayload, used: hq.used };
}
op("POST", "/steps/{id}/claim", "decision.claim", { summary: "Claim a decision exclusively", resource: "STEP",
  async run(hq, _input, step) {
    const context = await stepContext(hq, step);
    if (step.claimedBy && step.claimedBy !== hq.me) throw hqError("INVALID_TRANSITION", "Another reviewer has claimed this decision");
    const check = await approvals.eligibility(hq, hq.me, context);
    if (!check.ok) throw hqError(check.code);
    await hq.save("STEP", step, { state: "CLAIMED", claimedBy: hq.me, claimedAt: hq.now });
    return { type: "STEP", id: step.id };
  } });
op("POST", "/steps/{id}/decide", "decision.vote", { mfa: true, summary: "Record one final vote", resource: "STEP", body: { versionId: t.id, digest: t.digest, choice: z.enum(["APPROVE", "REJECT", "CLARIFY", "RETURN"]), reason: t.reason, evidenceIds: t.ids.optional() },
  async run(hq, { body }, step) {
    const request = await approvals.decide(hq, step, body);
    return { type: "STEP", id: step.id, extra: { requestStatus: request.status } };
  } });
op("POST", "/steps/{id}/reassign", "decision.route", { mfa: true, summary: "Route a pending decision to an alternate", resource: "STEP", body: { alternateId: t.id, reason: t.reason },
  async run(hq, { body }, step) {
    const context = await stepContext(hq, step);
    const check = await approvals.eligibility(hq, body.alternateId, { ...context, used: null });
    if (!check.ok) throw hqError(check.code === "CONFLICT_OF_DUTY" ? "CONFLICT_OF_DUTY" : "ROUTE_UNAVAILABLE", "That person is not an eligible independent reviewer");
    await hq.save("STEP", step, { assigneeId: body.alternateId, state: "READY", claimedBy: null, claimedAt: null });
    hq.emit("step.ready", { aggregateType: "STEP", aggregateId: step.id, aggregateVersion: step.version + 1, payload: { stepId: step.id, requestId: step.requestId, recipients: [body.alternateId], title: "A decision was assigned to you", resource: { type: "REQUEST", id: step.requestId } } });
    return { type: "STEP", id: step.id };
  } });
op("POST", "/steps/{id}/escalate", "decision.escalate", { summary: "Escalate to the next eligible reviewer", resource: "STEP", body: { reason: t.reason },
  async run(hq, _input, step) {
    const context = await stepContext(hq, step);
    const next = (await approvals.candidates(hq, { ...context, used: null })).find((id) => id !== step.assigneeId && id !== hq.me);
    if (!next) throw hqError("ROUTE_UNAVAILABLE", "No other eligible reviewer exists");
    await hq.save("STEP", step, { assigneeId: next, claimedBy: null, claimedAt: null, state: "READY", escalatedAt: hq.now, escalationCount: step.escalationCount + 1 });
    hq.emit("step.ready", { aggregateType: "STEP", aggregateId: step.id, aggregateVersion: step.version + 1, payload: { stepId: step.id, requestId: step.requestId, recipients: [next], title: "A decision was escalated to you", resource: { type: "REQUEST", id: step.requestId } } });
    return { type: "STEP", id: step.id, extra: { votesUnchanged: true } };
  } });
op("POST", "/requests/{id}/execute", "execution.start", { mfa: true, summary: "Apply the approved version once", resource: "REQUEST", body: { approvedVersionId: t.id, destinationKeys: z.array(z.enum(Object.keys(HANDLERS))).min(1).max(10) }, run: (hq, { body }, row) => execution.start(hq, row, body) });
op("GET", "/executions/{id}", "execution.read", { summary: "Read an execution", resource: "EXECUTION", run: (hq, _i, row) => hq.present("EXECUTION", row) });
op("POST", "/executions/{id}/readback", "execution.check", { mfa: true, summary: "Read the owner's result", resource: "EXECUTION", body: { reason: t.reason }, run: async (hq, _i, row) => ({ type: "EXECUTION", id: (await execution.readback(hq, row)).id }) });
op("POST", "/executions/{id}/retry", "execution.retry", { mfa: true, summary: "Retry only after proven non-execution", resource: "EXECUTION", body: { failureRef: t.key, reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state !== "FAILED" || !row.provenNonexecution || row.failureCode !== body.failureRef) throw hqError("INVALID_TRANSITION", "Retry needs a confirmed failure. Read the result back first");
    const request = await hq.raw("REQUEST", row.requestId, { lock: true });
    const version = await hq.db.hqRequestVersion.findUnique({ where: { id: row.requestVersionId } });
    const type = await hq.db.hqRequestType.findUnique({ where: { id: request.typeVersionId } });
    const problem = await approvals.revalidate(hq, { request, version });
    if (problem) throw hqError("POLICY_CHANGED");
    const next = await hq.save("EXECUTION", row, { state: "CLAIMED", attempt: row.attempt + 1, failureCode: null, provenNonexecution: false });
    await execution.runHandler(hq, { execution: next, request, version, type });
    await execution.summarize(hq, request);
    return { type: "EXECUTION", id: row.id };
  } });
op("POST", "/executions/{id}/correct", "execution.correct", { mfa: true, summary: "Open a linked correction", resource: "EXECUTION", body: { reason: t.reason, evidenceIds: t.ids },
  async run(hq, { body }, row) {
    return linked(hq, await hq.raw("REQUEST", row.requestId), { relation: "CORRECTION", reason: body.reason, evidenceIds: body.evidenceIds });
  } });
op("GET", "/operations/{id}", "operation.read", { summary: "Read a background operation", resource: "OPERATION", run: (hq, _i, row) => hq.present("OPERATION", row) });

module.exports = { openAppeal };
