"use strict";

// HQ Marketing referral campaigns for Karryam, wired to the Admin DB,
// effective access (section karryam/referral), audit, the product gateway's
// PIC client and the product action request service.

const { createReferralCampaignService } = require("./referral-campaigns.service");
const { createReferralCampaignStore } = require("./referral-campaigns.store");
const { createReferralCampaignRouter } = require("./referral-campaigns.routes");
const { loadReferralCampaignConfig } = require("./config");

const REFERRAL_CAMPAIGN_TABLES = Object.freeze(["karryam_referral_campaigns", "karryam_referral_campaign_revisions", "karryam_referral_campaign_terms", "karryam_referral_campaign_pushes"]);

function createKarryamReferralCampaigns({ picClient, actionRequests, env = process.env, deps = {} }) {
  const { prisma } = require("../../../shared/config/database");
  const logger = require("../../../shared/utils/logger");
  const auth = require("../../../shared/middlewares/auth.middleware");
  const { requireSection } = require("../../../shared/middlewares/rbac.middleware");
  const { createAuditLog } = require("../../../shared/middlewares/audit.middleware");
  const { createSchemaReadiness } = require("../../../shared/auth/schema-readiness");
  const readiness = deps.readiness || createSchemaReadiness({
    client: prisma, logger, tables: REFERRAL_CAMPAIGN_TABLES, label: "[KarryamReferralCampaigns]",
    missingMessage: "[KarryamReferralCampaigns] karryam_referral_campaign tables are not present (migration 20261206_karryam_referral_campaigns.sql not applied). Referral campaigns answer 503.",
  });
  const service = createReferralCampaignService({
    store: deps.store || createReferralCampaignStore(prisma),
    pic: picClient,
    actionRequests,
    config: deps.config || loadReferralCampaignConfig(env),
    audit: deps.audit || createAuditLog,
    now: deps.now,
  });
  const router = createReferralCampaignRouter({
    service, readiness,
    authenticate: deps.authenticate || auth.authenticate,
    requireAuthSchema: deps.requireAuthSchema || auth.requireAuthSchema,
    requireRecentMfa: deps.requireRecentMfa || auth.requireRecentMfa,
    requireSection: deps.requireSection || requireSection,
  });
  return { router, service, readiness };
}

module.exports = { createKarryamReferralCampaigns, REFERRAL_CAMPAIGN_TABLES };
