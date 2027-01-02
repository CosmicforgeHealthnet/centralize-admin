"use strict";

// The same rule as the HTTP API: a token this service issued, a session that
// has not ended, and an active account. `still` repeats it for as long as the
// connection lives. It only reads, so an open tab never keeps a session alive.

const { verifyAccessToken } = require("../shared/utils/jwt.util");

const refuse = () => new Error("Session is not valid");

function socketAccess({ client, runtime } = {}) {
  const db = () => client || require("../shared/config/database").prisma;
  const check = async (decoded) => {
    const { ready, config } = await (runtime ? runtime() : require("../shared/auth").getAuthRuntime());
    if (decoded.sid) {
      const session = ready && await db().adminSession.findUnique({ where: { id: String(decoded.sid) } });
      const now = new Date();
      if (!session || session.adminUserId !== decoded.sub || session.revokedAt || session.absoluteExpiresAt <= now || session.idleExpiresAt <= now) throw refuse();
    } else if (config.mode === "cookie") throw refuse();
    const admin = await db().adminUser.findUnique({ where: { id: decoded.sub } });
    if (!admin || admin.status !== "ACTIVE") throw refuse();
    if (admin.passwordChangedAt && decoded.iat < Math.floor(admin.passwordChangedAt.getTime() / 1000)) throw refuse();
    return admin;
  };
  return async (token) => {
    const decoded = verifyAccessToken(token);
    return { admin: await check(decoded), still: () => check(decoded) };
  };
}

module.exports = { socketAccess };
