-- HQ verification inbox (Karryam admin-bridge build plan C6, Wave 2 HQ3).
-- One product-neutral queue of product verification cases, labelled with
-- where each came from (product, source service, subject type), plus the HQ
-- decisions taken on them. Cases are an observed mirror: they are written
-- only from product reads through Product Integration Core and never by a
-- decision. A decision records the typed command HQ sent; its outcome is
-- confirmed only by a later observation (readback or sync), never assumed.
-- No document content is stored: only opaque document references.
-- Additive only. Staff ids are plain references (no foreign key) so the
-- trail outlives account changes; every step is also in admin_audit_logs.
-- Rollback: docs/sql/hq-verification-inbox-rollback.sql.

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VERIFICATION_INBOX_SYNCED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VERIFICATION_CASE_DECISION_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VERIFICATION_CASE_DECISION_SUBMITTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VERIFICATION_CASE_DECISION_FAILED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VERIFICATION_CASE_DECISION_READBACK';

-- CreateTable
CREATE TABLE "hq_verification_cases" (
    "id" UUID NOT NULL,
    "product_id" VARCHAR(32) NOT NULL,
    "case_kind" VARCHAR(64) NOT NULL,
    "case_reference" VARCHAR(128) NOT NULL,
    "source_service" VARCHAR(128) NOT NULL,
    "subject_type" VARCHAR(64) NOT NULL,
    "subject_id" VARCHAR(128),
    "organization_id" VARCHAR(128),
    "status" VARCHAR(64) NOT NULL,
    "source_version" INTEGER,
    "reason_code" VARCHAR(128),
    "scope_market" VARCHAR(64) NOT NULL,
    "scope_organization" VARCHAR(64) NOT NULL,
    "scope_zone" VARCHAR(64),
    "scope_tenant" VARCHAR(64),
    "document_refs" JSONB NOT NULL DEFAULT '[]',
    "snapshot_etag" VARCHAR(64),
    "observed_via" VARCHAR(160) NOT NULL,
    "source_created_at" TIMESTAMPTZ(6),
    "source_updated_at" TIMESTAMPTZ(6),
    "first_observed_at" TIMESTAMPTZ(6) NOT NULL,
    "last_observed_at" TIMESTAMPTZ(6) NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_verification_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hq_verification_decisions" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "product_id" VARCHAR(32) NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "reason_code" VARCHAR(64) NOT NULL,
    "note" VARCHAR(1000) NOT NULL,
    "mode" VARCHAR(16) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "expected_version" INTEGER NOT NULL,
    "capability_id" VARCHAR(128) NOT NULL,
    "command_id" UUID NOT NULL,
    "command_digest" VARCHAR(71) NOT NULL,
    "action_request_id" UUID,
    "requester_id" VARCHAR(64) NOT NULL,
    "operation_id" VARCHAR(128),
    "product_http_status" INTEGER,
    "product_status" VARCHAR(64),
    "failure_reason" VARCHAR(128),
    "submitted_at" TIMESTAMPTZ(6),
    "confirmed_status" VARCHAR(64),
    "confirmed_version" INTEGER,
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_verification_decisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FK_hq_verification_decisions_case" FOREIGN KEY ("case_id") REFERENCES "hq_verification_cases"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

-- CreateIndex
CREATE UNIQUE INDEX "UQ_hq_verification_cases_source" ON "hq_verification_cases"("product_id", "case_kind", "case_reference");

-- CreateIndex
CREATE INDEX "IDX_hq_verification_cases_queue" ON "hq_verification_cases"("product_id", "status", "last_observed_at");

-- CreateIndex
CREATE INDEX "IDX_hq_verification_cases_origin" ON "hq_verification_cases"("source_service", "subject_type");

-- CreateIndex
CREATE UNIQUE INDEX "UQ_hq_verification_decisions_command" ON "hq_verification_decisions"("command_id");

-- CreateIndex
CREATE INDEX "IDX_hq_verification_decisions_case" ON "hq_verification_decisions"("case_id", "created_at");

-- One open decision per case at a time (a second one would race the first
-- on the same source version).
CREATE UNIQUE INDEX "UQ_hq_verification_decisions_open" ON "hq_verification_decisions"("case_id") WHERE "status" IN ('AWAITING_APPROVAL', 'SUBMITTING', 'SUBMITTED');

ALTER TABLE "hq_verification_cases"
  ADD CONSTRAINT "CHK_hq_verification_cases_version" CHECK ("source_version" IS NULL OR "source_version" >= 0),
  ADD CONSTRAINT "CHK_hq_verification_cases_row_version" CHECK ("row_version" >= 1),
  ADD CONSTRAINT "CHK_hq_verification_cases_observed" CHECK ("last_observed_at" >= "first_observed_at"),
  ADD CONSTRAINT "CHK_hq_verification_cases_documents" CHECK (jsonb_typeof("document_refs") = 'array');

ALTER TABLE "hq_verification_decisions"
  ADD CONSTRAINT "CHK_hq_verification_decisions_action" CHECK ("action" IN ('APPROVE', 'REJECT', 'REQUEST_MORE_INFO', 'SUSPEND')),
  ADD CONSTRAINT "CHK_hq_verification_decisions_mode" CHECK ("mode" IN ('DIRECT', 'APPROVAL')),
  ADD CONSTRAINT "CHK_hq_verification_decisions_status" CHECK ("status" IN ('AWAITING_APPROVAL', 'SUBMITTING', 'SUBMITTED', 'FAILED', 'CANCELLED', 'CONFIRMED', 'SUPERSEDED')),
  ADD CONSTRAINT "CHK_hq_verification_decisions_digest" CHECK ("command_digest" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "CHK_hq_verification_decisions_approval" CHECK (("mode" = 'APPROVAL') = ("action_request_id" IS NOT NULL)),
  ADD CONSTRAINT "CHK_hq_verification_decisions_version" CHECK ("expected_version" >= 0),
  ADD CONSTRAINT "CHK_hq_verification_decisions_confirmed" CHECK (("status" = 'CONFIRMED') = ("confirmed_at" IS NOT NULL));
