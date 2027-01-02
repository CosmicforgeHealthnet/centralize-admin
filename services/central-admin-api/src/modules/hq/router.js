"use strict";

// HTTP adapter for the operation registry. Order per request: schema and
// switches, session, strict input, one authorization path, fresh MFA, run.

const express = require("express");
const ApiResponse = require("../../shared/utils/ApiResponse");
const { hqError, notFound } = require("../../shared/hq/request-errors");
const { runCommand, auditRow } = require("../../shared/hq/mutation");
const { HqContext } = require("../../shared/hq/context");
const { resolveActor } = require("../../shared/auth/hq-actor");
const { policyFor } = require("../../shared/auth/hq-policy");
const { hasRecentMfa } = require("../../shared/middlewares/auth.middleware");
const { operations } = require("./registry");
const { t } = require("../../shared/hq/values");

const DENIALS = new Set(["SCOPE_DENIED", "CONFLICT_OF_DUTY", "RESOURCE_NOT_FOUND", "MFA_STEP_UP_REQUIRED", "RETENTION_PROTECTED"]);

function parse(schema, value, where) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = [...issue.path, ...(issue.code === "unrecognized_keys" ? issue.keys.slice(0, 1) : [])].join(".") || where;
  throw hqError("INVALID_INPUT", issue.code === "unrecognized_keys" ? "An unsupported field was sent" : `${field}: ${String(issue.message).slice(0, 160)}`, { field: field.slice(0, 120) });
}

// Duplicate keys are rejected from the raw URL: the shared query middleware
// keeps only the last value, which would hide a second conflicting filter.
function rawQuery(req) {
  const params = new URLSearchParams(String(req.originalUrl || "").split(/\?(.*)/s)[1] || "");
  const out = {};
  for (const [key, value] of params) {
    if (Object.hasOwn(out, key)) throw hqError("INVALID_INPUT", "A filter was sent more than once", { field: key.slice(0, 80) });
    out[key] = value;
  }
  return out;
}

function selector(req, name) {
  const value = req.get(name);
  if (value === undefined || value === "") return null;
  if (!t.id.safeParse(value).success) throw hqError("INVALID_INPUT", `${name} is not valid`, { field: name });
  return value;
}

function preconditions(req, operation) {
  const key = req.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) throw hqError("INVALID_INPUT", "Send an Idempotency-Key of 16 to 128 safe characters", { field: "Idempotency-Key" });
  const header = req.get("if-match");
  if (header !== undefined && !/^"\d{1,9}"$/.test(header)) throw hqError("INVALID_INPUT", "If-Match must be a quoted version", { field: "If-Match" });
  if (operation.match && header === undefined) throw hqError("PRECONDITION_REQUIRED");
  return { idempotencyKey: key, ifMatch: header === undefined ? null : Number(header.slice(1, -1)) };
}

const locationOf = (operation, data) => {
  const base = { "/work/{id}/children": "/work", "/meetings/{id}/motions": "/motions", "/bodies/{id}/seats": "/seats", "/requests/{id}/revise": "/requests", "/requests/{id}/appeal": "/requests", "/executions/{id}/correct": "/requests" }[operation.path] || operation.path;
  return data?.id && !base.includes("{") ? `/api/v1/hq${base}/${data.id}` : null;
};

function createHqRouter({ deps, authenticate, requireAuthSchema, limiter }) {
  const router = express.Router();
  const { prisma, config } = deps;

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  router.use(async (req, _res, next) => {
    try {
      const write = !["GET", "HEAD"].includes(req.method);
      if (!config.reads || (write && !config.writes)) throw hqError("POLICY_UNAVAILABLE", write && config.reads ? "HQ changes are not enabled in this environment" : "HQ is not enabled in this environment");
      if (!(await deps.schema.isReady())) throw hqError("POLICY_UNAVAILABLE", "HQ data is not ready in this environment", { retryable: true });
      next();
    } catch (error) {
      next(error);
    }
  });
  router.use(requireAuthSchema, (req, res, next) => authenticate(req, res, (error) => {
    if (error && error.statusCode === 401 && !error.code) return next(hqError("SESSION_REQUIRED"));
    return next(error);
  }));
  if (limiter) router.use(limiter);
  router.use((req, _res, next) => {
    if (req.adminUser.status !== "ACTIVE" || !req.authSession?.id) return next(hqError("SESSION_REQUIRED", "Sign in again to use HQ"));
    if (req.authSession.mfaEnrolled !== true) return next(hqError("MFA_STEP_UP_REQUIRED", "Set up two-factor authentication to use HQ"));
    return next();
  });

  for (const operation of operations) {
    const path = operation.path.replace(/\{(\w+)\}/g, ":$1");
    router[operation.method.toLowerCase()](path, async (req, res, next) => {
      let hq = null;
      try {
        const params = parse(operation.params, { ...req.params }, "path");
        const query = parse(operation.query, rawQuery(req), "query");
        const identity = { adminUserId: req.adminUser.id, authSession: req.authSession, entityId: selector(req, "x-hq-entity"), assignmentId: selector(req, "x-hq-assignment") };
        if (identity.entityId && config.cohort.length && !config.cohort.includes(identity.entityId)) throw hqError("POLICY_UNAVAILABLE", "HQ is not enabled for this company yet");
        const requireMfa = () => {
          if (operation.mfa && !hasRecentMfa(req.authSession, config.mfaMaxAgeMs)) throw hqError("MFA_STEP_UP_REQUIRED");
        };

        if (operation.write) {
          if (operation.hasBody && !req.is("application/json") && Number(req.get("content-length") || 0) > 0) throw hqError("INVALID_INPUT", "Send application/json", { field: "Content-Type" });
          const conditions = preconditions(req, operation);
          const body = operation.hasBody ? parse(operation.body, req.body ?? {}, "body") : null;
          if (!operation.hasBody && req.body && Object.keys(req.body).length) throw hqError("INVALID_INPUT", "This operation does not accept a body", { field: "body" });
          const routeTarget = req.originalUrl.split("?")[0].replace(/^.*\/api\/v1\/hq/, "");
          hq = await readContext(req, operation, identity);
          if (!hq.policy.has(operation.action)) throw hqError("SCOPE_DENIED");
          requireMfa();
          const result = await runCommand({ prisma, op: operation, identity: { ...identity, entityId: hq.actor.entityId, assignmentId: identity.assignmentId }, request: { params, query, body, ...conditions, routeTarget, headers: {}, req }, deps, correlationId: req.correlationId });
          for (const task of result.after || []) await task();
          if (result.data.version) res.setHeader("ETag", `"${result.data.version}"`);
          if (result.httpStatus === 201) {
            const location = locationOf(operation, result.data);
            if (location) res.setHeader("Location", location);
          }
          if (result.httpStatus === 202 && result.data.statusUrl) res.setHeader("Location", result.data.statusUrl);
          return ApiResponse.success(res, result.httpStatus, result.httpStatus === 201 ? "Created" : result.httpStatus === 202 ? "Accepted" : "Success", result.data);
        }

        if (operation.entity === false) {
          const now = await deps.now(prisma);
          hq = { actor: null, now, correlationId: req.correlationId, deps, db: prisma, op: operation, diff: {} };
          const result = await operation.run(hq, { params, query, identity, req });
          return ApiResponse.success(res, 200, "Success", result.data ?? result, result.meta);
        }
        hq = await readContext(req, operation, identity);
        if (!hq.policy.has(operation.action)) throw hqError("SCOPE_DENIED");
        requireMfa();
        const row = operation.resource && operation.subject && params.id ? await hq.load(operation.resource, params.id, { action: operation.action }) : null;
        const result = await operation.run(hq, { params, query, req, res }, row);
        if (operation.mfa || operation.auditRead) {
          await prisma.hqAuditEntry.create({ data: auditRow(hq, { decision: "ALLOW", reasonCode: "READ", resourceType: operation.resource, resourceId: params.id, departmentId: row?.departmentId }) });
        }
        if (result?.stream) return result.stream(res);
        const isEnvelope = result && typeof result === "object" && "items" in result && "meta" in result && Object.keys(result).length === 2;
        const data = isEnvelope ? { items: result.items } : result?.data ?? result;
        const meta = isEnvelope ? result.meta : result?.data ? result.meta : undefined;
        if (data?.version) res.setHeader("ETag", `"${data.version}"`);
        return ApiResponse.success(res, 200, "Success", data, meta);
      } catch (error) {
        const failure = translate(error);
        if (hq?.actor && DENIALS.has(failure.code)) {
          // Written before the answer, so a refusal is never seen without its record.
          await prisma.hqAuditEntry.create({ data: auditRow({ ...hq, diff: {}, actor: hq.actor, op: operation }, { decision: "DENY", reasonCode: failure.code, resourceType: operation.resource, resourceId: req.params.id }) })
            .catch((cause) => deps.logger?.error?.("HQ denial audit failed", { code: cause?.code }));
        }
        return next(failure);
      }
    });
  }

  // Undocumented methods and paths are refused after authentication.
  router.use((_req, _res, next) => next(notFound()));

  async function readContext(req, operation, identity) {
    const now = await deps.now(prisma);
    const actor = await resolveActor(prisma, { ...identity, now });
    if (config.cohort.length && !config.cohort.includes(actor.entityId)) throw hqError("POLICY_UNAVAILABLE", "HQ is not enabled for this company yet");
    const policy = await policyFor(prisma, actor, deps);
    return new HqContext({ db: prisma, op: operation, actor, policy, now, correlationId: req.correlationId, deps });
  }
  return router;
}

// Database-level guards surface as stable HQ codes without internal detail.
function translate(error) {
  if (error?.code === "P2002") return hqError("CONFLICTING_TERM", "An item with the same identity already exists");
  if (error?.code === "P2003") return hqError("INVALID_SCOPE", "A referenced item is not available in this company");
  const database = error?.cause?.originalCode || error?.meta?.driverAdapterError?.cause?.originalCode || error?.meta?.code;
  if (database === "23514") return hqError("INVALID_TRANSITION", "The change breaks a protected rule");
  if (database === "23001") return hqError("RETENTION_PROTECTED");
  return error;
}

module.exports = { createHqRouter, translate };
