"use strict";

// Idempotent reference data. Seeding only ever inserts what is missing: a
// published role, policy or template that differs from the source is reported
// as drift and changed through its own reviewed operation, never overwritten.

const catalogue = require("../actions");
const { TEMPLATES } = require("./templates");
const { ROLES } = require("./roles");
const { POLICIES, TYPES } = require("./requests");
const { HANDLERS } = require("../requests/handlers");

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function seedGlobal(db) {
  const report = { templates: { created: 0, drift: [] }, actions: { created: 0, updated: 0, retired: [] } };
  const existing = new Map((await db.hqDepartmentTemplate.findMany()).map((t) => [t.code, t]));
  for (const t of TEMPLATES) {
    const row = existing.get(t.code);
    if (!row) { await db.hqDepartmentTemplate.create({ data: t }); report.templates.created += 1; } else if (Object.keys(t).some((k) => !same(row[k], t[k]))) report.templates.drift.push(t.code);
  }
  // The action catalogue mirrors published operations, so it follows the code.
  const stored = new Map((await db.hqAction.findMany()).map((a) => [a.key, a]));
  for (const { key, resourceType, effects, mfaMode, sensitivity, delegable, scopeRequirements } of catalogue.all()) {
    const data = { key, resourceType, effects: [...effects].sort(), mfaMode, sensitivity, delegable, scopeRequirements };
    const row = stored.get(key);
    if (!row) { await db.hqAction.create({ data }); report.actions.created += 1; } else if (Object.keys(data).some((k) => !same(row[k], data[k]))) { await db.hqAction.update({ where: { key }, data }); report.actions.updated += 1; }
    stored.delete(key);
  }
  report.actions.retired = [...stored.keys()];
  return report;
}

async function seedEntity(db, { entityId, now = new Date(), departments = [], actorId = null }) {
  const report = { roles: { created: 0, drift: [] }, policies: { created: 0, drift: [] }, types: { created: 0, drift: [] }, departments: { created: 0 } };
  const by = { createdBy: actorId, updatedBy: actorId };
  const published = new Map((await db.hqRoleVersion.findMany({ where: { entityId, state: "PUBLISHED" }, include: { roleActionRoleVersionIdList: true }, orderBy: { revision: "asc" } })).map((r) => [r.roleKey, r]));
  const anyRole = new Set((await db.hqRoleVersion.findMany({ where: { entityId }, select: { roleKey: true } })).map((r) => r.roleKey));
  for (const role of ROLES) {
    const row = published.get(role.key);
    if (row) { if (!same(row.roleActionRoleVersionIdList.filter((a) => a.effect === "ALLOW").map((a) => a.actionKey).sort(), role.allow)) report.roles.drift.push(role.key); continue; }
    if (anyRole.has(role.key)) { report.roles.drift.push(role.key); continue; }
    const made = await db.hqRoleVersion.create({ data: { entityId, roleKey: role.key, revision: 1, name: role.name, scopeClass: role.scopeClass, assignable: role.assignable, rationale: "Approved Phase 1 template", state: "DRAFT", ...by } });
    await db.hqRoleAction.createMany({ data: role.allow.map((actionKey) => ({ roleVersionId: made.id, actionKey })) });
    await db.hqRoleVersion.update({ where: { id: made.id }, data: { state: "PUBLISHED", effectiveAt: now } });
    report.roles.created += 1;
  }
  const policies = new Map();
  for (const p of await db.hqApprovalPolicy.findMany({ where: { entityId }, orderBy: { revision: "asc" } })) policies.set(p.key, p);
  for (const p of POLICIES) {
    const row = policies.get(p.key);
    if (row) { if (row.revision > 1 || row.status !== "PUBLISHED") report.policies.drift.push(p.key); continue; }
    policies.set(p.key, await db.hqApprovalPolicy.create({ data: { entityId, key: p.key, revision: 1, kind: p.kind, conditions: { family: p.kind }, steps: p.steps, riskClass: p.riskClass, validFrom: now, status: "PUBLISHED", ...by } }));
    report.policies.created += 1;
  }
  const types = new Map();
  for (const x of await db.hqRequestType.findMany({ where: { entityId }, orderBy: { revision: "asc" } })) types.set(x.key, x);
  for (const x of TYPES) {
    const row = types.get(x.key);
    if (row) { if (row.revision > 1 || row.status !== "PUBLISHED") report.types.drift.push(x.key); continue; }
    await db.hqRequestType.create({ data: { entityId, key: x.key, revision: 1, family: x.family, name: x.name, category: x.category, schema: { fields: x.fields, ...(x.evidenceRequired ? { evidenceRequired: true } : {}) }, policyId: policies.get(x.policy).id, handlerKey: x.handlerKey, availability: HANDLERS[x.handlerKey].readiness, status: "PUBLISHED", effectiveAt: now, ...by } });
    report.types.created += 1;
  }
  if (departments.length) {
    const templates = new Map((await db.hqDepartmentTemplate.findMany({ where: { code: { in: departments } } })).map((d) => [d.code, d]));
    const have = new Set((await db.hqDepartment.findMany({ where: { entityId }, select: { code: true } })).map((d) => d.code));
    for (const code of departments) {
      const template = templates.get(code);
      if (!template) throw new Error(`Unknown department template ${code}`);
      if (have.has(code)) continue;
      await db.hqDepartment.create({ data: { entityId, code, templateId: template.id, name: template.name, mandate: `Planned ${template.name} department. Inactive until an approved lead is appointed.`, status: "PLANNED", startAt: now, ...by } });
      report.departments.created += 1;
    }
  }
  return report;
}

module.exports = { seedGlobal, seedEntity, TEMPLATES, ROLES, POLICIES, TYPES };
