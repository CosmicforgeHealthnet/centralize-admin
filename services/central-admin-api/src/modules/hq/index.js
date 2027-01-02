"use strict";

// CosmicForge HQ (Centralized Admin Phase 1). One composition root shared by
// the API, the worker and the operational scripts.

const { Prisma } = require("../../generated/admin-client");
const { createSchemaReadiness } = require("../../shared/auth/schema-readiness");
const { loadHqConfig } = require("./hq.config");

// Registers every resource and operation exactly once.
for (const domain of ["requests", "access", "corporate", "governance", "legal", "directory", "work", "evidence", "me", "lifecycle", "platform", "it", "security"]) require(`./${domain}`);

const { operations } = require("./registry");
const approvals = require("./requests/approvals");

const HQ_TABLES = Object.freeze(Prisma.dmmf.datamodel.models.filter((m) => /^Hq/.test(m.name) && !/^HqVerification/.test(m.name)).map((m) => m.dbName).sort());

// Ready means every HQ table AND the final integrity migration are present, so
// a partially applied rollout keeps HQ closed.
function createHqSchema({ client, logger, recheckMs }) {
  const tables = createSchemaReadiness({ client, logger, recheckMs, tables: HQ_TABLES, label: "[HQ] Phase 1", missingMessage: "[HQ] Phase 1 tables are not present. HQ routes stay unavailable; the rest of the API is unaffected." });
  let guarded = false;
  return { tables: HQ_TABLES, reset: () => { guarded = false; tables.reset(); }, async isReady() {
    if (!(await tables.isReady())) return false;
    if (!guarded) guarded = await client.$queryRaw`SELECT to_regproc('public.hq_protect_admin_user_history') IS NOT NULL AS ok`.then((rows) => rows[0]?.ok === true).catch(() => false);
    return guarded;
  } };
}

function createEvidenceStore(config, { logger, env }) {
  const { directory, keys, activeKey } = config.evidence;
  const closed = { available: false, health: async () => ({ ok: false }) };
  if (!directory || !keys) return closed;
  const { createEncryptedStore, filesystemBackend } = require("../mail/storage/mail-storage");
  const { createMailEncryption } = require("../mail/security/mail-encryption.service");
  try {
    return createEncryptedStore({ encryption: createMailEncryption({ keys, activeKey }), backend: filesystemBackend(directory, { environment: config.environment.toLowerCase(), requireMount: env.NODE_ENV === "production", minFreeBytes: 256 * 1024 * 1024 }) });
  } catch (error) {
    logger?.error?.("[HQ] Private evidence storage is unavailable", { code: error?.code });
    return closed;
  }
}

function createScanner(config, { logger }) {
  const { clamdScanner, unavailableScanner } = require("../mail/scanning/attachment-scanner");
  const { clamdHost, clamdPort } = config.evidence;
  return clamdHost ? clamdScanner({ host: clamdHost, port: clamdPort, logger }) : Object.assign(unavailableScanner(), { configured: false });
}

// Database time is the only clock used for authority and terms.
const databaseNow = async (db) => (await db.$queryRaw`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`)[0].now;

function createHqDeps({ prisma, env = process.env, logger, config = loadHqConfig(env), storage, scanner, now = databaseNow, schema, authSchema, mainProbe, mailProbe, offboardMail, productGatewayEnabled = false }) {
  return {
    prisma, env, config, logger, now, environment: config.environment, openControlled: approvals.openControlled, schema: schema || createHqSchema({ client: prisma, logger }), authSchema,
    storage: storage || createEvidenceStore(config, { logger, env }), scanner: scanner || createScanner(config, { logger }), mainProbe, mailProbe, productGatewayEnabled,
    // Runs the existing Mail lifecycle; a process without Mail reports SKIPPED.
    offboardMail: offboardMail || ((input) => require("../../shared/mail/mail-lifecycle").offboardMailForAccount(input)),
  };
}

// Signed-in HQ traffic is limited per account, not per shared office address.
function createLimiter() {
  const { rateLimit } = require("express-rate-limit");
  return rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `hq:${req.adminUser.id}`, handler: (_req, _res, next) => next(require("../../shared/hq/request-errors").hqError("RATE_LIMITED")) });
}

function createHq({ authenticate, requireAuthSchema, limiter = createLimiter(), ...options }) {
  const deps = createHqDeps(options);
  const { createHqRouter } = require("./router");
  const { createUploadRouter } = require("./evidence");
  return { deps, router: createHqRouter({ deps, authenticate, requireAuthSchema, limiter }), uploadRouter: createUploadRouter({ deps, authenticate, requireAuthSchema }) };
}

module.exports = { createHq, createHqDeps, createHqSchema, loadHqConfig, operations, HQ_TABLES };
