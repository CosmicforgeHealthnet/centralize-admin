"use strict";

// Signed list cursors. A cursor is valid only for the same actor, entity,
// assignment, filters, sort and permission epoch, and expires after an hour.

const crypto = require("node:crypto");
const { hqError } = require("./request-errors");
const { digest } = require("./values");

const TTL_MS = 60 * 60 * 1000;

function secret(env = process.env) {
  const base = env.HQ_CURSOR_SECRET || env.ADMIN_JWT_SECRET;
  if (!base) throw hqError("POLICY_UNAVAILABLE");
  return crypto.createHmac("sha256", base).update("hq-cursor-v1").digest();
}
const sign = (body, env) => crypto.createHmac("sha256", secret(env)).update(body).digest("base64url");
const binding = ({ actor, route, filters, sort }) =>
  digest({ p: actor.personId, e: actor.entityId, a: actor.assignment?.id || null, epoch: actor.epoch, route, filters, sort });

function encodeCursor(context, last, { now = Date.now(), env } = {}) {
  const body = Buffer.from(JSON.stringify({ b: binding(context), l: last, x: now + TTL_MS })).toString("base64url");
  return `${body}.${sign(body, env)}`;
}

function decodeCursor(context, cursor, { now = Date.now(), env } = {}) {
  const [body, mac, extra] = String(cursor).split(".");
  if (!body || !mac || extra !== undefined) throw hqError("CURSOR_INVALID");
  const expected = Buffer.from(sign(body, env));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw hqError("CURSOR_INVALID");
  const value = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (value.x < now || value.b !== binding(context)) throw hqError("CURSOR_INVALID");
  return value.l;
}

// Unguessable one-use token derived from its row, so a repeated request can
// return it without the service ever storing it in clear.
const handle = (kind, id, env) => `${id}.${sign(`${kind}:${id}`, env)}`;

module.exports = { handle, encodeCursor, decodeCursor };
