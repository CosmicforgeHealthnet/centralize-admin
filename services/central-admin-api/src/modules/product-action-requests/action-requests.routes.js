"use strict";

// /api/product-action-requests — HQ product action requests (build plan C2).
//
//   POST   /                 create (EDIT on the product section)
//   GET    /?product_id=     list requests visible to the caller
//   GET    /:id              one request (?refresh=1 reads the owner receipt with recent MFA)
//   POST   /:id/approve      decide (independent leader, recent MFA)
//   POST   /:id/reject       decide (independent leader, recent MFA)
//   POST   /:id/cancel       requester withdraws a pending/approved request
//   POST   /:id/execute      requester runs the approved command once (recent MFA)

const express = require("express");
const ApiError = require("../../shared/utils/ApiError");

const MFA_WINDOW_MS = 5 * 60 * 1000;

/**
 * deps: { service, readiness, authenticate, requireAuthSchema, requireRecentMfa }
 */
function createActionRequestRouter({ service, readiness, authenticate, requireAuthSchema, requireRecentMfa }) {
  const router = express.Router();
  const recentMfa = requireRecentMfa(MFA_WINDOW_MS);
  const handle = (fn) => async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: await fn(req) });
    } catch (err) {
      return next(err);
    }
  };
  router.use(authenticate, requireAuthSchema, async (req, _res, next) => {
    try {
      if (!req.authSession || !req.authSession.id) throw new ApiError(403, "A verified staff session is required", [{ code: "SESSION_REQUIRED" }]);
      if (!(await readiness.isReady())) throw new ApiError(503, "Product action requests are not available yet", [{ code: "PRODUCT_ACTION_REQUESTS_NOT_READY", retryable: true }]);
      return next();
    } catch (err) {
      return next(err);
    }
  });
  router.post("/", handle((req) => service.create({ actor: req.adminUser, req, body: req.body || {} })));
  router.get("/", handle((req) => service.list({ actor: req.adminUser, query: req.query || {} })));
  router.get("/:id", (req, res, next) => req.query.refresh === "1" ? recentMfa(req, res, next) : next(),
    handle((req) => service.get({ actor: req.adminUser, req: req.query.refresh === "1" ? req : undefined, id: req.params.id })));
  router.post("/:id/approve", recentMfa, handle((req) => service.decide({ actor: req.adminUser, req, id: req.params.id, decision: "APPROVE", note: req.body && req.body.note })));
  router.post("/:id/reject", recentMfa, handle((req) => service.decide({ actor: req.adminUser, req, id: req.params.id, decision: "REJECT", note: req.body && req.body.note })));
  router.post("/:id/cancel", handle((req) => service.cancel({ actor: req.adminUser, req, id: req.params.id })));
  router.post("/:id/execute", recentMfa, handle((req) => service.execute({ actor: req.adminUser, req, id: req.params.id })));
  return router;
}

module.exports = { createActionRequestRouter, MFA_WINDOW_MS };
