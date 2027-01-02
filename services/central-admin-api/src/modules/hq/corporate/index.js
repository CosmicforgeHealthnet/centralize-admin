"use strict";

// W01: companies, ownership, sites, product registration, corporate changes,
// effective history and obligations.

const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { encodeCursor, decodeCursor } = require("../../../shared/hq/pagination");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { Decimal, digest, plain } = require("../../../shared/hq/values");
const { bumpEpoch } = require("../../../shared/auth/hq-actor");
const approvals = require("../requests/approvals");

const liveAt = (at) => ({ validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] });
const groupOf = async (hq) => (await hq.db.hqEntity.findUnique({ where: { id: hq.entityId }, select: { groupId: true } })).groupId;

// Group-wide authority reaches the companies of one's own group and no other.
resources.define("ENTITY", {
  model: "HqEntity", status: "state", readAction: "entity.read", label: "legalName", history: true, tenant: false, dims: { entityScope: "id" },
  scopeWhere: (hq) => ({ groupRef: { entityGroupIdList: { some: { id: hq.entityId } } } }),
  fields: ["groupId", "parentId", "code", "legalName", "kind", "registrationRef", "country", "baseCurrency", "zone", "validFrom", "validTo", "updatedAt"], actions: { "entity.edit": ["ACTIVE", "DRAFT"] },
  extend: async (row, hq) => ({ lineage: await lineage(hq, row), siteCount: row.id === hq.entityId ? await hq.db.hqSite.count({ where: { entityId: row.id, state: "ACTIVE" } }) : null, departmentCount: row.id === hq.entityId ? await hq.db.hqDepartment.count({ where: { entityId: row.id, status: "ACTIVE" } }) : null }),
});
resources.define("OWNERSHIP", { model: "HqOwnership", status: "state", readAction: "ownership.read", fields: ["ownedEntityId", "holderEntityId", "partyRef", "interestType", "capitalClass", "percentage", "validFrom", "validTo", "evidenceId", "updatedAt"], history: true });
resources.define("SITE", { model: "HqSite", status: "state", readAction: "site.read", label: "label", history: true, dims: { site: "id", self: ["responsibleId"] }, fields: ["parentSiteId", "kind", "code", "label", "addressRef", "geography", "zone", "responsibleId", "validFrom", "validTo", "updatedAt"], actions: { "site.manage": ["DRAFT", "ACTIVE"] } });
resources.define("BUSINESS", { model: "HqBusinessRef", search: ["name"], status: "availability", readAction: "business.read", label: "name", history: true, dims: { product: "id", self: ["accountableId"] }, fields: ["kind", "externalKey", "name", "accountableId", "parentId", "environment", "verifiedAt", "capabilityStatus", "updatedAt"], actions: { "business.manage": ["INACTIVE", "REGISTERED", "READ_ONLY", "AVAILABLE"] } });
resources.define("CHANGE", { model: "HqOrgChange", status: "state", readAction: "change.read", dims: { self: ["proposerId"] }, fields: ["kind", "sourceType", "sourceId", "sourceVersion", "targetType", "targetId", "targetVersion", "effectiveAt", "requestId", "requestVersionId", "impact", "impactVersion", "impactDigest", "successorMap", "reason", "proposerId", "appliedAt", "updatedAt"], actions: { "change.assess": ["DRAFT", "ASSESSED", "REVIEW_REQUIRED"], "change.submit": ["ASSESSED"], "change.apply": ["IN_REVIEW", "SCHEDULED"] } });
resources.define("OBLIGATION", { model: "HqObligation", readAction: "obligation.read", dims: { self: ["ownerId"] }, fields: ["kind", "subjectType", "subjectId", "ownerId", "dueAt", "noticeAt", "recurrenceMonths", "evidenceId", "occurrence", "lastOccurrenceAt", "updatedAt"], actions: { "obligation.manage": ["OPEN", "SUBMITTED", "ACCEPTED", "REJECTED"] } });
resources.define("OBLIGATION_EVENT", { model: "HqObligationEvent", status: null, readAction: "obligation.read", fields: ["obligationId", "event", "occurrence", "recordedAt"] });

async function lineage(hq, row) {
  const out = [];
  for (let id = row.parentId; id && out.length < 10;) {
    const parent = await hq.db.hqEntity.findUnique({ where: { id } });
    out.unshift({ id: parent.id, code: parent.code, legalName: parent.legalName });
    id = parent.parentId;
  }
  return out;
}

// --- Entities ------------------------------------------------------------------
op("GET", "/entities", "entity.read", { summary: "Companies in scope", list: true, query: { groupId: t.id.optional(), state: z.enum(["DRAFT", "ACTIVE", "SUSPENDED", "CLOSED"]).optional(), asOf: t.time.optional() },
  run: (hq, { query }) => hq.list("ENTITY", { query, asOf: query.asOf, where: { ...(query.groupId ? { groupId: query.groupId } : {}), ...(query.state ? { state: query.state } : {}) } }) });
op("POST", "/entities", "entity.create", { mfa: true, controlled: true, summary: "Propose a company", body: { parentId: t.id.optional(), code: t.code, legalName: t.name, kind: z.enum(["COMPANY", "SUBSIDIARY", "VENTURE", "BRANCH_COMPANY"]), country: t.country, currency: t.currency, zone: t.zone, registrationRef: t.reference.optional(), evidenceIds: t.ids },
  async check(hq, { body }) {
    hq.require("entity.create", { type: "ENTITY" });
    const groupId = await groupOf(hq);
    if (body.parentId && !(await hq.db.hqEntity.findFirst({ where: { id: body.parentId, groupId, state: "ACTIVE" } }))) throw hqError("INVALID_SCOPE", "The parent company is not in this group", { field: "parentId" });
    if (await hq.db.hqEntity.findFirst({ where: { groupId, code: body.code } })) throw hqError("CONFLICTING_TERM", "This company code is already used", { field: "code" });
    if (body.registrationRef && await hq.db.hqEntity.findFirst({ where: { country: body.country, registrationRef: body.registrationRef } })) throw hqError("CONFLICTING_TERM", "This registration is already recorded", { field: "registrationRef" });
    if (["COMPANY", "SUBSIDIARY"].includes(body.kind) && !body.registrationRef) throw hqError("INCOMPLETE_EVIDENCE", "A registered company needs its official registration", { field: "registrationRef" });
    if (!hq.approved) await approvals.requireClean(hq, body.evidenceIds);
    if (!body.evidenceIds.length) throw hqError("INCOMPLETE_EVIDENCE", "Attach the registration evidence", { field: "evidenceIds" });
  },
  async run(hq, { body }) {
    const groupId = await groupOf(hq);
    const row = await hq.create("ENTITY", { groupId, parentId: body.parentId || hq.entityId, code: body.code, legalName: body.legalName, kind: body.kind, country: body.country, baseCurrency: body.currency, zone: body.zone, registrationRef: body.registrationRef || null, state: "DRAFT", validFrom: hq.now }, { reason: "Approved company record" });
    await hq.db.hqPolicyEpoch.create({ data: { scopeType: "ENTITY", scopeId: row.id } });
    await require("../seed").seedEntity(hq.db, { entityId: row.id, now: hq.now, actorId: hq.me });
    return { type: "ENTITY", id: row.id, created: true, extra: { state: "DRAFT", note: "Foundation setup is required before people or money can use this company" } };
  } });
op("GET", "/entities/{id}", "entity.read", { summary: "Read one company", resource: "ENTITY", query: { asOf: t.time.optional() }, run: (hq, { query }, row) => hq.asOf("ENTITY", row.id, query.asOf) });
op("PATCH", "/entities/{id}", "entity.edit", { mfa: true, controlled: true, summary: "Propose a company revision", resource: "ENTITY", body: { legalName: t.name.optional(), zone: t.zone.optional(), currency: t.currency.optional(), effectiveAt: t.time, reason: t.reason }, effectiveAt: ({ body }) => body.effectiveAt,
  async check(_hq, { body }) { if (!body.legalName && !body.zone && !body.currency) throw hqError("INVALID_INPUT", "Change at least one field", { field: "legalName" }); },
  async run(hq, { body }, row) {
    // History for the earlier name, zone and currency stays readable by date.
    await hq.save("ENTITY", row, { legalName: body.legalName, zone: body.zone, baseCurrency: body.currency }, { validFrom: body.effectiveAt, reason: body.reason });
    await bumpEpoch(hq.db, { entityId: row.id });
    return { type: "ENTITY", id: row.id };
  } });

// --- Ownership -------------------------------------------------------------------
op("GET", "/ownerships", "ownership.read", { summary: "Recorded interests", list: true, query: { entityId: t.id, asOf: t.time.optional() },
  async run(hq, { query }) {
    await hq.load("ENTITY", query.entityId);
    return hq.list("OWNERSHIP", { query, where: { ownedEntityId: query.entityId, ...(query.asOf ? liveAt(query.asOf) : {}) } });
  } });

// Walks the active ownership graph for a cycle through the proposed edge.
async function wouldCycle(hq, holder, owned) {
  const rows = await hq.db.$queryRawUnsafe(`WITH RECURSIVE down(id) AS (
      SELECT $2::uuid UNION SELECT o."owned_entity_id" FROM "hq_ownerships" o JOIN down d ON o."holder_entity_id" = d.id WHERE o."state" = 'ACTIVE' AND (o."valid_to" IS NULL OR o."valid_to" > $3)
    ) SELECT 1 AS hit FROM down WHERE id = $1::uuid LIMIT 1`, holder, owned, hq.now);
  return rows.length > 0;
}
const holderRef = z.union([z.strictObject({ entityId: t.id }), z.strictObject({ party: t.reference })]);
op("POST", "/ownerships", "ownership.change", { mfa: true, controlled: true, summary: "Propose an interest change", body: { holderRef, ownedEntityId: t.id, percentage: t.percent, class: t.label(60), term: t.term, evidenceIds: t.ids.min(1), interestType: t.label(60).optional() }, effectiveAt: ({ body }) => body.term.startsAt,
  async check(hq, { body }) {
    hq.require("ownership.change", { type: "OWNERSHIP" });
    const groupId = await groupOf(hq);
    for (const id of [body.ownedEntityId, body.holderRef.entityId].filter(Boolean)) if (!(await hq.db.hqEntity.findFirst({ where: { id, groupId } }))) throw hqError("INVALID_SCOPE", "That company is not in this group", { field: "ownedEntityId" });
    if (body.holderRef.entityId === body.ownedEntityId) throw hqError("INVALID_SCOPE", "A company cannot own itself", { field: "holderRef" });
    if (!hq.approved) await approvals.requireClean(hq, body.evidenceIds);
  },
  async run(hq, { body }) {
    const groupId = await groupOf(hq);
    await hq.lockEntity("ownership", groupId);
    if (body.holderRef.entityId && await wouldCycle(hq, body.holderRef.entityId, body.ownedEntityId)) throw hqError("INVALID_SCOPE", "This would create a circular interest", { field: "holderRef" });
    const sum = await hq.db.hqOwnership.aggregate({ _sum: { percentage: true }, where: { ownedEntityId: body.ownedEntityId, capitalClass: body.class, state: "ACTIVE", ...(body.term.endsAt ? { validFrom: { lt: body.term.endsAt } } : {}), OR: [{ validTo: null }, { validTo: { gt: body.term.startsAt } }] } });
    if (new Decimal(sum._sum.percentage || 0).plus(body.percentage).gt(100)) throw hqError("CONFLICTING_TERM", "Recorded interests for this class would exceed 100 percent", { field: "percentage" });
    const row = await hq.create("OWNERSHIP", { ownedEntityId: body.ownedEntityId, holderEntityId: body.holderRef.entityId || null, partyRef: body.holderRef.party || null, interestType: body.interestType || "EQUITY", capitalClass: body.class, percentage: body.percentage, validFrom: body.term.startsAt, validTo: body.term.endsAt || null, evidenceId: body.evidenceIds[0], requestVersionId: hq.approved?.requestVersionId || null });
    return { type: "OWNERSHIP", id: row.id, created: true };
  } });

// --- Sites -------------------------------------------------------------------------
const SITE_LEVEL = { REGION: 0, COUNTRY: 1, OFFICE: 2, BRANCH: 2, SITE: 3 };
op("GET", "/sites", "site.read", { summary: "Site hierarchy", list: true, query: { parentId: t.id.optional(), kind: z.enum(Object.keys(SITE_LEVEL)).optional(), asOf: t.time.optional() },
  run: (hq, { query }) => hq.list("SITE", { query, asOf: query.asOf, where: { ...(query.parentId ? { parentSiteId: query.parentId } : {}), ...(query.kind ? { kind: query.kind } : {}) } }) });
op("POST", "/sites", "site.manage", { summary: "Draft a site", body: { parentId: t.id.optional(), kind: z.enum(Object.keys(SITE_LEVEL)), code: t.code, name: t.name, geography: t.label(120), zone: t.zone, ownerId: t.id },
  async run(hq, { body }) {
    hq.require("site.manage", { type: "SITE", siteId: body.parentId, id: body.parentId });
    await hq.member(body.ownerId, { field: "ownerId" });
    if (body.parentId) {
      const parent = await hq.must("SITE", body.parentId, { where: { state: { not: "CLOSED" } }, field: "parentId" });
      if (SITE_LEVEL[parent.kind] >= SITE_LEVEL[body.kind]) throw hqError("INVALID_SCOPE", "A site must sit under a larger area", { field: "parentId" });
    }
    const row = await hq.create("SITE", { parentSiteId: body.parentId || null, kind: body.kind, code: body.code, label: body.name, geography: body.geography, zone: body.zone, responsibleId: body.ownerId, validFrom: hq.now });
    return { type: "SITE", id: row.id, created: true };
  } });
op("PATCH", "/sites/{id}", "site.manage", { summary: "Revise a site", resource: "SITE", body: { name: t.name.optional(), ownerId: t.id.optional(), addressRef: t.reference.optional(), term: t.term.optional(), reason: t.reason },
  async run(hq, { body }, row) {
    if (row.state === "CLOSED") throw hqError("INVALID_TRANSITION");
    if (body.ownerId) await hq.member(body.ownerId, { field: "ownerId" });
    const closing = body.term?.endsAt && body.term.endsAt <= hq.now;
    if (closing && await hq.db.hqSite.findFirst({ where: { parentSiteId: row.id, state: { not: "CLOSED" } } })) throw hqError("INVALID_TRANSITION", "Close or move the sites below it first");
    await hq.save("SITE", row, { label: body.name, responsibleId: body.ownerId, addressRef: body.addressRef, ...(body.term ? { validFrom: body.term.startsAt, validTo: body.term.endsAt || null, state: closing ? "CLOSED" : body.term.startsAt <= hq.now ? "ACTIVE" : row.state } : {}) }, { reason: body.reason });
    return { type: "SITE", id: row.id };
  } });

// --- Product register -----------------------------------------------------------------
op("GET", "/businesses", "business.read", { summary: "Businesses, brands and products", list: true, query: { kind: z.enum(["BUSINESS", "BRAND", "PRODUCT"]).optional(), environment: t.environment.optional(), status: z.enum(["INACTIVE", "REGISTERED", "READ_ONLY", "AVAILABLE", "RETIRED"]).optional() },
  run: (hq, { query }) => hq.list("BUSINESS", { query, where: { ...(query.kind ? { kind: query.kind } : {}), ...(query.environment ? { environment: query.environment } : {}), ...(query.status ? { availability: query.status } : {}) }, map: (row) => ({ capability: { confirmed: Boolean(row.verifiedAt), status: row.capabilityStatus || "NOT_VERIFIED" } }) }) });
op("POST", "/businesses", "business.manage", { mfa: true, controlled: true, summary: "Register a business, brand or product", body: { kind: z.enum(["BUSINESS", "BRAND", "PRODUCT"]), key: t.slug, name: t.name, ownerId: t.id, parentId: t.id.optional(), environment: t.environment },
  async check(hq, { body }) {
    hq.require("business.manage", { type: "BUSINESS", environment: body.environment });
    await hq.member(body.ownerId, { field: "ownerId" });
    if (body.parentId) {
      const parent = await hq.must("BUSINESS", body.parentId, { where: { environment: body.environment }, field: "parentId" });
      if (parent.kind === "PRODUCT" || (body.kind === "BUSINESS")) throw hqError("INVALID_SCOPE", "That parent cannot contain this kind", { field: "parentId" });
    }
    if (await hq.db.hqBusinessRef.findFirst({ where: { entityId: hq.entityId, kind: body.kind, externalKey: body.key, environment: body.environment } })) throw hqError("CONFLICTING_TERM", "This key is already registered in that environment", { field: "key" });
  },
  async run(hq, { body }) {
    // Registration never activates a product and never touches its source database.
    const row = await hq.create("BUSINESS", { kind: body.kind, externalKey: body.key, name: body.name, accountableId: body.ownerId, parentId: body.parentId || null, environment: body.environment, availability: "INACTIVE", requestVersionId: hq.approved?.requestVersionId || null });
    return { type: "BUSINESS", id: row.id, created: true };
  } });
op("PATCH", "/businesses/{id}", "business.manage", { mfa: true, controlled: true, summary: "Revise a registration", resource: "BUSINESS", body: { ownerId: t.id.optional(), label: t.name.optional(), availability: z.enum(["INACTIVE", "REGISTERED", "READ_ONLY", "AVAILABLE", "RETIRED"]).optional(), reason: t.reason },
  async check(hq, { body }, row) {
    if (row.availability === "RETIRED") throw hqError("INVALID_TRANSITION");
    if (body.ownerId) await hq.member(body.ownerId, { field: "ownerId" });
    if (["READ_ONLY", "AVAILABLE"].includes(body.availability) && !row.verifiedAt) throw hqError("ROUTE_UNAVAILABLE", "The product contract has not been verified in this environment");
  },
  async run(hq, { body }, row) {
    await hq.save("BUSINESS", row, { accountableId: body.ownerId, name: body.label, availability: body.availability }, { reason: body.reason });
    return { type: "BUSINESS", id: row.id };
  } });

// --- Corporate changes -------------------------------------------------------------------
const CHANGE_KINDS = ["NEW_BUSINESS", "PURCHASE", "MERGER", "SPLIT", "MOVE", "CLOSURE", "OWNERSHIP", "DEPARTMENT_STATE"];
const AREAS = ["PEOPLE", "WORK", "RECORDS", "ACCESS", "FINANCE", "PRODUCTS"];
const successorMap = z.array(z.strictObject({ from: t.ref, to: t.ref.optional(), note: t.text(300).optional() })).max(50);

async function changeTarget(hq, change, side) {
  const type = change[`${side}Type`];
  return type ? hq.raw(type, change[`${side}Id`]) : null;
}
// Local facts are counted now; anything HQ cannot see must be attested.
async function localImpact(hq, change) {
  const target = { type: change.targetType || change.sourceType, id: change.targetId || change.sourceId };
  const scope = target.type === "DEPARTMENT" ? { departmentId: target.id } : {};
  const db = hq.db;
  const e = { entityId: target.type === "ENTITY" ? target.id : hq.entityId };
  const [appointments, work, requests, records, grants, reservations, products, units, offers, schedules, obligations] = await Promise.all([
    db.hqAppointment.count({ where: { ...e, state: { in: ["ACTIVE", "SCHEDULED"] }, ...(scope.departmentId ? { officeRef: scope } : {}) } }),
    db.hqWorkItem.count({ where: { ...e, ...scope, state: { notIn: ["COMPLETED", "CANCELLED"] } } }),
    db.hqRequest.count({ where: { ...e, family: { not: "CONTROLLED_CHANGE" }, ...(scope.departmentId ? { destinationDepartmentId: scope.departmentId } : {}), status: { notIn: ["DRAFT", "CLOSED", "WITHDRAWN", "CANCELLED", "REJECTED", "SUCCEEDED"] } } }),
    scope.departmentId ? 0 : db.hqRecord.count({ where: { ...e, state: { not: "ARCHIVED" } } }),
    db.hqGrant.count({ where: { ...e, revokedAt: null, ...(scope.departmentId ? { scopeRef: scope } : {}) } }),
    scope.departmentId ? 0 : db.hqReservation.count({ where: { ...e, state: "RESERVED" } }),
    scope.departmentId ? 0 : db.hqBusinessRef.count({ where: { ...e, availability: { not: "RETIRED" } } }),
    scope.departmentId ? db.hqUnit.count({ where: { ...e, ...scope, status: "ACTIVE" } }) : 0,
    scope.departmentId ? db.hqServiceOffer.count({ where: { ...e, ...scope, status: "PUBLISHED" } }) : 0,
    db.hqSchedule.count({ where: { ...e, ...scope, state: "ACTIVE" } }),
    db.hqObligation.count({ where: { status: { notIn: ["ACCEPTED", "CLOSED"] }, OR: [{ subjectType: target.type || "", subjectId: target.id || undefined }, ...(target.type === "ENTITY" ? [{ entityId: target.id }] : [])] } }),
  ]);
  return { PEOPLE: { activeAppointments: appointments, activeUnits: units }, WORK: { openWork: work, openRequests: requests, activeSchedules: schedules, publishedServices: offers }, RECORDS: { liveRecords: records, openObligations: obligations }, ACCESS: { activeGrants: grants }, FINANCE: { openReservations: reservations }, PRODUCTS: { registered: products } };
}
const impactDigest = (change, impact) => digest({ kind: change.kind, source: [change.sourceType, change.sourceId, change.sourceVersion], target: [change.targetType, change.targetId, change.targetVersion], effectiveAt: change.effectiveAt, successorMap: change.successorMap, areas: impact.areas.map((a) => [a.area, a.status, a.counts]) });

op("POST", "/changes", "change.create", { summary: "Draft a corporate change", body: { kind: z.enum(CHANGE_KINDS), sourceRef: t.ref.optional(), targetRef: t.ref.optional(), effectiveAt: t.time, reason: t.reason, successorMap },
  async run(hq, { body }) {
    const source = body.sourceRef && await hq.ref(body.sourceRef, { types: ["ENTITY", "DEPARTMENT", "SITE", "BUSINESS"] });
    const target = body.targetRef && await hq.ref(body.targetRef, { types: ["ENTITY", "DEPARTMENT", "SITE", "BUSINESS"] });
    hq.require("change.create", { type: "CHANGE", departmentId: [body.targetRef, body.sourceRef].find((r) => r?.type === "DEPARTMENT")?.id });
    if (!source && !target) throw hqError("INVALID_INPUT", "Name what changes", { field: "targetRef" });
    if (body.effectiveAt <= hq.now) throw hqError("INVALID_INPUT", "Use a future effective time", { field: "effectiveAt" });
    for (const m of body.successorMap) { await hq.ref(m.from); if (m.to) await hq.ref(m.to); }
    const row = await hq.create("CHANGE", { kind: body.kind, sourceType: body.sourceRef?.type || null, sourceId: source?.id || null, sourceVersion: source?.version || null, targetType: body.targetRef?.type || null, targetId: target?.id || null, targetVersion: target?.version || null, effectiveAt: body.effectiveAt, reason: body.reason, successorMap: plain(body.successorMap), proposerId: hq.me });
    return { type: "CHANGE", id: row.id, created: true };
  } });
op("GET", "/changes", "change.read", { summary: "Change proposals", list: true, query: { status: t.label(30).optional(), kind: z.enum(CHANGE_KINDS).optional(), dueBefore: t.time.optional() },
  run: (hq, { query }) => hq.list("CHANGE", { query, where: { ...(query.status ? { state: query.status } : {}), ...(query.kind ? { kind: query.kind } : {}), ...(query.dueBefore ? { effectiveAt: { lt: query.dueBefore } } : {}) } }) });
op("GET", "/changes/{id}", "change.read", { summary: "Diff, impact and decisions", resource: "CHANGE",
  async run(hq, _input, row) {
    const data = await hq.present("CHANGE", row);
    const decisions = row.requestVersionId ? await hq.db.hqDecision.findMany({ where: { requestVersionId: row.requestVersionId }, select: { stage: true, decision: true, recordedAt: true } }) : [];
    const outstanding = (row.impact?.areas || []).flatMap((a) => (a.status === "UNKNOWN" ? [`${a.area}_ASSESSMENT`] : []));
    if (!row.impact) outstanding.push("IMPACT_ASSESSMENT");
    return { ...data, decisions: plain(decisions), outstanding };
  } });
op("POST", "/changes/{id}/impact", "change.assess", { summary: "Record a six-area impact assessment", resource: "CHANGE", body: { evidenceIds: t.ids, externalAssessments: z.array(z.strictObject({ area: z.enum(AREAS), status: z.enum(["CLEAR", "MITIGATED", "UNKNOWN"]), note: t.text(500).optional() })).max(6) },
  async run(hq, { body }, row) {
    if (!["DRAFT", "ASSESSED", "REVIEW_REQUIRED"].includes(row.state)) throw hqError("INVALID_TRANSITION");
    await approvals.requireClean(hq, body.evidenceIds);
    const local = await localImpact(hq, row);
    const areas = AREAS.map((area) => { const a = body.externalAssessments.find((x) => x.area === area); return { area, counts: local[area], status: a?.status || "UNKNOWN", note: a?.note || null }; });
    const source = await changeTarget(hq, row, "source");
    const target = await changeTarget(hq, row, "target");
    const next = { ...row, sourceVersion: source?.version || null, targetVersion: target?.version || null };
    const impact = { areas, evidenceIds: body.evidenceIds, assessedBy: hq.me, assessedAt: hq.now.toISOString() };
    await hq.save("CHANGE", row, { impact, impactVersion: row.impactVersion + 1, impactDigest: impactDigest(next, impact), sourceVersion: next.sourceVersion, targetVersion: next.targetVersion, state: "ASSESSED", requestId: null, requestVersionId: null });
    return { type: "CHANGE", id: row.id };
  } });

// Same versions and successors, and nothing newly open since the assessment.
async function impactCurrent(hq, row) {
  const local = await localImpact(hq, row);
  const source = await changeTarget(hq, row, "source");
  const target = await changeTarget(hq, row, "target");
  const now = { ...row, sourceVersion: source?.version || null, targetVersion: target?.version || null };
  if (impactDigest(now, row.impact) !== row.impactDigest) return false;
  return row.impact.areas.every((a) => Object.entries(local[a.area]).every(([k, n]) => n <= (a.counts[k] || 0)));
}
async function controlledType(hq, key = "CONTROLLED_CHANGE") {
  const type = await hq.db.hqRequestType.findFirst({ where: { entityId: hq.entityId, key, status: "PUBLISHED" }, include: { policyRef: true }, orderBy: { revision: "desc" } });
  if (!type || type.policyRef.status !== "PUBLISHED") throw hqError("ROUTE_UNAVAILABLE");
  return type;
}
// Opens review of a stored draft (change, plan, record) rather than a command.
async function reviewDraft(hq, { type, row, action, template: key, settles, departmentId = null, fields = {}, purpose, evidenceRefs = [], classification }) {
  const template = await controlledType(hq, key);
  const request = await hq.create("REQUEST", { typeVersionId: template.id, family: "CONTROLLED_CHANGE", requesterId: hq.me, assignmentId: hq.actor.assignment?.id || null, departmentId, destinationDepartmentId: departmentId, destinationScope: { entityId: hq.entityId, environment: hq.deps.environment, purpose: action, departmentId: departmentId || undefined, classification }, purpose: purpose.slice(0, 1000) });
  return approvals.submitVersion(hq, { request, payload: { fields: { action, settles, targetRef: { type, id: row.id, version: row.version + 1 }, ...fields } }, evidenceRefs, policy: template.policyRef, target: { type, id: row.id, version: row.version + 1 }, controlledAction: action });
}
op("POST", "/changes/{id}/submit", "change.submit", { mfa: true, summary: "Submit an assessed change", resource: "CHANGE",
  async onSettle(hq, { outcome, targetId }) {
    const row = await hq.raw("CHANGE", targetId);
    if (row?.state === "IN_REVIEW" && outcome !== "APPROVED") await hq.save("CHANGE", row, { state: outcome === "REJECTED" ? "REJECTED" : "ASSESSED" });
  }, body: { impactVersion: t.int(1, 1e6), requestedDate: t.time },
  async run(hq, { body }, row) {
    if (row.state !== "ASSESSED" || row.impactVersion !== body.impactVersion) throw hqError("INVALID_TRANSITION", "Submit the latest impact assessment");
    if (row.impact.areas.some((a) => a.status === "UNKNOWN")) throw hqError("INCOMPLETE_EVIDENCE", "Every impact area must be assessed before review", { field: "impactVersion" });
    if (body.requestedDate < row.effectiveAt) throw hqError("INVALID_INPUT", "The requested date cannot precede the effective date", { field: "requestedDate" });
    if (!(await impactCurrent(hq, row))) {
      await hq.save("CHANGE", row, { state: "REVIEW_REQUIRED" });
      return { type: "CHANGE", id: row.id, extra: { submitted: false, reason: "IMPACT_CHANGED" } };
    }
    await requireNothingOwed(hq, row);
    const departmentId = row.targetType === "DEPARTMENT" ? row.targetId : row.sourceType === "DEPARTMENT" ? row.sourceId : null;
    const { request, version } = await reviewDraft(hq, { type: "CHANGE", row, action: "change.apply", settles: "POST /changes/{id}/submit", departmentId, purpose: row.reason, evidenceRefs: row.impact.evidenceIds, fields: { kind: row.kind, impactVersion: row.impactVersion, impactDigest: row.impactDigest, effectiveAt: row.effectiveAt.toISOString(), requestedDate: body.requestedDate.toISOString() } });
    await hq.save("CHANGE", row, { state: "IN_REVIEW", requestId: request.id, requestVersionId: version.id });
    return { type: "CHANGE", id: row.id, extra: { requestId: request.id, requestVersionId: version.id } };
  } });

// A closure may not leave anything owed behind. Counted again when applied.
async function requireNothingOwed(hq, row) {
  if (row.kind !== "CLOSURE") return;
  const local = await localImpact(hq, row);
  const owed = { openObligations: local.RECORDS.openObligations, ...(row.targetType === "ENTITY" ? { openWork: local.WORK.openWork, openRequests: local.WORK.openRequests, openReservations: local.FINANCE.openReservations } : {}) };
  const open = Object.entries(owed).filter(([, n]) => n > 0);
  if (open.length) throw hqError("INVALID_TRANSITION", `Settle what is still open before closing: ${open.map(([k, n]) => `${k} ${n}`).join(", ")}`);
}

const APPLY = {
  async DEPARTMENT_STATE() {}, // consumed by POST /departments/{id}/state
  async CLOSURE(hq, row) {
    await requireNothingOwed(hq, row);
    if (row.targetType === "ENTITY") {
      const entity = await hq.raw("ENTITY", row.targetId);
      if (entity.kind === "GROUP") throw hqError("SCOPE_DENIED", "The group company cannot be closed here");
      if (await hq.db.hqEntityMember.count({ where: { entityId: entity.id, state: { in: ["ACTIVE", "PENDING"] } } })) throw hqError("INVALID_TRANSITION", "Transfer every member before closing this company");
      await hq.save("ENTITY", entity, { state: "CLOSED", validTo: hq.now, changeId: row.id }, { changeId: row.id, reason: row.reason });
      await bumpEpoch(hq.db, { entityId: entity.id });
    } else if (row.targetType === "SITE") await hq.save("SITE", await hq.raw("SITE", row.targetId), { state: "CLOSED", validTo: hq.now }, { changeId: row.id, reason: row.reason });
    else if (row.targetType === "BUSINESS") await hq.save("BUSINESS", await hq.raw("BUSINESS", row.targetId), { availability: "RETIRED" }, { changeId: row.id, reason: row.reason });
  },
  async MOVE(hq, row) {
    if (row.sourceType === "ENTITY" && row.targetType === "ENTITY") {
      const moving = await hq.raw("ENTITY", row.sourceId);
      for (let id = row.targetId; id;) { if (id === moving.id) throw hqError("INVALID_SCOPE", "This would create a circular structure"); id = (await hq.db.hqEntity.findUnique({ where: { id } })).parentId; }
      await hq.save("ENTITY", moving, { parentId: row.targetId, changeId: row.id }, { changeId: row.id, reason: row.reason });
    } else if (row.sourceType === "DEPARTMENT" && row.targetType === "DEPARTMENT") {
      await require("../directory/graph").assertNoCycle(hq, "DEPARTMENT", row.sourceId, row.targetId);
      await hq.save("DEPARTMENT", await hq.raw("DEPARTMENT", row.sourceId), { parentId: row.targetId }, { changeId: row.id, reason: row.reason });
    } else if (row.sourceType === "BUSINESS" && row.targetType === "BUSINESS") await hq.save("BUSINESS", await hq.raw("BUSINESS", row.sourceId), { parentId: row.targetId }, { changeId: row.id, reason: row.reason });
  },
};
// Purchase, merger, split, new business and ownership record the governed
// decision and successor map; the structural rows use their own commands.
op("POST", "/changes/{id}/apply", "change.apply", { mfa: true, summary: "Apply or schedule an approved change", resource: "CHANGE", body: { requestVersionId: t.id },
  async run(hq, { body }, row) {
    if (!["IN_REVIEW", "SCHEDULED"].includes(row.state) || row.requestVersionId !== body.requestVersionId) throw hqError("INVALID_TRANSITION", "Only the approved version can be applied");
    await hq.lockEntity("graph");
    if (row.state === "IN_REVIEW") {
      await approvals.consumeApproval(hq, body.requestVersionId, { row });
      if (!(await impactCurrent(hq, row))) {
        await hq.save("CHANGE", row, { state: "REVIEW_REQUIRED" });
        return { type: "CHANGE", id: row.id, extra: { applied: false, reason: "IMPACT_CHANGED" } };
      }
      if (row.effectiveAt > hq.now) {
        const accepted = await hq.accept("CORPORATE_CHANGE", { type: "CHANGE", id: row.id, effectRef: `change:${row.id}:${row.impactVersion}`, event: "change.scheduled", payload: { changeId: row.id }, nextAt: row.effectiveAt });
        await hq.save("CHANGE", row, { state: "SCHEDULED", operationId: accepted.operationId });
        return { type: "CHANGE", id: row.id, http: 202, extra: accepted };
      }
    } else if (!hq.system) throw hqError("INVALID_TRANSITION", "This change is already scheduled");
    return applyChange(hq, row);
  } });
async function applyChange(hq, row) {
  if (!(await impactCurrent(hq, row))) {
    await hq.save("CHANGE", row, { state: "REVIEW_REQUIRED" });
    return { type: "CHANGE", id: row.id, extra: { applied: false, reason: "IMPACT_CHANGED" } };
  }
  if (APPLY[row.kind]) await APPLY[row.kind](hq, row);
  const next = await hq.save("CHANGE", row, { state: "APPLIED", appliedAt: hq.now });
  hq.emit("change.applied", { aggregateType: "CHANGE", aggregateId: row.id, aggregateVersion: next.version, payload: { kind: row.kind } });
  return { type: "CHANGE", id: row.id, extra: { applied: true } };
}

op("GET", "/history", "history.read", { summary: "Effective versions of one item", list: true, query: { targetType: z.string().regex(/^[A-Z][A-Z_]{1,31}$/), targetId: t.id, at: t.time.optional() },
  async run(hq, { query }) {
    if (!resources.has(query.targetType) || !resources.get(query.targetType).history) throw notFound();
    if (query.at) return { items: [await hq.asOf(query.targetType, query.targetId, query.at)], meta: { asOf: query.at.toISOString(), coverage: "COMPLETE", nextCursor: null } };
    const row = await hq.load(query.targetType, query.targetId);
    const limit = query.limit || 25;
    const binding = { actor: hq.actor, route: hq.op.id, filters: { type: query.targetType, id: query.targetId }, sort: "revision" };
    const now = { now: hq.now.getTime(), env: hq.deps.env };
    const from = query.cursor ? decodeCursor(binding, query.cursor, now)[0] : null;
    const limits = hq.policy.match(resources.get(query.targetType).readAction, resources.get(query.targetType).dims, row)?.fields || [];
    const rows = await hq.db.hqRevision.findMany({ where: { entityId: hq.entityId, resourceType: query.targetType, resourceId: query.targetId, ...(from ? { revision: { lt: from } } : {}) }, orderBy: { revision: "desc" }, take: limit + 1 });
    const items = rows.slice(0, limit).map((r, i) => {
      const before = rows[i + 1]?.snapshot || {};
      const changed = Object.keys(r.snapshot).filter((k) => !["updatedAt", "version"].includes(k) && JSON.stringify(r.snapshot[k]) !== JSON.stringify(before[k]) && (!limits.length || limits.includes(k)));
      return { revision: r.revision, validFrom: r.validFrom.toISOString(), recordedAt: r.recordedAt.toISOString(), reason: r.reason, changeId: r.changeId, changes: rows[i + 1] ? Object.fromEntries(changed.map((k) => [k, { from: before[k] ?? null, to: r.snapshot[k] ?? null }])) : {} };
    });
    return { items, meta: { asOf: hq.now.toISOString(), coverage: "COMPLETE", nextCursor: rows.length > limit ? encodeCursor(binding, [items.at(-1).revision], now) : null } };
  } });

// --- Obligations --------------------------------------------------------------------------
op("GET", "/obligations", "obligation.read", { summary: "Filing, permit, insurance and contract dates", list: true, query: { dueBefore: t.time.optional(), ownerId: t.id.optional(), status: z.enum(["OPEN", "SUBMITTED", "ACCEPTED", "REJECTED", "CLOSED"]).optional() },
  run: (hq, { query }) => hq.list("OBLIGATION", { query, sort: { field: "dueAt", dir: "asc" }, where: { ...(query.dueBefore ? { dueAt: { lt: query.dueBefore } } : {}), ...(query.ownerId ? { ownerId: query.ownerId } : {}), ...(query.status ? { status: query.status } : {}) }, map: (row) => ({ overdue: ["OPEN", "REJECTED"].includes(row.status) && row.dueAt < hq.now, noticeDue: row.status === "OPEN" && row.noticeAt <= hq.now }) }) });
op("POST", "/obligations", "obligation.manage", { summary: "Track an obligation", body: { subjectRef: t.ref, kind: z.enum(["FILING", "PERMIT", "INSURANCE", "CONTRACT", "LICENCE", "OTHER"]), ownerId: t.id, dueAt: t.time, noticeAt: t.time, recurrence: z.strictObject({ months: t.int(1, 120) }).optional() },
  async run(hq, { body }) {
    hq.require("obligation.manage", { type: "OBLIGATION", ownerId: body.ownerId });
    const subject = await hq.ref(body.subjectRef, { types: ["ENTITY", "RECORD", "SITE", "BUSINESS", "DEPARTMENT"] });
    await hq.member(body.ownerId, { field: "ownerId" });
    if (body.noticeAt > body.dueAt) throw hqError("INVALID_INPUT", "Notice must come before the due date", { field: "noticeAt" });
    if (await hq.db.hqObligation.findFirst({ where: { entityId: hq.entityId, subjectType: body.subjectRef.type, subjectId: subject.id, kind: body.kind, status: { not: "CLOSED" } } })) throw hqError("CONFLICTING_TERM", "This obligation is already tracked");
    const last = await hq.db.hqObligation.findFirst({ where: { entityId: hq.entityId, subjectType: body.subjectRef.type, subjectId: subject.id, kind: body.kind }, orderBy: { occurrence: "desc" } });
    const row = await hq.create("OBLIGATION", { subjectType: body.subjectRef.type, subjectId: subject.id, kind: body.kind, ownerId: body.ownerId, dueAt: body.dueAt, noticeAt: body.noticeAt, recurrenceMonths: body.recurrence?.months || null, occurrence: (last?.occurrence || 0) + 1 });
    await hq.create("OBLIGATION_EVENT", { obligationId: row.id, event: "CREATE", occurrence: row.occurrence, evidenceIds: [] });
    hq.emit("obligation.changed", { aggregateType: "OBLIGATION", aggregateId: row.id, payload: { recipients: [body.ownerId], title: "An obligation was assigned to you", resource: { type: "OBLIGATION", id: row.id } } });
    return { type: "OBLIGATION", id: row.id, created: true };
  } });
const addMonths = (date, n) => { const d = new Date(date); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d; };
op("POST", "/obligations/{id}/events", "obligation.manage", { summary: "Record an obligation event", resource: "OBLIGATION", body: { event: z.enum(["SUBMIT", "ACCEPT", "REJECT", "RENEW", "REASSIGN"]), evidenceIds: t.ids, reason: t.reason, nextDueAt: t.time.optional(), ownerId: t.id.optional() },
  async run(hq, { body }, row) {
    const from = { SUBMIT: ["OPEN", "REJECTED"], ACCEPT: ["SUBMITTED"], REJECT: ["SUBMITTED"], RENEW: ["ACCEPTED"], REASSIGN: ["OPEN", "SUBMITTED", "REJECTED"] }[body.event];
    if (!from.includes(row.status)) throw hqError("INVALID_TRANSITION");
    await approvals.requireClean(hq, body.evidenceIds);
    if (["SUBMIT", "ACCEPT", "RENEW"].includes(body.event) && !body.evidenceIds.length) throw hqError("INCOMPLETE_EVIDENCE", "Attach the filing or receipt", { field: "evidenceIds" });
    let next = null;
    if (body.event === "REASSIGN") {
      if (!body.ownerId) throw hqError("INVALID_INPUT", "Name the new owner", { field: "ownerId" });
      await hq.member(body.ownerId, { field: "ownerId" });
      await hq.save("OBLIGATION", row, { ownerId: body.ownerId });
    } else if (body.event === "RENEW") {
      const dueAt = body.nextDueAt || (row.recurrenceMonths && addMonths(row.dueAt, row.recurrenceMonths));
      if (!dueAt || dueAt <= row.dueAt) throw hqError("INVALID_INPUT", "Give the next due date", { field: "nextDueAt" });
      await hq.save("OBLIGATION", row, { status: "CLOSED", lastOccurrenceAt: hq.now });
      next = await hq.create("OBLIGATION", { subjectType: row.subjectType, subjectId: row.subjectId, kind: row.kind, ownerId: row.ownerId, dueAt, noticeAt: new Date(dueAt - (row.dueAt - row.noticeAt)), recurrenceMonths: row.recurrenceMonths, occurrence: row.occurrence + 1, previousId: row.id });
    } else await hq.save("OBLIGATION", row, { status: { SUBMIT: "SUBMITTED", ACCEPT: "ACCEPTED", REJECT: "REJECTED" }[body.event], evidenceId: body.evidenceIds[0] });
    await hq.create("OBLIGATION_EVENT", { obligationId: row.id, event: body.event, occurrence: row.occurrence, reason: body.reason, evidenceIds: body.evidenceIds, fromOwnerId: body.event === "REASSIGN" ? row.ownerId : null, toOwnerId: body.ownerId || null });
    hq.emit("obligation.changed", { aggregateType: "OBLIGATION", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { recipients: [body.ownerId || row.ownerId], title: "An obligation was updated", resource: { type: "OBLIGATION", id: row.id } } });
    return { type: "OBLIGATION", id: row.id, extra: { nextOccurrenceId: next?.id || null } };
  } });

module.exports = { reviewDraft, applyChange, impactCurrent, liveAt };
