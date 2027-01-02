"use strict";

// CosmicForge HQ worker process. Start separately with `npm run hq:worker`; it
// is never registered inside API replicas and is independent of the Mail
// worker. HQ data lives only in the Admin database.

require("dotenv").config();
const logger = require("./shared/utils/logger");

const DRAIN_MS = 30_000;

// Switched off or not ready: stay up without claiming anything, so a
// supervisor never restart-loops and a clean exit is never read as healthy.
function idle(reason, { retryMs = 60_000, retry = null } = {}) {
  logger.info(`[HQWorker] idle: ${reason}; not processing any queue`);
  const timer = setInterval(async () => {
    if (retry && await retry().catch(() => false)) clearInterval(timer);
  }, retryMs);
  return timer;
}

async function main({ env = process.env } = {}) {
  const { createHqDeps, loadHqConfig } = require("./modules/hq");
  const config = loadHqConfig(env);
  let worker = null;
  let timer = null;
  let stopping = false;
  let prisma = null;
  const stop = async (signal, code = 0) => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(code || 1), DRAIN_MS + 5000).unref();
    logger.info(`[HQWorker] ${signal}; draining for up to ${DRAIN_MS}ms`);
    clearInterval(timer);
    const result = worker ? await worker.stop({ timeoutMs: DRAIN_MS }).catch(() => null) : null;
    logger.info(`[HQWorker] stopped ${JSON.stringify(result || {})}`);
    await prisma?.$disconnect().catch(() => {});
    process.exit(code);
  };
  process.on("SIGTERM", () => stop("SIGTERM received"));
  process.on("SIGINT", () => stop("SIGINT received"));
  process.on("unhandledRejection", (error) => { if (stopping) return; logger.error(`[HQWorker] unhandled rejection (${error?.code || "error"})`); stop("unhandled rejection", 1); });
  // A dead log reader must not stop the exit: logging that failure would fail
  // again, for ever. Losing logs is survivable; spinning is not.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
  process.on("uncaughtException", (error) => { if (stopping) return; logger.error(`[HQWorker] uncaught exception (${error?.code || "error"})`); stop("uncaught exception", 1); });

  if (!config.worker) { timer = idle("HQ_WORKER is not true"); return; }
  const database = require("./shared/config/database");
  prisma = database.prisma;
  await database.connectDatabase();
  const { authSchema } = require("./shared/auth");
  const deps = createHqDeps({ prisma, env, config, logger, authSchema });
  deps.offboardMail = createMailOffboarder({ prisma, env });
  Object.assign(deps, createProbes({ prisma, env }));
  const begin = async () => {
    if (!(await deps.schema.isReady()) || !(await authSchema.isReady())) return false;
    const { createHqWorker } = require("./modules/hq/worker");
    worker = createHqWorker({ deps });
    const [row] = await prisma.$queryRaw`SELECT current_database() AS name`;
    logger.info(`[HQWorker] starting ${JSON.stringify({ workerId: worker.workerId, environment: config.environment, database: row.name, revision: config.revision, storage: Boolean(deps.storage.available), cohort: config.cohort.length })}`);
    worker.start();
    return true;
  };
  if (!(await begin())) timer = idle("the HQ schema is not complete", { retry: begin });
}

// Read-only observations of neighbours. Main is optional: its outage is
// reported and never stops HQ, and no HQ record is ever read from it.
function createProbes({ prisma, env }) {
  const on = (name) => String(env[name] || "").trim().toLowerCase() === "true";
  const mainUrl = env.MAIN_DB_ENV === "prod" ? env.MAIN_DATABASE_URL_PROD : env.MAIN_DATABASE_URL_DEV;
  return {
    productGatewayEnabled: on("PRODUCT_INTEGRATION_ENABLED"),
    mainProbe: mainUrl ? async () => (await require("./shared/config/mainDatabase").mainPrisma.$queryRaw`SELECT 1 AS up`).length === 1 : undefined,
    mailProbe: on("MAIL_ENABLED") ? async () => (await prisma.$queryRaw`SELECT to_regclass('public.mail_mailboxes') IS NOT NULL AS ok`)[0].ok === true : undefined,
  };
}

// Uses the existing Mail lifecycle service in-process; nothing is sent.
function createMailOffboarder({ prisma, env }) {
  let mail;
  return (input) => {
    if (mail === undefined) {
      const { loadMailConfig } = require("./modules/mail/mail.config");
      const config = loadMailConfig(env);
      mail = config.enabled ? require("./modules/mail/application").createMailApplication({ client: prisma, config, logger }) : null;
    }
    return require("./shared/mail/mail-lifecycle").offboardMailForAccount({ ...input, req: { app: { locals: { mail } } } });
  };
}

if (require.main === module) main().catch((error) => { logger.error(`[HQWorker] fatal: ${error.message}`); process.exit(1); });

module.exports = { main, createMailOffboarder, createProbes };
