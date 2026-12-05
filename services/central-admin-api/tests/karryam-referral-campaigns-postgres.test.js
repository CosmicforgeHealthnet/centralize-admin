"use strict";

// Karryam referral campaigns on real PostgreSQL: the Prisma store, revision
// and terms compare-and-set under concurrency, the append-only triggers and
// the integrity constraints. Needs KARRYAM_REFERRAL_TEST_DATABASE_URL pointing
// at a disposable database that already has the manual migrations applied
// (for example the database kept by
// `node scripts/social-operations/db-replay-verify.js --keep`).
// The test never creates or drops databases.

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const URL_ = process.env.KARRYAM_REFERRAL_TEST_DATABASE_URL || "";
const skip = !URL_ && "KARRYAM_REFERRAL_TEST_DATABASE_URL not set (migrated disposable PostgreSQL required)";

test("store, compare-and-set, append-only records and constraints on PostgreSQL", { skip, timeout: 60000 }, async (t) => {
  const { PrismaClient } = require("../src/generated/admin-client");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const { createReferralCampaignStore } = require("../src/modules/marketing/karryam-referral/referral-campaigns.store");
  const Content = require("../src/modules/marketing/karryam-referral/campaign-content");
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL_ }) });
  await client.$connect();
  t.after(() => client.$disconnect());
  const store = createReferralCampaignStore(client);
  const code = "PG" + randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
  const content = Content.normalizeContent({ name: "Postgres", audience: "BOTH", starts_at: "2026-12-20T00:00:00Z", ends_at: "2027-01-20T00:00:00Z", budget_kobo: 1000, prizes: "Top 3 win" });
  const sha = Content.contentFingerprint(content);

  const created = await store.createCampaign({ code, content, contentSha256: sha, note: null, actorId: "mkt-pg" });
  assert.equal(created.revision.revision, 1);
  assert.deepEqual((await store.revision(created.campaign.id, 1)).content, content);
  assert.equal(await store.createCampaign({ code, content, contentSha256: sha, note: null, actorId: "mkt-pg" }), null, "codes are unique");
  const id = created.campaign.id;

  // Four concurrent saves on revision 1: exactly one wins.
  const saves = await Promise.all([1, 2, 3, 4].map((n) => store.appendRevision({ campaignId: id, baseRevision: 1, content: { ...content, name: `v${n}` }, contentSha256: sha, note: null, actorId: "mkt-pg" })));
  assert.equal(saves.filter(Boolean).length, 1);
  assert.equal((await store.findById(id)).currentRevision, 2);
  assert.deepEqual((await store.revisions(id)).map((r) => r.revision), [2, 1]);

  const body = "1. Rules apply.\n2. Be fair.";
  const terms = await Promise.all([1, 2].map(() => store.appendTerms({ campaignId: id, baseTermsRevision: null, title: "Terms", body, contentSha256: Content.termsDigest(body), requiresAcceptance: true, actorId: "mkt-pg" })));
  assert.equal(terms.filter(Boolean).length, 1, "terms revisions are compare-and-set too");
  assert.equal((await store.findById(id)).currentTermsRevision, 1);

  const push = await store.recordPush({ campaignId: id, action: "CREATE_CAMPAIGN_DRAFT", revision: 2, termsRevision: null, commandId: randomUUID(), commandDigest: "sha256:" + "a".repeat(64), expectedVersion: 0, mode: "DIRECT", outcome: "SUBMITTED", httpStatus: 200, createdBy: "mkt-pg" });
  assert.equal((await store.pushes(id))[0].id, push.id);

  // Append-only evidence.
  const appendOnly = /append-only/;
  await assert.rejects(() => client.karryamReferralCampaignRevision.update({ where: { id: created.revision.id }, data: { note: "edited" } }), appendOnly);
  await assert.rejects(() => client.karryamReferralCampaignRevision.delete({ where: { id: created.revision.id } }), appendOnly);
  await assert.rejects(() => client.karryamReferralCampaignTerms.updateMany({ where: { campaignId: id }, data: { body: "changed" } }), appendOnly);
  await assert.rejects(() => client.karryamReferralCampaignPush.update({ where: { id: push.id }, data: { outcome: "FAILED" } }), appendOnly);
  await assert.rejects(() => client.karryamReferralCampaign.delete({ where: { id } }), /Foreign key|FK_karryam_referral_campaign|violates/i);

  // Integrity constraints.
  const refused = (fn, name) => assert.rejects(fn, new RegExp(name));
  await refused(() => client.karryamReferralCampaign.create({ data: { code: "lower-case", currentRevision: 1, createdBy: "x", updatedBy: "x" } }), "CHK_karryam_referral_campaigns_code");
  await refused(() => client.karryamReferralCampaignRevision.create({ data: { campaignId: id, revision: 9, content, contentSha256: "XYZ".padEnd(64, "0"), createdBy: "x" } }), "CHK_karryam_referral_campaign_revisions_digest");
  await refused(() => client.karryamReferralCampaignTerms.create({ data: { campaignId: id, revision: 9, title: "T", body: "x".repeat(6001), contentSha256: "a".repeat(64), requiresAcceptance: false, createdBy: "x" } }), "CHK_karryam_referral_campaign_terms_body");
  const pushBase = { campaignId: id, action: "ACTIVATE_CAMPAIGN", commandId: randomUUID(), commandDigest: "sha256:" + "b".repeat(64), expectedVersion: 1, outcome: "AWAITING_APPROVAL", createdBy: "x" };
  await refused(() => client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "APPROVAL" } }), "CHK_karryam_referral_campaign_pushes_request");
  await refused(() => client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "DIRECT", actionRequestId: randomUUID() } }), "CHK_karryam_referral_campaign_pushes_request");
  await refused(() => client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "SIDEWAYS" } }), "CHK_karryam_referral_campaign_pushes_mode");
  await refused(() => client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "DIRECT", outcome: "MAYBE" } }), "CHK_karryam_referral_campaign_pushes_outcome");
  await refused(() => client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "DIRECT", outcome: "SUBMITTED", commandDigest: "abc" } }), "CHK_karryam_referral_campaign_pushes_digest");
  const ok = await client.karryamReferralCampaignPush.create({ data: { ...pushBase, mode: "APPROVAL", actionRequestId: randomUUID() } });
  assert.equal(ok.mode, "APPROVAL");

  for (const action of ["KARRYAM_REFERRAL_CAMPAIGN_CREATED", "KARRYAM_REFERRAL_CAMPAIGN_PUSHED", "KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ"]) {
    const audit = await client.auditLog.create({ data: { action, targetId: id, targetType: "karryam_referral_campaign" } });
    assert.equal(audit.action, action);
  }
});
