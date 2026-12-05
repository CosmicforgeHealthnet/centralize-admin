-- HQ Marketing: Karryam referral campaigns (Karryam admin-bridge build plan
-- C7, Wave 2 HQ4). HQ is the author and keeper of a campaign's text
-- (creative, prizes, terms and conditions); Karryam's referral-service keeps
-- only content digests on its administrative read surface. Each save of a
-- draft appends an immutable revision holding the full human-readable
-- configuration; each terms draft is an immutable record whose SHA-256 is
-- exactly what Karryam stores. Every command pushed to Karryam (directly, or
-- through an HQ product action request when it needs an approval) is recorded
-- append-only. Staff ids are plain references (no foreign key) so the record
-- outlives account changes; every step is also written to admin_audit_logs.
-- Additive only. Rollback: docs/sql/karryam-referral-campaigns-rollback.sql
-- (Admin DB owner approval and a verified backup first).

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_REVISED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_TERMS_DRAFTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_PUSHED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_PUSH_FAILED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_APPROVAL_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'KARRYAM_REFERRAL_CAMPAIGN_LIVE_READ';

-- CreateTable
CREATE TABLE "karryam_referral_campaigns" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "current_revision" INTEGER NOT NULL,
    "current_terms_revision" INTEGER,
    "created_by" VARCHAR(64) NOT NULL,
    "updated_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "karryam_referral_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "karryam_referral_campaign_revisions" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "note" VARCHAR(500),
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "karryam_referral_campaign_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "karryam_referral_campaign_terms" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" TEXT NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "requires_acceptance" BOOLEAN NOT NULL,
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "karryam_referral_campaign_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "karryam_referral_campaign_pushes" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "revision" INTEGER,
    "terms_revision" INTEGER,
    "command_id" UUID NOT NULL,
    "command_digest" VARCHAR(71) NOT NULL,
    "expected_version" INTEGER NOT NULL,
    "mode" VARCHAR(10) NOT NULL,
    "action_request_id" UUID,
    "outcome" VARCHAR(30) NOT NULL,
    "http_status" INTEGER,
    "reason" VARCHAR(128),
    "operation_id" VARCHAR(128),
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "karryam_referral_campaign_pushes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UQ_karryam_referral_campaigns_code" ON "karryam_referral_campaigns"("code");

-- CreateIndex
CREATE UNIQUE INDEX "UQ_karryam_referral_campaign_revisions_campaign_revision" ON "karryam_referral_campaign_revisions"("campaign_id", "revision");

-- CreateIndex
CREATE INDEX "IDX_karryam_referral_campaign_revisions_digest" ON "karryam_referral_campaign_revisions"("content_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "UQ_karryam_referral_campaign_terms_campaign_revision" ON "karryam_referral_campaign_terms"("campaign_id", "revision");

-- CreateIndex
CREATE INDEX "IDX_karryam_referral_campaign_terms_digest" ON "karryam_referral_campaign_terms"("content_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "UQ_karryam_referral_campaign_pushes_command" ON "karryam_referral_campaign_pushes"("command_id");

-- CreateIndex
CREATE INDEX "IDX_karryam_referral_campaign_pushes_campaign" ON "karryam_referral_campaign_pushes"("campaign_id", "created_at");

-- AddForeignKey
ALTER TABLE "karryam_referral_campaign_revisions" ADD CONSTRAINT "FK_karryam_referral_campaign_revisions_campaign" FOREIGN KEY ("campaign_id") REFERENCES "karryam_referral_campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "karryam_referral_campaign_terms" ADD CONSTRAINT "FK_karryam_referral_campaign_terms_campaign" FOREIGN KEY ("campaign_id") REFERENCES "karryam_referral_campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "karryam_referral_campaign_pushes" ADD CONSTRAINT "FK_karryam_referral_campaign_pushes_campaign" FOREIGN KEY ("campaign_id") REFERENCES "karryam_referral_campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Integrity: Karryam's campaign code grammar, positive revisions, labelled
-- digests, terms within Karryam's 6000-byte limit, known push modes and
-- outcomes, and an action request exactly for approval-mode pushes.
ALTER TABLE "karryam_referral_campaigns"
  ADD CONSTRAINT "CHK_karryam_referral_campaigns_code" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{2,39}$'),
  ADD CONSTRAINT "CHK_karryam_referral_campaigns_revision" CHECK ("current_revision" >= 1 AND ("current_terms_revision" IS NULL OR "current_terms_revision" >= 1));

ALTER TABLE "karryam_referral_campaign_revisions"
  ADD CONSTRAINT "CHK_karryam_referral_campaign_revisions_revision" CHECK ("revision" >= 1),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_revisions_digest" CHECK ("content_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_revisions_content" CHECK (jsonb_typeof("content") = 'object');

ALTER TABLE "karryam_referral_campaign_terms"
  ADD CONSTRAINT "CHK_karryam_referral_campaign_terms_revision" CHECK ("revision" >= 1),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_terms_digest" CHECK ("content_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_terms_body" CHECK (octet_length("body") BETWEEN 1 AND 6000);

ALTER TABLE "karryam_referral_campaign_pushes"
  ADD CONSTRAINT "CHK_karryam_referral_campaign_pushes_digest" CHECK ("command_digest" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_pushes_version" CHECK ("expected_version" >= 0),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_pushes_mode" CHECK ("mode" IN ('DIRECT', 'APPROVAL')),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_pushes_outcome" CHECK ("outcome" IN ('SUBMITTED', 'REFUSED', 'FAILED', 'AWAITING_APPROVAL')),
  ADD CONSTRAINT "CHK_karryam_referral_campaign_pushes_request" CHECK (("mode" = 'APPROVAL') = ("action_request_id" IS NOT NULL));

-- Revisions, terms and push records are evidence of what HQ authored and
-- sent: append-only.
CREATE OR REPLACE FUNCTION prevent_karryam_referral_campaign_evidence_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'karryam referral campaign revisions, terms and pushes are append-only' USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER "TRG_karryam_referral_campaign_revisions_immutable"
  BEFORE UPDATE OR DELETE ON "karryam_referral_campaign_revisions"
  FOR EACH ROW EXECUTE FUNCTION prevent_karryam_referral_campaign_evidence_mutation();

CREATE TRIGGER "TRG_karryam_referral_campaign_terms_immutable"
  BEFORE UPDATE OR DELETE ON "karryam_referral_campaign_terms"
  FOR EACH ROW EXECUTE FUNCTION prevent_karryam_referral_campaign_evidence_mutation();

CREATE TRIGGER "TRG_karryam_referral_campaign_pushes_immutable"
  BEFORE UPDATE OR DELETE ON "karryam_referral_campaign_pushes"
  FOR EACH ROW EXECUTE FUNCTION prevent_karryam_referral_campaign_evidence_mutation();
