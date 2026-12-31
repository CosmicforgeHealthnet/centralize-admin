"use strict";

// /api/verification/inbox — HQ verification inbox (plan C6, Wave 2 HQ3).
//
//   GET  /meta                       products, filters and queue counts      (section VIEW)
//   GET  /cases                      one queue: ?product_id&source_service&subject_type&case_kind&status&limit&cursor (VIEW)
//   GET  /profiles                   pages of vendors/people with every case: ?product_id&subject_type&case_kind&status&sort&submitted_since&q&page&page_size (VIEW)
//   GET  /cases/:id                  one case and its HQ decisions            (VIEW)
//   POST /sync                       mirror one product's cases               (VIEW)
//   POST /cases/:id/decisions        APPROVE | REJECT | REQUEST_MORE_INFO | SUSPEND | REOPEN_CASE (EDIT, recent MFA)
//   POST /decisions/:id/execute      retired execution route refuses replay (EDIT, recent MFA)
//   POST /decisions/:id/readback     product operation readback + case re-read (VIEW)
//
// Every route passes a section gate (VIEW or EDIT on the verification
// section of at least one governed product; the service then checks the
// exact product of each case) and every action is audited by the service.

const express = require("express");
const ApiError = require("../../../shared/utils/ApiError");

const MFA_WINDOW_MS = 5 * 60 * 1000;

/**
 * deps: { service, readiness, authenticate, requireAuthSchema, requireRecentMfa, requireSection }
 * requireSection(mode): express middleware for the verification section gate.
 */
function createInboxRouter({ service, readiness, authenticate, requireAuthSchema, requireRecentMfa, requireSection }) {
  const router = express.Router();
  const recentMfa = requireRecentMfa(MFA_WINDOW_MS);
  const view = requireSection("VIEW");
  const edit = requireSection("EDIT");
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
      if (!(await readiness.isReady())) throw new ApiError(503, "The verification inbox is not available yet", [{ code: "VERIFICATION_INBOX_NOT_READY", retryable: true }]);
      return next();
    } catch (err) {
      return next(err);
    }
  });
  router.get("/meta", view, handle((req) => service.meta({ actor: req.adminUser })));
  router.get("/cases", view, handle((req) => service.list({ actor: req.adminUser, query: req.query || {} })));
  router.get("/profiles", view, handle((req) => service.profiles({ actor: req.adminUser, query: req.query || {} })));
  router.get("/cases/:id", view, handle((req) => service.get({ actor: req.adminUser, req, id: req.params.id })));
  router.post("/sync", view, handle((req) => service.sync({ actor: req.adminUser, req, body: req.body || {} })));
  router.post("/cases/:id/decisions", edit, recentMfa, handle((req) => service.decide({ actor: req.adminUser, req, id: req.params.id, body: req.body || {} })));
  router.post("/decisions/:id/execute", edit, recentMfa, handle((req) => service.execute({ actor: req.adminUser, req, id: req.params.id })));
  router.post("/decisions/:id/readback", view, handle((req) => service.readback({ actor: req.adminUser, req, id: req.params.id })));
  return router;
}

module.exports = { createInboxRouter, MFA_WINDOW_MS };
