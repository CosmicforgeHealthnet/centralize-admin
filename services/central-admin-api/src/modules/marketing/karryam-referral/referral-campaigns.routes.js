"use strict";

// /api/marketing/karryam/referral-campaigns - HQ Marketing referral campaigns
// for Karryam (build plan C7, Wave 2 HQ4). Section karryam/referral:
// VIEW reads, EDIT drafts and pushes. Pushing also needs a recent MFA.
//
//   GET    /                          HQ drafts
//   POST   /                          new draft (revision 1)
//   GET    /live                      live Karryam campaigns, linked to HQ drafts
//   GET    /programme                 live referral programme summary
//   GET    /:id                       draft, current revision, history, terms, pushes
//   POST   /:id/revisions             new immutable revision
//   GET    /:id/revisions/:revision   one revision with its full text
//   POST   /:id/terms                 new terms and conditions draft
//   GET    /:id/terms/:revision       one terms draft
//   POST   /:id/push                  send one action to Karryam (direct or for approval)
//   GET    /:id/live                  live campaign joined with HQ text by digest
//   GET    /:id/performance           live budget, spend and referral counters
//   GET    /:id/leaderboard           live ranked entries

const express = require("express");
const ApiError = require("../../../shared/utils/ApiError");

const MFA_WINDOW_MS = 5 * 60 * 1000;

/**
 * deps: { service, readiness, authenticate, requireAuthSchema, requireRecentMfa, requireSection }
 */
function createReferralCampaignRouter({ service, readiness, authenticate, requireAuthSchema, requireRecentMfa, requireSection }) {
  const router = express.Router();
  const view = requireSection("karryam", "referral", "VIEW");
  const edit = requireSection("karryam", "referral", "EDIT");
  const recentMfa = requireRecentMfa(MFA_WINDOW_MS);
  const int = (value) => (/^[1-9][0-9]{0,8}$/.test(String(value)) ? Number(value) : NaN);
  const handle = (fn, status = 200) => async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      return res.status(status).json({ success: true, data: await fn(req) });
    } catch (err) {
      return next(err);
    }
  };
  router.use(authenticate, requireAuthSchema, async (req, _res, next) => {
    try {
      if (!req.authSession || !req.authSession.id) throw new ApiError(403, "A verified staff session is required", [{ code: "SESSION_REQUIRED" }]);
      if (!(await readiness.isReady())) throw new ApiError(503, "Referral campaigns are not available yet", [{ code: "KARRYAM_REFERRAL_CAMPAIGNS_NOT_READY", retryable: true }]);
      return next();
    } catch (err) {
      return next(err);
    }
  });
  const ctx = (req) => ({ actor: req.adminUser, req, id: req.params.id, body: req.body || {} });
  router.get("/", view, handle(() => service.list()));
  router.post("/", edit, handle((req) => service.create(ctx(req)), 201));
  router.get("/live", view, handle((req) => service.liveList(ctx(req))));
  router.get("/programme", view, handle((req) => service.programme(ctx(req))));
  router.get("/:id", view, handle((req) => service.get(ctx(req))));
  router.post("/:id/revisions", edit, handle((req) => service.revise(ctx(req)), 201));
  router.get("/:id/revisions/:revision", view, handle((req) => service.getRevision({ id: req.params.id, revision: int(req.params.revision) })));
  router.post("/:id/terms", edit, handle((req) => service.draftTerms(ctx(req)), 201));
  router.get("/:id/terms/:revision", view, handle((req) => service.getTerms({ id: req.params.id, revision: int(req.params.revision) })));
  router.post("/:id/push", edit, recentMfa, handle((req) => service.push(ctx(req))));
  router.get("/:id/live", view, handle((req) => service.liveDetail(ctx(req))));
  router.get("/:id/performance", view, handle((req) => service.performance(ctx(req))));
  router.get("/:id/leaderboard", view, handle((req) => service.leaderboard(ctx(req))));
  return router;
}

module.exports = { createReferralCampaignRouter, MFA_WINDOW_MS };
