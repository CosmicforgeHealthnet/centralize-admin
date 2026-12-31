"use strict";

// Prisma persistence for the HQ verification inbox (tables
// hq_verification_cases and hq_verification_decisions, manual migration
// 20261206_hq_verification_inbox.sql).

const OPEN_DECISION_STATUSES = Object.freeze(["AWAITING_APPROVAL", "SUBMITTING", "SUBMITTED"]);

// Whose profile a case belongs to: every check of one vendor business; a
// driver or rider with their vehicles; else the one subject checked. Same
// rule as profileKeyOf below and the admin web queue.
const PROFILE_KEY = `CASE WHEN case_kind = 'vendor-cases'
  THEN 'vendor:' || COALESCE(organization_id, subject_id, case_reference)
  WHEN case_kind = 'provider-cases'
  THEN 'provider:' || source_service || ':' || COALESCE(owner_id, subject_id, case_reference)
  ELSE subject_type || ':' || COALESCE(subject_id, organization_id, case_reference) END`;
// Before the owner column exists, vehicles stand alone.
const PROFILE_KEY_WITHOUT_OWNER = PROFILE_KEY.replace("COALESCE(owner_id, subject_id, case_reference)", "COALESCE(subject_id, case_reference)");
const SUBMITTED_AT = "COALESCE(source_created_at, first_observed_at)";
const likeEscape = (s) => s.replace(/[\\%_]/g, "\\$&");

function createInboxStore(client) {
  // check_type and owner_id are optional display columns added after the
  // base inbox. During rolling upgrades omit each on reads AND writes until
  // it exists. Never suppress errors for decision or authorization columns.
  const columns = { checkType: false, ownerId: false };
  let retryAt = 0;
  async function projection() {
    if (!(columns.checkType && columns.ownerId) && Date.now() >= retryAt) {
      const [result] = await client.$queryRaw`SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
          AND table_name = 'hq_verification_cases' AND column_name = 'check_type') AS ready,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
          AND table_name = 'hq_verification_cases' AND column_name = 'owner_id') AS owner`;
      columns.checkType = result.ready === true;
      columns.ownerId = result.owner === true;
      retryAt = Date.now() + 30000;
    }
    const omit = {};
    if (!columns.checkType) omit.checkType = true;
    if (!columns.ownerId) omit.ownerId = true;
    return Object.keys(omit).length ? { omit } : {};
  }
  const cases = () => client.hqVerificationCase;
  const decisions = () => client.hqVerificationDecision;

  return {
    OPEN_DECISION_STATUSES,

    // Insert or refresh one observed case. A record older than the stored
    // one (lower source version) only refreshes last_observed_at; the stored
    // facts never move backwards. Returns "INSERTED" | "UPDATED" | "UNCHANGED" | "STALE".
    async upsertObserved(productId, fields, scope, observedVia, at, attempt = 0) {
      if (attempt > 3) throw new Error("INBOX_CASE_CONTENDED");
      const key = { productId_caseKind_caseReference: { productId, caseKind: fields.caseKind, caseReference: fields.caseReference } };
      const options = await projection();
      const existing = await cases().findUnique({ ...options, where: key });
      const data = {
        sourceService: fields.sourceService, subjectType: fields.subjectType, checkType: fields.checkType ?? null, subjectId: fields.subjectId, organizationId: fields.organizationId, ownerId: fields.ownerId ?? null,
        status: fields.status, sourceVersion: fields.sourceVersion, reasonCode: fields.reasonCode, documentRefs: fields.documentRefs,
        snapshotEtag: fields.snapshotEtag, sourceCreatedAt: fields.sourceCreatedAt, sourceUpdatedAt: fields.sourceUpdatedAt,
        scopeMarket: scope.market, scopeOrganization: scope.organization, scopeZone: scope.zone || null, scopeTenant: scope.tenant || null,
        observedVia,
      };
      for (const field of Object.keys(options.omit || {})) delete data[field];
      if (!existing) {
        try {
          await cases().create({ ...options, data: { productId, caseKind: fields.caseKind, caseReference: fields.caseReference, ...data, firstObservedAt: at, lastObservedAt: at } });
          return "INSERTED";
        } catch (err) {
          if (err && err.code === "P2002") return this.upsertObserved(productId, fields, scope, observedVia, at, attempt + 1);
          throw err;
        }
      }
      const stale = Number.isInteger(existing.sourceVersion) && (!Number.isInteger(fields.sourceVersion) || fields.sourceVersion < existing.sourceVersion);
      if (stale) {
        await cases().updateMany({ where: { id: existing.id, lastObservedAt: { lt: at } }, data: { lastObservedAt: at } });
        return "STALE";
      }
      const changed = ["status", "sourceVersion", "reasonCode", "subjectType", "checkType", "sourceService", "subjectId", "organizationId", "ownerId", "snapshotEtag"].some((k) => (existing[k] ?? null) !== (data[k] ?? null)) ||
        JSON.stringify(existing.documentRefs) !== JSON.stringify(data.documentRefs);
      // Compare-and-set on row_version so two concurrent syncs cannot both win.
      // Concurrent observations can finish out of order. An older start
      // time must never undo a later observation, even at the same version.
      const lastObservedAt = existing.lastObservedAt > at ? existing.lastObservedAt : at;
      const res = await cases().updateMany({
        where: { id: existing.id, rowVersion: existing.rowVersion, lastObservedAt: { lte: lastObservedAt } },
        data: changed ? { ...data, lastObservedAt, rowVersion: { increment: 1 } } : { lastObservedAt },
      });
      if (res.count === 0) return this.upsertObserved(productId, fields, scope, observedVia, at, attempt + 1);
      return changed ? "UPDATED" : "UNCHANGED";
    },

    findCase: async (id) => cases().findUnique({ ...await projection(), where: { id } }),
    findCaseByKey: async (productId, caseKind, caseReference) => cases().findUnique({ ...await projection(), where: { productId_caseKind_caseReference: { productId, caseKind, caseReference } } }),

    listCases: async ({ products, sourceService, subjectType, status, statusIn, statusNotIn, search, caseKind, oldestFirst = false, limit = 50, cursor }) => {
      const options = await projection();
      return cases().findMany({
      ...options,
      where: {
        productId: { in: products },
        ...(sourceService ? { sourceService } : {}),
        ...(subjectType ? { subjectType } : {}),
        ...(status ? { status } : statusIn ? { status: { in: statusIn } } : statusNotIn ? { status: { notIn: statusNotIn } } : {}),
        ...(caseKind ? { caseKind } : {}),
        ...(search ? { OR: [
          { subjectId: { contains: search, mode: "insensitive" } },
          { organizationId: { contains: search, mode: "insensitive" } },
          { caseReference: { contains: search, mode: "insensitive" } },
          // A driver's reference also finds their vehicles.
          ...(options.omit && options.omit.ownerId ? [] : [{ ownerId: { contains: search, mode: "insensitive" } }]),
        ] } : {}),
      },
      // Oldest waiting first is how a review queue is worked through.
      orderBy: oldestFirst
        ? [{ sourceCreatedAt: { sort: "asc", nulls: "last" } }, { id: "asc" }]
        : [{ lastObservedAt: "desc" }, { id: "asc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
    },

    // One page of profiles (a vendor with every check, or one person or
    // vehicle) that have at least one case matching the filters, newest or
    // longest-waiting first, with every case of each profile on the page.
    // Structure is fixed here; every value is a bound parameter.
    async listProfiles({ products, subjectType, caseKind, statuses, since, search, oldestFirst = false, offset = 0, limit = 20 }) {
      const options = await projection();
      const withOwner = !(options.omit && options.omit.ownerId);
      const KEY = withOwner ? PROFILE_KEY : PROFILE_KEY_WITHOUT_OWNER;
      const params = [products];
      const where = ["product_id = ANY($1::text[])"];
      const bind = (value) => { params.push(value); return "$" + params.length; };
      if (subjectType) where.push("subject_type = " + bind(subjectType));
      if (caseKind) where.push("case_kind = " + bind(caseKind));
      if (statuses) where.push("status = ANY(" + bind(statuses) + "::text[])");
      if (since) where.push(SUBMITTED_AT + " >= " + bind(since) + "::timestamptz");
      if (search) {
        const p = bind("%" + likeEscape(search) + "%");
        where.push(`(subject_id ILIKE ${p} OR organization_id ILIKE ${p} OR case_reference ILIKE ${p}${withOwner ? ` OR owner_id ILIKE ${p}` : ""})`);
      }
      const matching = `SELECT ${KEY} AS profile_key, ${SUBMITTED_AT} AS submitted FROM hq_verification_cases WHERE ${where.join(" AND ")}`;
      const [{ total }] = await client.$queryRawUnsafe(`SELECT count(DISTINCT profile_key)::int AS total FROM (${matching}) m`, ...params);
      const order = oldestFirst ? "min(submitted) ASC NULLS LAST" : "max(submitted) DESC NULLS LAST";
      const page = await client.$queryRawUnsafe(
        `SELECT profile_key FROM (${matching}) m GROUP BY profile_key ORDER BY ${order}, profile_key LIMIT ${bind(limit)}::int OFFSET ${bind(offset)}::int`, ...params);
      const keys = page.map((r) => r.profile_key);
      if (!keys.length) return { total, keys, cases: [] };
      const ids = await client.$queryRawUnsafe(
        `SELECT id::text AS id FROM hq_verification_cases WHERE product_id = ANY($1::text[]) AND ${KEY} = ANY($2::text[])`, products, keys);
      const cases = await client.hqVerificationCase.findMany({
        ...options, where: { id: { in: ids.map((r) => r.id) } },
        orderBy: [{ sourceCreatedAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      });
      return { total, keys, cases };
    },

    // Cases still waiting for a decision, per subject type (queue tab counts).
    countOpenBySubject: (products, openStatuses) => cases().groupBy({
      by: ["productId", "subjectType"], where: { productId: { in: products }, status: { in: openStatuses } }, _count: { _all: true },
    }),

    countByStatus: (products) => cases().groupBy({ by: ["productId", "status"], where: { productId: { in: products } }, _count: { _all: true } }),

    createDecision: (data) => decisions().create({ data }),
    findDecision: (id) => decisions().findUnique({ where: { id } }),
    findDecisionByActionRequest: (actionRequestId) => decisions().findFirst({ where: { actionRequestId } }),
    listDecisions: (caseId) => decisions().findMany({ where: { caseId }, orderBy: { createdAt: "desc" }, take: 50 }),
    openDecisions: (caseId) => decisions().findMany({ where: { caseId, status: { in: OPEN_DECISION_STATUSES } } }),
    // Compare-and-set on status; returns rows changed (0 or 1).
    transitionDecision: async (id, fromStatus, data) => (await decisions().updateMany({ where: { id, status: fromStatus }, data })).count,
  };
}

/** The profile key of one stored case (same rule as PROFILE_KEY). */
function profileKeyOf(row) {
  if (row.caseKind === "vendor-cases") return "vendor:" + (row.organizationId ?? row.subjectId ?? row.caseReference);
  if (row.caseKind === "provider-cases") return "provider:" + row.sourceService + ":" + (row.ownerId ?? row.subjectId ?? row.caseReference);
  return row.subjectType + ":" + (row.subjectId ?? row.organizationId ?? row.caseReference);
}

module.exports = { createInboxStore, OPEN_DECISION_STATUSES, profileKeyOf };
