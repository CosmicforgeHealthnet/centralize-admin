-- HQ product action requests (Karryam admin-bridge build plan, contract C2).
-- A staff member asks to run one typed product command; a different staff
-- member with EDIT on the same product section, who leads an owning
-- department or holds the SUPER/EXECUTIVE tier, approves it with a recent MFA
-- step-up; the requester then executes it once through Product Integration
-- Core with an approval claim bound to the command digest. Additive only.
-- Staff ids are kept as plain references (no foreign key) so the audit trail
-- outlives account changes; every step is also written to admin_audit_logs.
-- Rollback: stop using the feature; the table can stay (no row is read by
-- older code).

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_APPROVED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_REJECTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_CANCELLED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_EXECUTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_ACTION_REQUEST_EXECUTION_FAILED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRODUCT_OPERATION_SUBMITTED';

-- CreateTable
CREATE TABLE "product_action_requests" (
    "id" UUID NOT NULL,
    "product_id" VARCHAR(32) NOT NULL,
    "module" VARCHAR(32) NOT NULL,
    "section" VARCHAR(64) NOT NULL,
    "capability_id" VARCHAR(128) NOT NULL,
    "command" JSONB NOT NULL,
    "command_digest" VARCHAR(71) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "approval_required" BOOLEAN NOT NULL,
    "risk" VARCHAR(8),
    "contract_revision" INTEGER,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "requester_id" VARCHAR(64) NOT NULL,
    "approver_id" VARCHAR(64),
    "decision_note" VARCHAR(1000),
    "decided_at" TIMESTAMPTZ(6),
    "approval_expires_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "executed_at" TIMESTAMPTZ(6),
    "execution_http_status" INTEGER,
    "execution_reason" VARCHAR(128),
    "operation_id" VARCHAR(128),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_action_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IDX_product_action_requests_product_status" ON "product_action_requests"("product_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "IDX_product_action_requests_requester" ON "product_action_requests"("requester_id", "created_at");

-- Integrity: known statuses, labelled digests, an approver who is never the
-- requester, a decision before any approval expiry, and approvals that last
-- at most 24 hours.
ALTER TABLE "product_action_requests"
  ADD CONSTRAINT "CHK_product_action_requests_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXECUTING', 'EXECUTED', 'EXECUTION_FAILED')),
  ADD CONSTRAINT "CHK_product_action_requests_digest" CHECK ("command_digest" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "CHK_product_action_requests_independent" CHECK ("approver_id" IS NULL OR "approver_id" <> "requester_id"),
  ADD CONSTRAINT "CHK_product_action_requests_expiry" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + interval '24 hours'),
  ADD CONSTRAINT "CHK_product_action_requests_approval_window" CHECK ("approval_expires_at" IS NULL OR ("decided_at" IS NOT NULL AND "approval_expires_at" > "decided_at" AND "approval_expires_at" <= "decided_at" + interval '24 hours')),
  ADD CONSTRAINT "CHK_product_action_requests_decided" CHECK (("status" IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'EXECUTION_FAILED')) = ("approval_expires_at" IS NOT NULL AND "approver_id" IS NOT NULL));
