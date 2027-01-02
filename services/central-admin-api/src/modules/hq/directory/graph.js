"use strict";

// Recursive cycle checks, evaluated in the database under the caller's lock.

const { hqError } = require("../../../shared/hq/request-errors");

// child -> parent edges. Adding start -> parent is a cycle when `start` is
// already an ancestor of `parent`.
const EDGES = {
  DEPARTMENT: 'SELECT "id" AS child, "parent_id" AS parent FROM "hq_departments" WHERE "entity_id" = $3::uuid AND "parent_id" IS NOT NULL',
  UNIT: 'SELECT "id" AS child, "parent_id" AS parent FROM "hq_units" WHERE "entity_id" = $3::uuid AND "parent_id" IS NOT NULL',
  OFFICE: 'SELECT "id" AS child, "reports_to_office_id" AS parent FROM "hq_offices" WHERE "entity_id" = $3::uuid AND "reports_to_office_id" IS NOT NULL AND "state" = \'ACTIVE\'',
  LINE: 'SELECT "from_appointment_id" AS child, "to_appointment_id" AS parent FROM "hq_reporting_lines" WHERE "entity_id" = $3::uuid AND "kind" = \'LINE\' AND ("valid_to" IS NULL OR "valid_to" > now())',
  WORK_EDGE: 'SELECT "prerequisite_id" AS child, "work_id" AS parent FROM "hq_work_edges" WHERE "entity_id" = $3::uuid AND "removed_at" IS NULL',
};

async function assertNoCycle(hq, kind, start, parent) {
  const rows = await hq.db.$queryRawUnsafe(`WITH RECURSIVE edges AS (${EDGES[kind]}), up(id) AS (
      SELECT $2::uuid UNION SELECT e.parent FROM edges e JOIN up ON e.child = up.id
    ) SELECT 1 AS hit FROM up WHERE id = $1::uuid LIMIT 1`, start, parent, hq.entityId);
  if (rows.length) throw hqError("INVALID_SCOPE", "This would create a loop in the structure");
}

module.exports = { assertNoCycle };
