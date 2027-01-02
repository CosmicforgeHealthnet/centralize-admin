"use strict";

// The bridge between the older HR/admin endpoints and HQ.
//
// Always on: an account that stops being active loses every session, refresh
// token and invitation in the same transaction, and an HQ person loses their
// HQ authority with it. With HQ_ENFORCEMENT on, role and access changes for
// people managed in HQ are made in HQ, and HQ limits apply on top of (never
// instead of) the older section permissions.

const ApiError = require("../../../shared/utils/ApiError");
const logger = require("../../../shared/utils/logger");
const asyncHandler = require("../../../shared/utils/asyncHandler");
const { createSessionService } = require("../../../shared/auth/session.service");
const { loadHqConfig } = require("../hq.config");

const ENDED = new Set(["INACTIVE", "LOCKED"]);
const OFFBOARDING_LINK = "/api/v1/hq/offboarding";
const PROBE_MS = 30_000;
const probes = new WeakMap();

// HQ tables may not be installed yet; once present they stay present.
async function installed(client) {
  if (typeof client?.$queryRawUnsafe !== "function" || !client.hqAccountLink) return false;
  const known = probes.get(client);
  if (known && (known.ok || Date.now() - known.at < PROBE_MS)) return known.ok;
  const rows = await client.$queryRawUnsafe('SELECT to_regclass(\'"hq_account_links"\') IS NOT NULL AND to_regclass(\'"hq_work_items"\') IS NOT NULL AS ok').catch(() => null);
  const ok = rows?.[0]?.ok === true;
  probes.set(client, { ok, at: Date.now() });
  return ok;
}

async function personOf(client, accountId) {
  if (!(await installed(client))) return null;
  const now = new Date();
  const link = await client.hqAccountLink.findFirst({
    where: { adminUserId: accountId, linkStatus: "VERIFIED", validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] },
    include: { personRef: { include: { entityMemberPersonIdList: true } } },
  });
  return link?.personRef || null;
}

const refuse = (message, code, extra = {}) => new ApiError(409, message, [{ code, retryable: false, ...extra }]);
const AUTHORITY = ["tier", "department", "isTeamLead", "role", "grants"];

// Checks one older account change before anything is written. Returns the
// steps to run inside and after the caller's own transaction.
async function accountChange({ client, accountId, actor, existing = {}, changes = {}, source, env = process.env, req }) {
  const person = await personOf(client, accountId);
  const ends = ENDED.has(changes.status) && changes.status !== existing.status;
  const returns = changes.status === "ACTIVE" && ENDED.has(existing.status);
  const members = person?.entityMemberPersonIdList || [];
  if (returns && person && (person.status !== "ACTIVE" || (members.length && !members.some((m) => m.state === "ACTIVE")))) {
    throw refuse("This person's access was ended in CosmicForge HQ. Restore it there after a review", "HQ_RESTORE_REQUIRED", { link: "/api/v1/hq/memberships" });
  }
  const changed = AUTHORITY.filter((field) => changes[field] !== undefined && changes[field] !== existing[field]);
  if (person && members.some((m) => m.state !== "ENDED") && changed.length && loadHqConfig(env).enforcement) {
    throw refuse("This person's role and access are managed in CosmicForge HQ", "HQ_MANAGED", { fields: changed });
  }

  return {
    async apply(tx) {
      const now = new Date();
      if (ends || changes.credentials) {
        const sessions = createSessionService({ client: tx, env, clock: () => now, events: ({ action, targetType, targetId, metadata }) => tx.adminAuthEvent.create({ data: { adminUserId: actor?.id || null, action, targetType: targetType || null, targetId: targetId ? String(targetId) : null, metadata: metadata || undefined } }) });
        await sessions.revokeAllForUser(accountId, `${source}_${changes.credentials ? "CREDENTIALS" : changes.status}`.slice(0, 60), { actorId: actor?.id || null });
      }
      if (ends) await tx.accountSetupToken.updateMany({ where: { subjectId: accountId, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
      if (person) await inHq(tx, { person, accountId, actor, ends: changes.status === "INACTIVE" && ends, changed, source, env, now, req });
    },
    // A Mail outage never undoes the exit; it leaves a durable retry behind.
    async mailResult(result) {
      if (result?.status !== "FAILED" || !(await installed(client))) return;
      const { eventRow } = require("../../../shared/hq/event-contracts");
      const now = new Date();
      await client.hqOutbox.create({ data: eventRow({ now, correlationId: req?.correlationId }, "account.mail.offboard", { aggregateType: "ACCOUNT", aggregateId: accountId, entityId: members.find((m) => m.state !== "ENDED")?.entityId || null, payload: { accountId } }) })
        .catch((error) => logger.error(`Account lifecycle ${accountId}: Mail retry could not be recorded (${error?.code || "error"})`));
    },
  };
}

async function inHq(tx, { person, accountId, actor, ends, changed, source, env, now, req }) {
  const { systemWork } = require("../../../shared/hq/mutation");
  const { bumpEpoch } = require("../../../shared/auth/hq-actor");
  const lifecycle = require("./service");
  const { accountsOf } = require("../people");
  require("..");
  const members = person.entityMemberPersonIdList.filter((m) => m.state === "ACTIVE");
  const entityId = (members[0] || person.entityMemberPersonIdList[0])?.entityId || null;
  await systemWork(tx, { now, deps: { env, logger }, action: "account.legacy", entityId, correlationId: req?.correlationId || null, async work(hq) {
    hq.note(`ACCOUNT:${accountId}`, { source, changed, ended: ends, byAccount: actor?.id || null });
    if (!ends) { await bumpEpoch(tx, { personIds: [person.id] }); return; }
    // Another working login of the same person keeps their HQ membership.
    const others = (await accountsOf(tx, person.id)).filter((id) => id !== accountId);
    if (others.length && await tx.adminUser.count({ where: { id: { in: others }, status: "ACTIVE" } })) { await bumpEpoch(tx, { personIds: [person.id] }); return; }
    await lifecycle.protectedOffice(hq, person.id);
    if (members.length) await lifecycle.suspend(hq, members[0], { reason: "Account deactivated by HR", scope: "GROUP" });
    else await bumpEpoch(tx, { personIds: [person.id] });
  } });
}

// HQ limits on the older staff pages for people managed in HQ. The caller's
// section permission has already been, or will still be, checked as before.
const staffReadLimit = ({ env = process.env } = {}) => asyncHandler(async (req, _res, next) => {
  const config = loadHqConfig(env);
  if (!config.enforcement || !req.adminUser) return next();
  const { prisma } = require("../../../shared/config/database");
  const person = await personOf(prisma, req.adminUser.id);
  if (!person) return next(); // not migrated: older permissions only
  const denied = () => new ApiError(403, "Your CosmicForge HQ role does not include this", [{ code: "SCOPE_DENIED", retryable: false }]);
  if (person.status !== "ACTIVE") throw denied();
  const { resolveActor, activeTerm } = require("../../../shared/auth/hq-actor");
  const { policyFor } = require("../../../shared/auth/hq-policy");
  const now = new Date();
  const ids = (req.path.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi) || []).map((v) => v.toLowerCase());
  if (ids[0] === req.adminUser.id) return next();
  const members = person.entityMemberPersonIdList.filter((m) => m.state === "ACTIVE");
  for (const { entityId } of members) {
    const actor = await resolveActor(prisma, { adminUserId: req.adminUser.id, authSession: req.authSession, entityId, now }).catch(() => null);
    if (!actor) continue;
    const policy = await policyFor(prisma, actor, { environment: config.environment });
    const rules = policy.predicates("staff.read");
    if (rules.some((p) => ["GROUP", "ENTITY"].includes(p.relation))) return next();
    // One named person: they must hold an office in a department this role covers.
    const departments = rules.filter((p) => p.relation === "DEPARTMENT" && p.source !== "MEMBERSHIP").map((p) => p.departmentId).filter(Boolean);
    if (ids.length && departments.length && await prisma.hqAppointment.count({ where: { entityId, state: "ACTIVE", ...activeTerm(now), officeRef: { departmentId: { in: departments } }, personRef: { accountLinkPersonIdList: { some: { adminUserId: ids[0], linkStatus: "VERIFIED", validTo: null } } } } })) return next();
  }
  throw denied();
});

// Work cancelled in HQ stays as a record but leaves the older task pages.
const visibleTasks = async (client) => ((await installed(client)) ? { NOT: { hqWorkItemTaskId: { is: { state: "CANCELLED" } } } } : {});

module.exports = { accountChange, staffReadLimit, visibleTasks, personOf, installed, OFFBOARDING_LINK };
