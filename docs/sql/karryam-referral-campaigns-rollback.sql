-- Rollback for prisma/manual-migrations/20261206_karryam_referral_campaigns.sql.
-- Normal rollback of that migration is to stop using the feature (older code
-- never reads the tables). Drop them only with Admin DB owner approval, after
-- a verified backup: dropping them deletes every HQ-authored referral campaign
-- revision, the terms and conditions text and the push records (Karryam keeps
-- only digests, so the text cannot be recovered from Karryam). The audit
-- trail in admin_audit_logs stays. PostgreSQL cannot drop the added
-- AuditAction values; they are unused once the tables are gone.
-- The Mail rollback drill runs this first, newest rollback first, and the
-- roll-forward re-creates the tables.
BEGIN;
DROP TABLE IF EXISTS "karryam_referral_campaign_pushes";
DROP TABLE IF EXISTS "karryam_referral_campaign_terms";
DROP TABLE IF EXISTS "karryam_referral_campaign_revisions";
DROP TABLE IF EXISTS "karryam_referral_campaigns";
DROP FUNCTION IF EXISTS prevent_karryam_referral_campaign_evidence_mutation();
COMMIT;
