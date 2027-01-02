"use strict";

// A whole synthetic company, written in bulk: every department active with a
// head, units and staff, plus work and requests. Used where onboarding one
// person at a time through the API would only repeat the journeys.

const crypto = require("node:crypto");
const uuid = () => crypto.randomUUID();
const DAY = 86_400_000;
const chunks = async (model, rows, size = 2000) => { for (let i = 0; i < rows.length; i += size) await model.createMany({ data: rows.slice(i, i + size) }); };

async function populate(w, { staff = 2, workPerDepartment = 6, requestsPerDepartment = 3 } = {}) {
  const { prisma, entityId } = w;
  const now = Date.now();
  const at = (days) => new Date(now + days * DAY);
  // Departments change their records at mixed times, as real ones do.
  const changed = () => at(-crypto.randomInt(1, 50 * 1440) / 1440);
  const rows = { adminUser: [], adminMfaEnrollment: [], hqPerson: [], hqAccountLink: [], hqEntityMember: [], hqUnit: [], hqOffice: [], hqAppointment: [], hqScope: [], hqGrant: [], task: [], hqWorkItem: [], hqRequest: [], hqRequestVersion: [], hqRequestStep: [] };
  const departments = await prisma.hqDepartment.findMany({ where: { entityId }, orderBy: { code: "asc" } });
  const roles = Object.fromEntries((await prisma.hqRoleVersion.findMany({ where: { entityId, state: "PUBLISHED" } })).map((r) => [r.roleKey, r.id]));
  const type = await prisma.hqRequestType.findFirst({ where: { entityId, key: "TRAVEL", status: "PUBLISHED" }, include: { policyRef: true } });
  const company = [];
  const join = (department, name, officeId, unitId, role) => {
    const p = { accountId: uuid(), personId: uuid(), memberId: uuid(), appointmentId: uuid(), name, code: department.code, departmentId: department.id, unitId };
    rows.adminUser.push({ id: p.accountId, email: `${p.accountId}@bulk.example.invalid`, password: "test-only-hash", name, tier: "EMPLOYEE", status: "ACTIVE", mustChangePassword: false });
    rows.adminMfaEnrollment.push({ adminUserId: p.accountId, enrolledAt: at(-60), secretEncrypted: "synthetic", updatedAt: new Date() });
    rows.hqPerson.push({ id: p.personId, displayName: name, kind: "STAFF", status: "ACTIVE", primaryAccountId: p.accountId, verifiedAt: at(-60) });
    rows.hqAccountLink.push({ personId: p.personId, adminUserId: p.accountId, validFrom: at(-60), linkStatus: "VERIFIED" });
    rows.hqEntityMember.push({ id: p.memberId, entityId, personId: p.personId, kind: "STAFF", startAt: at(-60), state: "ACTIVE" });
    rows.hqAppointment.push({ id: p.appointmentId, entityId, memberId: p.memberId, personId: p.personId, officeId, home: true, startsAt: at(-60), reason: "Synthetic appointment" });
    const scopeId = uuid();
    rows.hqScope.push({ id: scopeId, entityId, departmentId: department.id, unitId: role === "QUEUE_SPECIALIST" ? unitId : null, environment: "STAGING", classification: "CONFIDENTIAL", purpose: "Synthetic duty", relation: role === "QUEUE_SPECIALIST" ? "UNIT" : "DEPARTMENT", canonicalKey: `bulk:${scopeId}` });
    rows.hqGrant.push({ entityId, personId: p.personId, appointmentId: p.appointmentId, roleVersionId: roles[role], scopeId, sourceKind: "BOOTSTRAP", purpose: "Synthetic duty", reason: "Synthetic duty", startsAt: at(-60) });
    return p;
  };
  for (const department of departments) {
    const units = ["A", "B"].map((code) => ({ id: uuid(), entityId, departmentId: department.id, name: `${department.code} unit ${code}`, code: `${department.code}-${code}`, remit: "Synthetic remit", status: "ACTIVE", validFrom: at(-60) }));
    const [lead, ...desks] = [{ id: uuid(), entityId, departmentId: department.id, title: `Head of ${department.name}`, kind: "HOD", seats: 1, state: "ACTIVE" }, ...units.map((u) => ({ id: uuid(), entityId, departmentId: department.id, unitId: u.id, title: `${u.name} staff`, kind: "STAFF", seats: staff + 1, state: "ACTIVE" }))];
    rows.hqUnit.push(...units);
    rows.hqOffice.push(lead, ...desks);
    const head = join(department, `Head ${department.code}`, lead.id, null, "HEAD_OF_DEPARTMENT");
    const people = Array.from({ length: staff }, (_, i) => join(department, `Staff ${department.code}-${i + 1}`, desks[i % 2].id, units[i % 2].id, "QUEUE_SPECIALIST"));
    for (let i = 0; i < workPerDepartment; i += 1) {
      const owner = people[i % people.length];
      const [id, taskId, done, dueAt] = [uuid(), uuid(), i % 5 === 4, at((i % 30) - 5)];
      const title = `Secret ${department.code} item ${i + 1}`;
      rows.task.push({ id: taskId, title, dueDate: dueAt, assignerId: head.accountId, assigneeId: owner.accountId, status: done ? "COMPLETED" : "IN_PROGRESS", createdAt: at(-(i % 50)) });
      rows.hqWorkItem.push({ id, entityId, taskId, title, departmentId: department.id, unitId: owner.unitId, ownerId: owner.personId, assignerId: head.personId, state: done ? "COMPLETED" : ["ASSIGNED", "ACCEPTED", "IN_PROGRESS"][i % 3], priority: ["LOW", "MEDIUM", "HIGH"][i % 3], dueAt, overdueNotifiedAt: new Date(now), completedAt: done ? at(-1) : null, createdAt: at(-(i % 50)), updatedAt: changed() });
    }
    for (let i = 0; i < requestsPerDepartment; i += 1) {
      const requester = people[i % people.length];
      const [id, versionId] = [uuid(), uuid()];
      const open = i % 4 !== 3;
      const payload = { fields: { destination: `Secret ${department.code} trip`, purpose: "Synthetic visit" } };
      const digest = crypto.createHash("sha256").update(id).digest("hex");
      rows.hqRequest.push({ id, entityId, typeVersionId: type.id, family: "TRAVEL", requesterId: requester.personId, assignmentId: requester.appointmentId, departmentId: department.id, destinationDepartmentId: department.id, destinationScope: { entityId, environment: "STAGING", purpose: "Synthetic visit", departmentId: department.id, classification: "INTERNAL" }, purpose: `Secret ${department.code} trip ${i + 1}`, status: open ? "IN_REVIEW" : "WITHDRAWN", dueAt: at(10), createdAt: at(-(i % 50)), updatedAt: changed(), currentRevision: 1 });
      rows.hqRequestVersion.push({ id: versionId, entityId, requestId: id, number: 1, normalizedPayload: payload, evidenceRefs: [], digest, submittedAt: at(-1), policyId: type.policyId, policyVersion: type.policyRef.revision, entityEpoch: 1n, actorId: requester.personId });
      if (open) rows.hqRequestStep.push({ entityId, requestVersionId: versionId, requestId: id, departmentId: department.id, stage: 1, slot: 1, mandatory: true, quorum: 1, requiredAction: "work.assign", assigneeId: head.personId, state: "READY", dueAt: at(5) });
    }
    company.push({ department, head, people });
  }
  for (const [model, list] of Object.entries(rows)) await chunks(prisma[model], list);
  await prisma.$executeRawUnsafe('UPDATE "hq_requests" r SET "current_version_id" = v."id" FROM "hq_request_versions" v WHERE v."request_id" = r."id" AND r."current_version_id" IS NULL');
  await prisma.hqDepartment.updateMany({ where: { entityId }, data: { status: "ACTIVE" } });
  await prisma.$executeRawUnsafe("ANALYZE");
  return { company, counts: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length])) };
}

module.exports = { populate };
