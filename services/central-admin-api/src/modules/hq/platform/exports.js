"use strict";

// Export definitions and the worker-side builder. The builder resolves the
// requester's authority again at run time and selects only approved columns.

const resources = require("../../../shared/hq/resources");
const { csv, digest } = require("../../../shared/hq/values");

const EXPORTS = {
  WORK: { resource: "WORK", action: "work.read", date: "createdAt", fields: ["id", "title", "status", "priority", "departmentId", "unitId", "ownerId", "reviewerId", "dueAt", "completedAt", "createdAt"] },
  STAFF_DIRECTORY: { resource: "APPOINTMENT", action: "staff.read", date: "startsAt", fields: ["id", "personId", "personName", "officeTitle", "officeKind", "departmentId", "unitId", "home", "startsAt", "endsAt"] },
  OBLIGATIONS: { resource: "OBLIGATION", action: "obligation.read", date: "dueAt", fields: ["id", "kind", "status", "subjectType", "subjectId", "ownerId", "noticeAt", "dueAt"] },
  DEVICES: { resource: "DEVICE", action: "device.read", date: "createdAt", fields: ["id", "assetRef", "serial", "model", "status", "siteId", "holderId", "warrantyUntil"] },
  AUDIT: { resource: "AUDIT", action: "audit.read", date: "recordedAt", fields: ["id", "recordedAt", "actorId", "action", "decision", "resourceType", "resourceId", "departmentId", "reasonCode"] },
};
const MAX_ROWS = 50_000;
const PAGE = 1_000;

// hq: a context acting as the requester under their current authority.
async function build(hq, job) {
  const spec = EXPORTS[job.type];
  const resource = resources.get(spec.resource);
  const scope = hq.where(spec.resource, spec.action);
  if (!scope) return { denied: true };
  const f = job.filter;
  const department = f.departmentId && (typeof resource.dims.department === "function" ? resource.dims.department(f.departmentId) : resource.dims.department ? { [resource.dims.department]: f.departmentId } : { id: { in: [] } });
  const where = { AND: [scope, department || {}, f.status && resource.status ? { [resource.status]: f.status } : {}, f.from || f.to ? { [spec.date]: { ...(f.from ? { gte: new Date(f.from) } : {}), ...(f.to ? { lt: new Date(f.to) } : {}) } } : {}] };
  const rows = [];
  let after = null;
  for (;;) {
    const page = await hq.db[resource.delegate].findMany({ where: after ? { AND: [where, { id: { gt: after } }] } : where, orderBy: { id: "asc" }, take: PAGE, include: resource.include });
    for (const row of page) {
      const limits = hq.policy.match(spec.action, resource.dims, row)?.fields || [];
      const shaped = { ...resources.project(resource, row, { fields: limits }), ...(spec.resource === "APPOINTMENT" && !limits.length ? { personName: row.personRef.displayName, officeTitle: row.officeRef.title, officeKind: row.officeRef.kind, departmentId: row.officeRef.departmentId, unitId: row.officeRef.unitId } : {}) };
      rows.push(Object.fromEntries(job.fields.filter((k) => spec.fields.includes(k)).map((k) => [k, shaped[k]])));
    }
    if (rows.length > MAX_ROWS) return { tooLarge: true };
    if (page.length < PAGE) break;
    after = page[page.length - 1].id;
  }
  return { content: Buffer.from(`\ufeff${csv(job.fields, rows)}`, "utf8"), rowCount: rows.length, source: digest(where) };
}

module.exports = { EXPORTS, build, MAX_ROWS };
