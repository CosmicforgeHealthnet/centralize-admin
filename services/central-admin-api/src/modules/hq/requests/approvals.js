"use strict";

// Approval engine shared by every HQ domain: freezes an exact revision,
// routes it to eligible independent people, tallies distinct votes, reserves
// commitments and releases one unique execution. Approval is never execution.

const { hqError } = require("../../../shared/hq/request-errors");
const { digest, Decimal, plain } = require("../../../shared/hq/values");
const { loadAuthority, createPolicy } = require("../../../shared/auth/hq-policy");
const resources = require("../../../shared/hq/resources");
const registry = require("../registry");
const { addWorkingMinutes } = require("../calendar");
const { accountsOf, activeAppointments } = require("../people");

const OPEN = ["SUBMITTED", "IN_REVIEW", "BLOCKED"];
const statusUrl = (id) => `/api/v1/hq/requests/${id}`;

async function publishedPolicy(hq, { id, key }) {
  const where = { entityId: hq.entityId, status: "PUBLISHED", validFrom: { lte: hq.now }, OR: [{ validTo: null }, { validTo: { gt: hq.now } }] };
  const rows = await hq.db.hqApprovalPolicy.findMany({ where: { ...where, ...(key ? { key } : {}), ...(id ? { id } : {}) }, take: 2 });
  if (rows.length > 1) throw hqError("ROUTE_UNAVAILABLE", "More than one approval policy applies. An owner must resolve the overlap");
  return rows[0] || null;
}

const reviewTarget = (request) => ({
  type: "REQUEST", id: request.id, entityId: request.entityId, departmentId: request.destinationDepartmentId, destinationDepartmentId: request.destinationDepartmentId,
  unitId: request.destinationScope?.unitId || null, productId: request.destinationScope?.productId || null, siteId: request.destinationScope?.siteId || null,
  market: request.destinationScope?.market || null, classification: request.destinationScope?.classification || "INTERNAL", environment: request.destinationScope?.environment,
});
const targetDims = { type: "REQUEST", department: "departmentId", unit: "unitId", product: "productId", site: "siteId", market: "market", classification: "classification" };

// People whose own interest is in the decision, across linked accounts
// (identity is the person, so a second account changes nothing).
function interested(request, payload) {
  const f = payload?.fields || {};
  const input = f.input || {};
  return new Set([request.requesterId, request.beneficiaryId, f.subjectId, f.recipientId, f.travelerId, f.personId, ...(f.excludedPersonIds || []), input.recipientId, input.subjectId, input.delegateId, input.personId, input.sharerId, f.subjectPersonId].filter(Boolean));
}

async function personPolicy(hq, personId) {
  const [person, member, entity] = await Promise.all([
    hq.db.hqPerson.findUnique({ where: { id: personId } }),
    hq.db.hqEntityMember.findFirst({ where: { entityId: hq.entityId, personId, state: "ACTIVE", startAt: { lte: hq.now }, OR: [{ endAt: null }, { endAt: { gt: hq.now } }] } }),
    hq.db.hqEntity.findUnique({ where: { id: hq.entityId } }),
  ]);
  if (!person || person.status !== "ACTIVE" || !(await accountsOf(hq.db, personId)).length) return null;
  const authority = await loadAuthority(hq.db, { personId, entityId: hq.entityId, groupId: entity.groupId, anyAssignment: true, member: null, home: null, now: hq.now, environment: hq.deps.environment });
  // Without a current membership only a group-wide appointment still counts.
  if (!member && !authority.allow.some((p) => p.relation === "GROUP")) return null;
  return { person, member, policy: createPolicy(authority, { personId, now: hq.now }) };
}

// Your own authority and offices across every assignment, from what signing in
// already read, so a page of decisions needs no further lookups. For lists
// only: voting always reads current authority again.
async function reviewerOf(hq) {
  const { actor } = hq;
  const authority = await loadAuthority(hq.db, { personId: hq.me, entityId: hq.entityId, groupId: actor.groupId, anyAssignment: true, member: null, home: null, now: hq.now, environment: hq.deps.environment, sources: hq.policy.sources });
  const member = actor.member || authority.allow.some((p) => p.relation === "GROUP");
  return { found: member ? { policy: createPolicy(authority, { personId: hq.me, now: hq.now }) } : null, offices: new Set(actor.appointments.map((a) => a.officeId)) };
}

// Eligible = active, independent, and holding both the vote and the specific
// subject authority over this target (or the named office).
async function eligibility(hq, personId, { step, request, payload, used, reviewer }) {
  if (interested(request, payload).has(personId)) return { ok: false, code: "CONFLICT_OF_DUTY" };
  if (used?.source === "DELEGATION" && interested(request, payload).has(used.representedId)) return { ok: false, code: "CONFLICT_OF_DUTY" };
  const found = reviewer ? reviewer.found : await personPolicy(hq, personId);
  if (!found || found.policy.restricted) return { ok: false, code: "SCOPE_DENIED" };
  if (step.eligibleOfficeId) {
    const held = reviewer ? reviewer.offices.has(step.eligibleOfficeId) : (await activeAppointments(hq.db, { personId, officeId: step.eligibleOfficeId, at: hq.now })).length > 0;
    return held ? { ok: true, officeId: step.eligibleOfficeId } : { ok: false, code: "SCOPE_DENIED" };
  }
  const target = reviewTarget(request);
  const vote = found.policy.match("decision.vote", targetDims, target);
  const subject = vote && (!step.requiredAction || found.policy.match(step.requiredAction, targetDims, target));
  return vote && subject ? { ok: true, grantId: vote.grantId, appointmentId: vote.appointmentId } : { ok: false, code: "SCOPE_DENIED" };
}

async function candidates(hq, context, { limit = 20 } = {}) {
  const { step } = context;
  let ids;
  if (step.eligibleOfficeId) ids = (await activeAppointments(hq.db, { officeId: step.eligibleOfficeId, at: hq.now })).map((a) => a.personId);
  else {
    const entity = await hq.db.hqEntity.findUnique({ where: { id: hq.entityId }, select: { groupId: true } });
    const live = { personId: { not: null }, revokedAt: null, startsAt: { lte: hq.now }, OR: [{ expiresAt: null }, { expiresAt: { gt: hq.now } }], roleVersionRef: { roleActionRoleVersionIdList: { some: { actionKey: "decision.vote", effect: "ALLOW" } } } };
    ids = (await hq.db.hqGrant.findMany({ where: { AND: [live, { OR: [{ entityId: hq.entityId }, { entityRef: { groupId: entity.groupId }, scopeRef: { relation: "GROUP" } }] }] }, select: { personId: true }, orderBy: { startsAt: "asc" }, take: 500 })).map((g) => g.personId);
    const delegated = await hq.db.hqDelegation.findMany({ where: { entityId: hq.entityId, state: "ACTIVE", startAt: { lte: hq.now }, endAt: { gt: hq.now }, actionSubset: { has: "decision.vote" } }, select: { delegateId: true }, take: 200 });
    ids.push(...delegated.map((d) => d.delegateId));
  }
  const found = [];
  for (const id of new Set(ids)) {
    if ((await eligibility(hq, id, context)).ok) found.push(id);
    if (found.length >= limit) break;
  }
  return found;
}

async function freeze(hq, { request, payload, evidenceRefs, policy, target, controlledAction }) {
  const number = request.currentRevision + 1;
  const epoch = await hq.db.hqPolicyEpoch.findUnique({ where: { scopeType_scopeId: { scopeType: "ENTITY", scopeId: hq.entityId } } });
  const content = { entityId: hq.entityId, requestId: request.id, number, payload: plain(payload), evidenceRefs, target: target || null, policyId: policy.id, policyVersion: policy.revision };
  return hq.create("REQUEST_VERSION", {
    requestId: request.id, number, normalizedPayload: plain(payload), evidenceRefs, digest: digest(content), policyId: policy.id, policyVersion: policy.revision,
    targetType: target?.type || null, targetId: target?.id || null, targetRevision: target?.version || null, controlledAction: controlledAction || null, entityEpoch: epoch?.epoch ?? 1n,
  });
}

// Opens stage slots. Returns false (BLOCKED) when a mandatory stage has fewer
// independent eligible people than its quorum.
async function route(hq, { request, version, policy, payload }) {
  const calendar = policy.calendarId;
  let blocked = null;
  for (const spec of policy.steps) {
    const requiredAction = spec.requiredAction === "@controlled" ? version.controlledAction : spec.requiredAction;
    const probe = { requiredAction, eligibleOfficeId: spec.officeId || null };
    const people = await candidates(hq, { step: probe, request, payload }, { limit: Math.max(spec.slots + 1, spec.quorum + 1) });
    if (spec.mandatory && people.length < spec.quorum) blocked = blocked || `NO_ELIGIBLE_REVIEWER_STAGE_${spec.stage}`;
    const dueAt = await addWorkingMinutes(hq, calendar, hq.now, spec.dueMinutes);
    for (let slot = 1; slot <= spec.slots; slot += 1) {
      const step = await hq.create("STEP", {
        requestVersionId: version.id, requestId: request.id, departmentId: request.destinationDepartmentId, stage: spec.stage, slot, mandatory: spec.mandatory, quorum: spec.quorum,
        requiredAction, eligibleOfficeId: spec.officeId || null, assigneeId: people[slot - 1] || null, alternateId: people[spec.slots] || null, dueAt, state: "WAITING",
      });
      if (spec.stage === 1 && !blocked) await ready(hq, step, request);
    }
  }
  return blocked;
}

async function ready(hq, step, request) {
  await hq.save("STEP", step, { state: "READY" });
  hq.emit("step.ready", { aggregateType: "STEP", aggregateId: step.id, aggregateVersion: step.version + 1, payload: { stepId: step.id, requestId: request.id, recipients: [step.assigneeId].filter(Boolean), title: "A decision is waiting for you", resource: { type: "REQUEST", id: request.id } } });
}

async function submitVersion(hq, { request, payload, evidenceRefs = [], policy, target, controlledAction, title }) {
  const version = await freeze(hq, { request, payload, evidenceRefs, policy, target, controlledAction });
  await linkEvidence(hq, evidenceRefs, { type: "REQUEST", id: request.id, version: version.number, purpose: "REQUEST" });
  const blocked = await route(hq, { request, version, policy, payload });
  const next = await hq.save("REQUEST", request, { currentRevision: version.number, currentVersionId: version.id, status: blocked ? "BLOCKED" : "IN_REVIEW", blockedReason: blocked });
  hq.emit("request.submitted", { aggregateType: "REQUEST", aggregateId: request.id, aggregateVersion: next.version, payload: { requestId: request.id, recipients: [], title: title || "Request submitted", resource: { type: "REQUEST", id: request.id } } });
  return { request: next, version, blocked };
}

// A controlled change becomes an exact, independently reviewed request.
async function openControlled(hq, { op, input, row }) {
  const type = await hq.db.hqRequestType.findFirst({ where: { entityId: hq.entityId, key: "CONTROLLED_CHANGE", status: "PUBLISHED" }, orderBy: { revision: "desc" }, include: { policyRef: true } });
  if (!type || type.policyRef.status !== "PUBLISHED") throw hqError("ROUTE_UNAVAILABLE", "No approval policy is published for controlled changes");
  const scope = op.reviewScope ? await op.reviewScope(hq, input, row) : { departmentId: row?.departmentId || null };
  const fields = { action: op.action, operation: op.id, params: input.params, input: plain(input.body), ...(row ? { targetRef: { type: op.resource, id: row.id, version: row.version } } : {}), ...(scope.subjectId ? { subjectPersonId: scope.subjectId } : {}) };
  const request = await hq.create("REQUEST", {
    typeVersionId: type.id, family: "CONTROLLED_CHANGE", requesterId: hq.me, beneficiaryId: scope.subjectId && scope.subjectId !== hq.me ? scope.subjectId : null, assignmentId: hq.actor.assignment?.id || null,
    departmentId: scope.departmentId || null, destinationDepartmentId: scope.departmentId || null,
    destinationScope: { entityId: hq.entityId, environment: hq.deps.environment, purpose: op.action, departmentId: scope.departmentId || undefined, unitId: scope.unitId || undefined, classification: scope.classification || "INTERNAL" },
    purpose: (input.body?.reason || `${op.action} requested`).slice(0, 1000), status: "DRAFT",
  });
  const submitted = await submitVersion(hq, { request, payload: { fields }, policy: type.policyRef, target: fields.targetRef, controlledAction: op.action, title: "Controlled change submitted" });
  if (op.onOpen) await op.onOpen(hq, input, row, submitted);
  return { type: "REQUEST", id: request.id, http: 202, departmentId: scope.departmentId, extra: { requestId: request.id, requestVersionId: submitted.version.id, digest: submitted.version.digest, statusUrl: statusUrl(request.id) } };
}

// Reviewers must still be valid people when their approval is used.
async function revalidate(hq, { request, version }) {
  const policy = await hq.db.hqApprovalPolicy.findUnique({ where: { id: version.policyId } });
  if (policy.status !== "PUBLISHED" || policy.revision !== version.policyVersion) return "POLICY_CHANGED";
  const decisions = await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id, decision: "APPROVE" }, include: { stepRef: true } });
  for (const d of decisions) {
    const check = await eligibility(hq, d.personId, { step: d.stepRef, request, payload: version.normalizedPayload });
    if (!check.ok) return "REVIEWER_NO_LONGER_ELIGIBLE";
  }
  if (!decisions.length) return "NO_DECISIONS";
  return null;
}

// "…00Z" and "…00.000Z" are the same instant in a reviewed command.
const canonicalTimes = (v) => (typeof v === "string" ? (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v).toISOString() : v) : Array.isArray(v) ? v.map(canonicalTimes) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, canonicalTimes(x)])) : v);

// Uses one approved request version exactly once for a matching command.
async function consumeApproval(hq, approvalRef, { row, body, action = hq.op.action, omit = ["approvalRef", "decisionRef", "requestVersionId", "resolutionId", "reviewRef", "reason"] } = {}) {
  const version = approvalRef && await hq.db.hqRequestVersion.findFirst({ where: { id: approvalRef, entityId: hq.entityId } });
  if (!version) throw hqError("INCOMPLETE_EVIDENCE", "An approved decision for this exact change is required");
  await hq.db.$queryRawUnsafe(`SELECT 1 FROM "hq_requests" WHERE "id" = $1::uuid FOR UPDATE`, version.requestId);
  const request = await hq.db.hqRequest.findUnique({ where: { id: version.requestId } });
  const fields = version.normalizedPayload.fields || {};
  if (request.status !== "APPROVED" || request.currentVersionId !== version.id) throw hqError("INCOMPLETE_EVIDENCE", "The referenced decision is not an open approval");
  if (version.controlledAction !== action) throw hqError("INCOMPLETE_EVIDENCE", "The approval was given for a different action");
  if (row) {
    if (version.targetId !== row.id) throw hqError("INCOMPLETE_EVIDENCE", "The approval was given for a different item");
    if (version.targetRevision && version.targetRevision !== row.version && !fields.allowRevision) throw hqError("POLICY_CHANGED", "The item changed after it was approved");
  }
  if (body) {
    if (!fields.input) throw hqError("INCOMPLETE_EVIDENCE", "The approval must state the exact details it covers");
    const strip = (v) => canonicalTimes(Object.fromEntries(Object.entries(plain(v || {})).filter(([k]) => !omit.includes(k))));
    if (digest(strip(fields.input)) !== digest(strip(body))) throw hqError("INCOMPLETE_EVIDENCE", "The approval was given for different details");
  }
  const voters = await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id }, select: { personId: true } });
  if (voters.some((v) => v.personId === hq.me)) throw hqError("CONFLICT_OF_DUTY");
  const problem = await revalidate(hq, { request, version });
  if (problem) throw hqError("POLICY_CHANGED");
  await hq.create("EXECUTION", { requestVersionId: version.id, requestId: request.id, destinationKey: "HQ_CONTROLLED", handler: "HQ_CONTROLLED", effectRef: `${version.id}:HQ_CONTROLLED`, state: "SUCCEEDED", executorId: hq.me, departmentId: request.destinationDepartmentId, confirmedAt: hq.now, resultType: row ? hq.op.resource : null, resultId: row?.id || null });
  await hq.save("REQUEST", request, { status: "SUCCEEDED" });
  hq.emit("request.outcome", { aggregateType: "REQUEST", aggregateId: request.id, aggregateVersion: request.version + 1, payload: { requestId: request.id, recipients: [request.requesterId], title: "An approved change was applied", resource: { type: "REQUEST", id: request.id } } });
  return { request, version };
}

// Commitment gate: the lowest applicable mandate ceiling, with every open
// reservation in the same group and period counted under one lock.
async function reserve(hq, { request, version }) {
  const f = version.normalizedPayload.fields || {};
  if (!["SPENDING", "PURCHASING", "TRAVEL", "STAFFING"].includes(request.family)) return null;
  if (!f.amount) return request.family === "SPENDING" ? "AMOUNT_MISSING" : null;
  const voters = await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id, decision: "APPROVE" } });
  const offices = (await hq.db.hqAppointment.findMany({ where: { personId: { in: voters.map((v) => v.personId) }, state: { in: ["ACTIVE", "SCHEDULED"] }, startsAt: { lte: hq.now }, OR: [{ endsAt: null }, { endsAt: { gt: hq.now } }] }, select: { officeId: true } })).map((a) => a.officeId);
  const category = f.category || request.family;
  const mandates = await hq.db.hqMandate.findMany({ where: { entityId: hq.entityId, state: "ACTIVE", officeId: { in: offices }, category, actions: { has: "COMMIT" }, currency: f.currency, perItem: { not: null }, periodCap: { not: null }, validFrom: { lte: hq.now }, OR: [{ validTo: null }, { validTo: { gt: hq.now } }] }, orderBy: [{ perItem: "asc" }, { id: "asc" }] });
  const plainName = (v) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  const usable = mandates.filter((m) => !m.exclusions.map(plainName).includes(plainName(f.supplier)) && (!m.personId || voters.some((v) => v.personId === m.personId)));
  if (!usable.length) return "MANDATE_MISSING";
  const mandate = usable[0];
  await hq.db.$queryRawUnsafe(`SELECT 1 FROM "hq_mandates" WHERE "id" = $1::uuid FOR UPDATE`, mandate.id);
  // Requests to one supplier or person always count together. A key written by
  // the requester can link more of them, never fewer.
  const party = plainName(f.supplier || f.beneficiary || request.beneficiaryId || request.requesterId);
  const grouping = `${category}:${party}`;
  for (const key of [grouping, ...(f.groupingKey ? [`linked:${f.groupingKey}`] : [])].sort()) await hq.lockEntity(`commitment:${key}`);
  const month = hq.now.getUTCMonth();
  const period = mandate.period === "YEAR" ? `${hq.now.getUTCFullYear()}` : mandate.period === "QUARTER" ? `${hq.now.getUTCFullYear()}-Q${Math.floor(month / 3) + 1}` : `${hq.now.getUTCFullYear()}-${String(month + 1).padStart(2, "0")}`;
  const total = async (where) => new Decimal((await hq.db.hqReservation.aggregate({ _sum: { amount: true }, where: { entityId: hq.entityId, state: { in: ["RESERVED", "CONSUMED"] }, currency: f.currency, ...where } }))._sum.amount || 0);
  const amount = new Decimal(f.amount);
  const linked = (await total({ period, OR: [{ groupingKey: grouping }, ...(f.groupingKey ? [{ requestVersionRef: { normalizedPayload: { path: ["fields", "groupingKey"], equals: f.groupingKey } } }] : [])] })).plus(amount);
  const exposure = (await total({ mandateId: mandate.id, period })).plus(amount);
  if (linked.gt(mandate.perItem)) return "MANDATE_ITEM_LIMIT_EXCEEDED";
  if (exposure.gt(mandate.periodCap)) return "MANDATE_PERIOD_LIMIT_EXCEEDED";
  await hq.create("RESERVATION", { mandateId: mandate.id, period, groupingKey: grouping, requestVersionId: version.id, amount, currency: f.currency });
  return null;
}

async function releaseReservations(hq, versionId) {
  for (const r of await hq.db.hqReservation.findMany({ where: { requestVersionId: versionId, state: "RESERVED" } })) await hq.save("RESERVATION", r, { state: "RELEASED" });
}

async function closeSteps(hq, versionId, state) {
  for (const s of await hq.db.hqRequestStep.findMany({ where: { requestVersionId: versionId, state: { in: ["WAITING", "READY", "CLAIMED"] } } })) await hq.save("STEP", s, { state });
}

async function decide(hq, step, { versionId, digest: given, choice, reason, evidenceIds = [] }) {
  await hq.db.$queryRawUnsafe(`SELECT 1 FROM "hq_requests" WHERE "id" = $1::uuid FOR UPDATE`, step.requestId);
  const request = await hq.db.hqRequest.findUnique({ where: { id: step.requestId } });
  const version = await hq.db.hqRequestVersion.findUnique({ where: { id: step.requestVersionId } });
  if (request.status !== "IN_REVIEW" || !["READY", "CLAIMED"].includes(step.state)) throw hqError("INVALID_TRANSITION", "This decision is no longer open");
  if (version.id !== versionId || request.currentVersionId !== version.id || version.digest !== given) throw hqError("POLICY_CHANGED", "The reviewed version changed. Open the current version");
  if (step.claimedBy && step.claimedBy !== hq.me) throw hqError("SCOPE_DENIED", "Another reviewer has claimed this decision");
  const policy = await hq.db.hqApprovalPolicy.findUnique({ where: { id: version.policyId } });
  if (policy.status !== "PUBLISHED") throw hqError("POLICY_CHANGED");
  const check = await eligibility(hq, hq.me, { step, request, payload: version.normalizedPayload, used: hq.used });
  if (!check.ok) throw hqError(check.code);
  if (await hq.db.hqDecision.findFirst({ where: { requestVersionId: version.id, stage: step.stage, personId: hq.me } })) throw hqError("CONFLICT_OF_DUTY", "You already decided in this stage");
  if (version.targetType && resources.has(version.targetType) && version.targetRevision) {
    const target = await hq.raw(version.targetType, version.targetId);
    if (!target || (resources.get(version.targetType).versioned && target.version !== version.targetRevision && !version.normalizedPayload.fields?.allowRevision)) throw hqError("POLICY_CHANGED", "The reviewed item changed after submission");
  }
  await requireClean(hq, evidenceIds);
  await hq.create("DECISION", { stepId: step.id, requestVersionId: version.id, stage: step.stage, personId: hq.me, officeId: hq.actor.assignment?.officeId || null, decision: choice, rationale: reason, evidenceIds, digest: version.digest, grantId: check.grantId || null, mfaReference: `admin-session-step-up:${hq.actor.sessionId}` });
  await hq.save("STEP", step, { state: "DECIDED", claimedBy: hq.me, claimedAt: step.claimedAt || hq.now });
  const outcome = (title, extra = {}) => hq.emit("decision.recorded", { aggregateType: "REQUEST", aggregateId: request.id, aggregateVersion: request.version + 1, payload: { requestId: request.id, recipients: [request.requesterId], title, resource: { type: "REQUEST", id: request.id }, ...extra } });

  if (choice === "CLARIFY" || choice === "RETURN") {
    await closeSteps(hq, version.id, "SUPERSEDED");
    const next = await hq.save("REQUEST", request, { status: "RETURNED" });
    await openDraft(hq, next, { payload: version.normalizedPayload, evidenceRefs: version.evidenceRefs, priorVersionId: version.id, reason });
    await settle(hq, version, "RETURNED");
    outcome("Your request needs clarification");
    return next;
  }
  const stage = await hq.db.hqRequestStep.findMany({ where: { requestVersionId: version.id, stage: step.stage } });
  const votes = await hq.db.hqDecision.findMany({ where: { requestVersionId: version.id, stage: step.stage } });
  const approvals = new Set(votes.filter((v) => v.decision === "APPROVE").map((v) => v.personId)).size;
  const open = stage.filter((s) => ["READY", "CLAIMED", "WAITING"].includes(s.state)).length;
  if (choice === "REJECT" && (approvals + open < step.quorum || step.quorum === stage.length)) {
    if (step.mandatory) {
      await closeSteps(hq, version.id, "CANCELLED");
      const next = await hq.save("REQUEST", request, { status: "REJECTED" });
      await settle(hq, version, "REJECTED");
      outcome("Your request was not approved");
      return next;
    }
  }
  const settled = approvals >= step.quorum || (!step.mandatory && open === 0);
  if (!settled) return request;
  for (const s of stage) if (["READY", "CLAIMED", "WAITING"].includes(s.state)) await hq.save("STEP", s, { state: "CANCELLED" });
  const following = await hq.db.hqRequestStep.findMany({ where: { requestVersionId: version.id, stage: step.stage + 1 } });
  if (following.length) {
    for (const s of following) await ready(hq, s, request);
    return request;
  }
  const problem = await reserve(hq, { request, version });
  const next = await hq.save("REQUEST", request, problem ? { status: "BLOCKED", blockedReason: problem } : { status: "APPROVED", blockedReason: null });
  if (!problem) await settle(hq, version, "APPROVED");
  outcome(problem ? "Your request is held: no spending mandate covers it" : "Your request was approved");
  return hq.db.hqRequest.findUnique({ where: { id: next.id } });
}

// Records that an approved decision was fully applied by HQ itself.
async function fulfil(hq, version, { type, id }) {
  const request = await hq.db.hqRequest.findUnique({ where: { id: version.requestId } });
  await hq.create("EXECUTION", { requestVersionId: version.id, requestId: request.id, destinationKey: "HQ_CONTROLLED", handler: "HQ_CONTROLLED", effectRef: `${version.id}:HQ_CONTROLLED`, state: "SUCCEEDED", executorId: hq.me, departmentId: request.destinationDepartmentId, confirmedAt: hq.now, resultType: type, resultId: id });
  return hq.save("REQUEST", request, { status: "SUCCEEDED" });
}

// Lets the owning domain reflect a final review result on its own record.
async function settle(hq, version, outcome) {
  const fields = version.normalizedPayload.fields || {};
  const operation = registry.find(fields.settles || fields.operation);
  if (operation?.onSettle && version.targetId) await operation.onSettle(hq, { outcome, targetId: version.targetId, version });
}

async function openDraft(hq, request, { payload, evidenceRefs = [], priorVersionId = null, reason = null }) {
  await hq.db.hqRequestDraft.deleteMany({ where: { requestId: request.id } });
  return hq.create("DRAFT", { requestId: request.id, editorId: request.requesterId, payload: plain(payload), evidenceRefs, priorVersionId, revisionReason: reason, expiresAt: new Date(hq.now.getTime() + 30 * 86_400_000) });
}

// A link lets readers of the parent see the file; it copies no authority.
async function linkEvidence(hq, ids, { type, id, version = 1, purpose, visibility = "PARENT" }) {
  for (const evidenceId of new Set(ids || [])) {
    if (!(await hq.db.hqEvidenceLink.findFirst({ where: { evidenceId, targetKind: type, targetId: id, purpose } }))) await hq.db.hqEvidenceLink.create({ data: { entityId: hq.entityId, evidenceId, targetKind: type, targetId: id, targetVersion: version, purpose, visibility, actorId: hq.me } });
  }
}

// Evidence used in a decision must be scanned, available and readable.
async function requireClean(hq, ids, { owner } = {}) {
  if (!ids?.length) return [];
  const rows = await hq.db.hqEvidence.findMany({ where: { id: { in: ids }, entityId: hq.entityId, state: "AVAILABLE", scanState: "CLEAN", ...(owner ? { ownerId: owner } : {}) } });
  const { accessible } = require("../evidence/access");
  for (const row of rows) if (!owner && !(await accessible(hq, row))) throw hqError("INCOMPLETE_EVIDENCE", "Every attached file must be uploaded, scanned and available");
  if (rows.length !== new Set(ids).size) throw hqError("INCOMPLETE_EVIDENCE", "Every attached file must be uploaded, scanned and available");
  return rows;
}

module.exports = { reviewerOf, OPEN, statusUrl, publishedPolicy, interested, eligibility, candidates, submitVersion, route, ready, openControlled, consumeApproval, revalidate, releaseReservations, closeSteps, decide, openDraft, requireClean, linkEvidence, settle, fulfil, personPolicy, reviewTarget };
