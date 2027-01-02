"use strict";

// Prisma persistence for HQ Karryam referral campaigns (manual migration
// 20261206_karryam_referral_campaigns.sql). Revisions, terms and pushes are
// append-only; the campaign row only moves its current pointers forward by
// compare-and-set.

function createReferralCampaignStore(client) {
  return {
    // New campaign and its first revision, atomically. Returns { campaign, revision }
    // or null when the code is already taken.
    async createCampaign({ code, content, contentSha256, note, actorId }) {
      try {
        return await client.$transaction(async (tx) => {
          const campaign = await tx.karryamReferralCampaign.create({ data: { code, currentRevision: 1, createdBy: actorId, updatedBy: actorId } });
          const revision = await tx.karryamReferralCampaignRevision.create({ data: { campaignId: campaign.id, revision: 1, content, contentSha256, note, createdBy: actorId } });
          return { campaign, revision };
        });
      } catch (err) {
        if (err && err.code === "P2002") return null;
        throw err;
      }
    },

    // Appends revision base+1 if the draft is still at base. Returns the new
    // revision, or null on a concurrent edit.
    async appendRevision({ campaignId, baseRevision, content, contentSha256, note, actorId }) {
      return client.$transaction(async (tx) => {
        const moved = await tx.karryamReferralCampaign.updateMany({ where: { id: campaignId, currentRevision: baseRevision }, data: { currentRevision: baseRevision + 1, updatedBy: actorId } });
        if (moved.count !== 1) return null;
        return tx.karryamReferralCampaignRevision.create({ data: { campaignId, revision: baseRevision + 1, content, contentSha256, note, createdBy: actorId } });
      });
    },

    async appendTerms({ campaignId, baseTermsRevision, title, body, contentSha256, requiresAcceptance, actorId }) {
      return client.$transaction(async (tx) => {
        const next = (baseTermsRevision || 0) + 1;
        const moved = await tx.karryamReferralCampaign.updateMany({ where: { id: campaignId, currentTermsRevision: baseTermsRevision }, data: { currentTermsRevision: next, updatedBy: actorId } });
        if (moved.count !== 1) return null;
        return tx.karryamReferralCampaignTerms.create({ data: { campaignId, revision: next, title, body, contentSha256, requiresAcceptance, createdBy: actorId } });
      });
    },

    findById: (id) => client.karryamReferralCampaign.findUnique({ where: { id } }),
    findByCode: (code) => client.karryamReferralCampaign.findUnique({ where: { code } }),
    list: ({ limit = 100 } = {}) => client.karryamReferralCampaign.findMany({ orderBy: { updatedAt: "desc" }, take: limit }),
    listByCodes: (codes) => client.karryamReferralCampaign.findMany({ where: { code: { in: codes } } }),
    revision: (campaignId, revision) => client.karryamReferralCampaignRevision.findUnique({ where: { campaignId_revision: { campaignId, revision } } }),
    revisions: (campaignId, { limit = 50 } = {}) => client.karryamReferralCampaignRevision.findMany({ where: { campaignId }, orderBy: { revision: "desc" }, take: limit }),
    terms: (campaignId, revision) => client.karryamReferralCampaignTerms.findUnique({ where: { campaignId_revision: { campaignId, revision } } }),
    termsList: (campaignId, { limit = 50 } = {}) => client.karryamReferralCampaignTerms.findMany({ where: { campaignId }, orderBy: { revision: "desc" }, take: limit }),
    pushes: (campaignId, { limit = 50 } = {}) => client.karryamReferralCampaignPush.findMany({ where: { campaignId }, orderBy: { createdAt: "desc" }, take: limit }),
    recordPush: (data) => client.karryamReferralCampaignPush.create({ data }),
  };
}

module.exports = { createReferralCampaignStore };
