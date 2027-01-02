'use strict';

// Read-only staging check, piped into the running API container by
// ca-mail-staging-ops.sh --staging-evidence:
//   docker exec -i -w /app <container> node - < ca-staging-sections.js
//
// Every section of the running API still answers. All GET routes without an ID
// are read from the code of the image, so a new page is included by itself.
// Each must refuse a visitor without a session, and must not fail for a
// signed-in administrator. Only GET is sent; redirects are not followed. The
// administrator is synthetic, has no usable password and is closed at the end.
//
// Pages of the legacy Main database may fail only while that database really
// does not answer from here. 503 is how a switched-off or unreachable
// dependency reports itself, so those are listed, not hidden.
// Prints `CA_SECTIONS <json>`: paths and codes only.

const crypto = require('node:crypto');
const Router = require('router');

const PUBLIC = new Set(['/health', '/api/auth/google', '/api/auth/google/callback', '/api/auth/session', '/api/mail/v1/health/live', '/api/mail/v1/health/ready', '/api/mail/v1/openapi.json', '/api/payments/health', '/api/telemedicine/health', '/api/verification/health']);
const MAIN_DATABASE = /^\/api\/(admin\/ops|admin-settings|analytics|dashboard|healthnet|logistics|payments|rtc|support|telemedicine|users|audit-service|notifications-service|verification\/(doctors|labs|pharmacies|stuck-doctors|all|health))(\/|$)/;

// Express 5 keeps no readable mount path; note it while the app is built.
const MOUNT = Symbol('mount');
const use = Router.prototype.use;
Router.prototype.use = function noted(first, ...rest) {
  const before = this.stack.length;
  const result = use.call(this, first, ...rest);
  for (const layer of this.stack.slice(before)) layer[MOUNT] = typeof first === 'function' ? [''] : [first].flat();
  return result;
};

function readRoutes(app) {
  const found = new Set();
  const walk = (router, prefix) => {
    for (const layer of router.stack) {
      if (layer.route) {
        if (layer.route.methods.get) for (const path of [layer.route.path].flat()) found.add(`${prefix}${path}`.replace(/(.)\/$/, '$1'));
      } else if (layer.handle && layer.handle.stack) for (const path of layer[MOUNT] || ['']) walk(layer.handle, `${prefix}${path === '/' ? '' : path}`);
    }
  };
  walk(app.router, '');
  return [...found].filter((path) => path.startsWith('/') && !/[:*{]/.test(path)).sort();
}

async function main() {
  const { createApp } = require('./src/app');
  const { prisma } = require('./src/shared/config/database');
  const { mainPrisma } = require('./src/shared/config/mainDatabase');
  const { createSessionService } = require('./src/shared/auth/session.service');
  const origin = process.env.CA_SECTIONS_ORIGIN || `http://127.0.0.1:${process.env.PORT || 4000}`;
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const paths = readRoutes(createApp({ appLogger: quiet }));
  const mainDatabase = await Promise.race([
    Promise.resolve().then(() => mainPrisma.$queryRawUnsafe('SELECT 1')).then(() => true, () => false),
    new Promise((resolve) => { setTimeout(resolve, 15_000, false); }),
  ]);
  const sessions = createSessionService({ client: prisma });
  const id = crypto.randomUUID();
  const result = { ok: false, routes: paths.length, mainDatabase, statuses: {}, open: [], failed: [], unavailable: [], mainDatabaseDown: [] };
  await prisma.adminUser.create({ data: { id, email: `release-check-${id.slice(0, 8)}@staff.example.invalid`, name: 'Synthetic release check', password: 'no-password', tier: 'SUPER', status: 'ACTIVE', mustChangePassword: false } });
  try {
    const { accessToken } = await sessions.createSession(await prisma.adminUser.findUnique({ where: { id } }), { authMethod: 'PASSWORD', ipAddress: '127.0.0.1', userAgent: 'release-check', mfaVerified: true });
    const read = async (path, headers) => {
      try {
        const response = await fetch(origin + path, { headers: { ...headers, 'x-forwarded-for': `198.51.100.${crypto.randomInt(1, 255)}` }, redirect: 'manual', signal: AbortSignal.timeout(40_000) });
        await response.arrayBuffer();
        return response.status;
      } catch { return 599; }
    };
    const one = async (path) => {
      if (!PUBLIC.has(path)) {
        const visitor = await read(path, {});
        if (![401, 403, 404].includes(visitor)) result.open.push(`${path} ${visitor}`);
      }
      const status = await read(path, { authorization: `Bearer ${accessToken}` });
      const group = path.startsWith('/api/v1/hq/') ? 'hq' : 'existing';
      (result.statuses[group] ||= {})[status] = (result.statuses[group][status] || 0) + 1;
      if (status >= 500 && !mainDatabase && MAIN_DATABASE.test(path)) result.mainDatabaseDown.push(`${path} ${status}`);
      else if (status === 503) result.unavailable.push(path);
      else if (status >= 500 || status === 401 || status === 429) result.failed.push(`${path} ${status}`);
    };
    const queue = [...paths];
    await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await one(queue.shift()); }));
  } finally {
    await sessions.revokeAllForUser(id, 'RELEASE_CHECK_ENDED');
    await prisma.adminUser.update({ where: { id }, data: { status: 'INACTIVE' } });
  }
  result.syntheticSessionsOpen = await prisma.adminSession.count({ where: { adminUserId: id, revokedAt: null } });
  result.ok = !result.open.length && !result.failed.length && !result.syntheticSessionsOpen;
  return result;
}

main().then((r) => r, (error) => ({ ok: false, error: error.code || error.name })).then((r) => {
  process.stdout.write(`\nCA_SECTIONS ${JSON.stringify(r)}\n`, () => process.exit(0));
});
