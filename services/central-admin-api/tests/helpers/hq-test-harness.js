"use strict";

// Real API for the HQ suites: the complete Express app, the real session and
// MFA tables, and a disposable PostgreSQL database built by replaying every
// reviewed migration. Only the file backend and malware scanner are local.
//
// With HQ_DEPLOYED_ORIGIN the same journeys run inside a deployed API
// container against that running API, its worker, its database, its evidence
// volume and its scanner. Nothing is started, replaced or dropped then, and
// every account and company made is synthetic.

const crypto = require("node:crypto");
const { replayVerify, dropDatabase } = require("../../scripts/social-operations/db-replay-verify");

const secret = () => crypto.randomBytes(32).toString("base64");
const BASE = "/api/v1/hq";
const silent = { info() {}, warn() {}, error() {}, debug() {} };

async function createDatabase() {
  const { Client } = require("pg");
  const template = process.env.HQ_TEST_TEMPLATE_URL;
  if (!template) return (await replayVerify({ keep: true })).replayUrl;
  const source = new URL(template);
  const name = `cosmicforge_social_replay_${Date.now()}${crypto.randomBytes(4).readUInt32BE(0)}`;
  const admin = new URL(template);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.href });
  await client.connect();
  await client.query(`CREATE DATABASE "${name}" TEMPLATE "${source.pathname.slice(1)}"`);
  await client.end();
  source.pathname = `/${name}`;
  return source.href;
}

async function start({ env: extra = {}, scanner, logger = silent, clock = null } = {}) {
  const deployed = process.env.HQ_DEPLOYED_ORIGIN;
  if (deployed) return { ...clients({ origin: deployed, ...deployedParts() }), deployed: true };
  const url = process.env.HQ_TEST_DATABASE_URL || await createDatabase();
  Object.assign(process.env, {
    DATABASE_URL: url, NODE_ENV: "test", ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET || secret(), ADMIN_JWT_REFRESH_SECRET: process.env.ADMIN_JWT_REFRESH_SECRET || secret(),
    AUTH_MFA_ENCRYPTION_KEYS: process.env.AUTH_MFA_ENCRYPTION_KEYS || `t1:${secret()}`, AUTH_SESSION_MODE: "dual", HQ_READS: "true", HQ_WRITES: "true", HQ_WORKER: "true", HQ_ENVIRONMENT: "STAGING", ...extra,
  });
  const { memoryBackend, createEncryptedStore } = require("../../src/modules/mail/storage/mail-storage");
  const { createMailEncryption } = require("../../src/modules/mail/security/mail-encryption.service");
  const { signatureScanner } = require("../../src/modules/mail/scanning/attachment-scanner");
  const storage = createEncryptedStore({ encryption: createMailEncryption({ keys: `h1:${secret()}` }), backend: memoryBackend() });
  const { prisma } = require("../../src/shared/config/database");
  const { createApp } = require("../../src/app");
  const hqOptions = { storage, scanner: scanner || signatureScanner(), logger, ...(clock ? { now: clock } : {}) };
  const app = createApp({ appLogger: logger, hqOptions });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return clients({ origin, url, prisma, app, storage, deps: app.locals.hq, async stop() {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); });
    await prisma.$disconnect();
    await dropDatabase(url).catch(() => {});
  } });
}

// The release under test, seen from inside its own container.
function deployedParts() {
  const { prisma } = require("../../src/shared/config/database");
  const deps = require("../../src/modules/hq").createHqDeps({ prisma });
  const live = deps.config.cohort[0] || null;
  if (deps.environment !== "STAGING") throw new Error("Deployed journeys run in staging only");
  if (new URL(process.env.DATABASE_URL).pathname === "/cosmicforge_admin" && !live) throw new Error("On the shared staging database HQ must be limited to the synthetic company");
  return { prisma, deps, url: process.env.DATABASE_URL, live, stop: () => prisma.$disconnect() };
}

function clients({ origin, url, prisma, app, storage, deps, live = null, stop }) {
  const { createSessionService } = require("../../src/shared/auth/session.service");
  const { encryptSecret, decodeBase32 } = require("../../src/shared/auth/mfa-core");
  const sessions = createSessionService({ client: prisma });

  async function account(name, { tier = "EMPLOYEE", mfa = true, status = "ACTIVE", ...data } = {}) {
    const id = crypto.randomUUID();
    await prisma.adminUser.create({ data: { id, email: `${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}-${id.slice(0, 6)}@staff.example.invalid`, password: "test-only-hash", name, tier, status, mustChangePassword: false, ...data } });
    if (mfa) await prisma.adminMfaEnrollment.create({ data: { adminUserId: id, enrolledAt: new Date(Date.now() - 86_400_000), secretEncrypted: encryptSecret(decodeBase32("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"), id), updatedAt: new Date() } });
    return id;
  }

  // HQ_COVERAGE_DIR collects which operations really succeeded or refused.
  const operations = require("../../src/modules/hq").operations;
  const list = (typeof operations === "function" ? operations() : operations).map((o) => ({ id: `${o.method} ${o.path}`, method: o.method, pattern: new RegExp(`^${o.path.replace(/\{[^}]+\}/g, "[^/]+")}$`), literal: !o.path.includes("{") }));
  const find = (method, path) => { const clean = path.split("?")[0]; const hits = list.filter((o) => o.method === method && o.pattern.test(clean)); return hits.find((o) => o.literal) || hits[0]; };
  const seen = new Map();
  // Rules a suite proved for one operation: { "POST /work": ["role", ...] }.
  const proven = {};
  const evidence = (id, rule) => { (proven[id] ||= new Set()).add(rule); };
  const covered = (method, path, status, root) => {
    if (!process.env.HQ_COVERAGE_DIR || root) return;
    const hit = find(method, path);
    if (hit) { const row = seen.get(hit.id) || { ok: 0, refused: 0 }; row[status < 300 ? "ok" : "refused"] += 1; seen.set(hit.id, row); }
  };

  // Every successful response is compared with the published OpenAPI shape.
  // HQ_SHAPES_DIR records new shapes instead (structure only, never values).
  const { infer, merge, difference } = require("../../src/modules/hq/openapi/shapes");
  const published = require("../../src/modules/hq/openapi/document").loadShapes();
  const learned = {};
  const documented = (method, path, response, json, root) => {
    if (root || response.status >= 300) return;
    const hit = find(method, path);
    if (!hit) return;
    if (process.env.HQ_SHAPES_DIR) {
      const was = learned[hit.id] || { status: [], data: null };
      learned[hit.id] = json ? { status: [...new Set([...was.status, response.status])].sort(), data: merge(was.data, infer(json.data)) } : { status: [response.status], binary: true };
      return;
    }
    const shape = published[hit.id];
    const problem = !shape ? "the operation has no documented response" : !shape.status.includes(response.status) ? `status ${response.status} is not documented` : json ? difference(shape.data, json.data) : null;
    if (problem) throw new Error(`${hit.id} differs from the OpenAPI document: ${problem}`);
  };

  // The first success of every command in a suite is checked for what a caller
  // cannot see: one receipt, one audit entry, and a repeat that changes nothing.
  const checked = new Set();
  const paired = new Set();
  const durable = async (client, method, path, { body, headers, ifMatch, key }, { response, json }) => {
    const hit = find(method, path);
    if (!hit || checked.has(hit.id)) return;
    checked.add(hit.id);
    const receipts = () => prisma.hqReceipt.findMany({ where: { key, method } });
    const [receipt, ...extra] = await receipts();
    const fault = (text) => { throw new Error(`${hit.id}: ${text}`); };
    if (!receipt || extra.length || receipt.status !== "COMMITTED" || receipt.httpStatus !== response.status) fault("the command left no committed receipt");
    evidence(hit.id, "receipt");
    const correlationId = response.headers.get("x-request-id");
    const trail = () => prisma.hqAuditEntry.count({ where: { correlationId, decision: "ALLOW" } });
    if (!correlationId || (await trail()) < 1) fault("the command left no audit entry");
    evidence(hit.id, "audit");
    const again = (version) => fetch(`${origin}${BASE}${path}`, { method, headers: { authorization: `Bearer ${client.token}`, ...(client.entity ? { "x-hq-entity": client.entity } : {}), ...(client.assignment ? { "x-hq-assignment": client.assignment } : {}), "content-type": "application/json", "idempotency-key": key, ...(version === undefined ? {} : { "if-match": `"${version}"` }), ...headers, "x-request-id": crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
    const total = () => prisma.hqReceipt.count();
    const before = await total();
    const repeat = await again(ifMatch);
    const answer = await repeat.json();
    // A command may end the caller's own access; then the repeat is refused.
    if (repeat.status === 401 || repeat.status === 403) evidence(hit.id, "replay-access-ended");
    else {
      if (repeat.status !== response.status || (answer.data?.id ?? null) !== (json?.data?.id ?? null)) fault(`a repeat answered ${repeat.status} ${JSON.stringify(answer).slice(0, 200)}`);
      evidence(hit.id, "replay");
      const other = await again(987654);
      const refused = await other.json();
      if (other.status !== 409 || refused.code !== "DUPLICATE_KEY_BODY") fault(`a reused key answered ${other.status} ${refused.code}`);
      evidence(hit.id, "key-reuse");
    }
    if ((await receipts()).length !== 1 || (await total()) < before) fault("a repeat changed the receipts");
  };

  // Client for one signed-in account. `entity` and `assignment` only select.
  async function signIn(accountId, { entity = null, assignment = null, mfa = true } = {}) {
    const user = await prisma.adminUser.findUnique({ where: { id: accountId } });
    const made = await sessions.createSession(user, { authMethod: "PASSWORD", ipAddress: "203.0.113.9", userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0", mfaVerified: mfa });
    const client = { accountId, sessionId: made.session.id, token: made.accessToken, refresh: made.refreshToken, entity, assignment };
    client.raw = async (method, path, { body, headers = {}, key, ifMatch, root = false } = {}) => {
      const write = !["GET", "HEAD"].includes(method);
      const sent = {
        authorization: `Bearer ${client.token}`, "x-forwarded-for": `198.51.${crypto.randomInt(256)}.${crypto.randomInt(256)}`, ...(client.entity ? { "x-hq-entity": client.entity } : {}), ...(client.assignment ? { "x-hq-assignment": client.assignment } : {}),
        ...(write ? { "idempotency-key": key || crypto.randomUUID() } : {}), ...(ifMatch === undefined ? {} : { "if-match": `"${ifMatch}"` }), ...(body !== undefined && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}), ...headers,
      };
      const response = await fetch(`${origin}${root ? "" : BASE}${path}`, { method, headers: sent, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
      const buffer = Buffer.from(await response.arrayBuffer());
      let json = null;
      try { json = JSON.parse(buffer.toString("utf8")); } catch { /* binary or empty */ }
      covered(method, path, response.status, root);
      documented(method, path, response, json, root);
      if (write && !root && response.status < 300) await durable(client, method, path, { body, headers, ifMatch, key: sent["idempotency-key"] }, { response, json });
      return { status: response.status, headers: response.headers, body: json, data: json?.data, meta: json?.meta, code: json?.code || json?.errors?.[0]?.code || null, buffer };
    };
    const expectOk = async (method, path, options = {}) => {
      const hit = method === "GET" ? null : find(method, path);
      let result;
      if (hit && !paired.has(hit.id)) {
        // The first call of every command is sent twice at once with one key.
        const key = options.key || crypto.randomUUID();
        const [one, two] = await Promise.all([client.raw(method, path, { ...options, key }), client.raw(method, path, { ...options, key })]);
        result = one;
        if (one.status < 300) {
          const count = await prisma.hqReceipt.count({ where: { key, method } });
          if (two.status !== one.status || (two.data?.id ?? null) !== (one.data?.id ?? null) || count !== 1) throw new Error(`${hit.id}: two identical commands at once answered ${one.status} and ${two.status} ${JSON.stringify(two.body).slice(0, 200)} with ${count} receipts`);
          paired.add(hit.id);
          evidence(hit.id, "parallel");
        }
      } else result = await client.raw(method, path, options);
      if (result.status >= 300) throw new Error(`${method} ${path} -> ${result.status} ${JSON.stringify(result.body)}`);
      return result.data;
    };
    client.get = (path, options) => expectOk("GET", path, options);
    client.post = (path, body, ifMatch, options = {}) => expectOk("POST", path, { body, ...(ifMatch === undefined ? {} : { ifMatch }), ...options });
    client.patch = (path, body, ifMatch, options = {}) => expectOk("PATCH", path, { body, ifMatch, ...options });
    client.put = (path, body, ifMatch, options = {}) => expectOk("PUT", path, { body, ...(ifMatch === undefined ? {} : { ifMatch }), ...options });
    client.delete = (path, ifMatch, options = {}) => expectOk("DELETE", path, { ...(ifMatch === undefined ? {} : { ifMatch }), ...options });
    client.fail = async (method, path, options) => {
      const result = await client.raw(method, path, options);
      if (result.status < 400) throw new Error(`${method} ${path} unexpectedly succeeded: ${JSON.stringify(result.body)}`);
      return result;
    };
    return client;
  }

  // What became of work that was only accepted at first: approved commands
  // that were applied, and background results.
  const outcomes = async () => {
    for (const e of await prisma.hqExecution.findMany({ where: { state: "SUCCEEDED" } })) {
      const version = await prisma.hqRequestVersion.findUnique({ where: { id: e.requestVersionId } });
      const op = version?.normalizedPayload?.fields?.operation;
      if (op) evidence(op, "approved-execution");
    }
    const resources = require("../../src/shared/hq/resources");
    for (const r of await prisma.hqReceipt.findMany({ where: { httpStatus: 202, responseType: { not: "REQUEST" } } })) {
      const op = find(r.method, r.routeTarget.replace(/^.*\/hq(?=\/)/, ""));
      const resource = r.responseType && resources.get(r.responseType);
      const row = resource?.status && await prisma[resource.delegate].findUnique({ where: { id: r.responseId } });
      if (op && row) evidence(op.id, `later:${r.responseType}:${row[resource.status]}`);
    }
  };

  return { evidence, prisma, app, origin, deps, storage, sessions, account, signIn, url, live, async close() {
    if (process.env.HQ_SHAPES_DIR) require("node:fs").writeFileSync(require("node:path").join(process.env.HQ_SHAPES_DIR, `${crypto.randomUUID()}.json`), JSON.stringify(learned));
    if (process.env.HQ_COVERAGE_DIR) await outcomes().catch((error) => { console.error("coverage outcomes", error.message); });
    if (process.env.HQ_COVERAGE_DIR) require("node:fs").writeFileSync(require("node:path").join(process.env.HQ_COVERAGE_DIR, `${crypto.randomUUID()}.json`), JSON.stringify({ suite: require("node:path").basename(process.argv[1] || "unknown"), seen: [...seen], proven: Object.fromEntries(Object.entries(proven).map(([k, v]) => [k, [...v]])) }));
    await stop();
  } };
}

module.exports = { start, createDatabase, silent, BASE };
