-- Rollback for prisma/manual-migrations/20261205_product_action_requests.sql.
-- Normal rollback of that migration is to stop using the feature (older code
-- never reads the table). Drop it only with Admin DB owner approval, after a
-- verified backup: dropping it deletes every HQ product action request and
-- its decision (the audit trail in admin_audit_logs stays). PostgreSQL cannot
-- drop the added AuditAction values; they are unused once the table is gone.
-- The Mail rollback drill runs this first, newest rollback first, and the
-- roll-forward re-creates the table.
BEGIN;
DROP TABLE IF EXISTS "product_action_requests";
COMMIT;
