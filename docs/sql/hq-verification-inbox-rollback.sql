-- Rollback for prisma/manual-migrations/20261206_hq_verification_inbox.sql.
-- Normal rollback of that migration is to stop using the feature (older code
-- never reads the tables). Drop them only with Admin DB owner approval, after
-- a verified backup: dropping them deletes the HQ verification inbox mirror
-- (re-buildable by a sync from the product admins) and the record of HQ
-- verification decisions (the audit trail in admin_audit_logs stays).
-- PostgreSQL cannot drop the added AuditAction values; they are unused once
-- the tables are gone. The Mail rollback drill runs this first, newest
-- rollback first, and the roll-forward re-creates the tables.
BEGIN;
DROP TABLE IF EXISTS "hq_verification_decisions";
DROP TABLE IF EXISTS "hq_verification_cases";
COMMIT;
