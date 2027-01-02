-- HQ control of KarryAm (build plan C2/C4), forward-only.
--
-- Centralized Admin (HQ) is now the only approval authority. A command that
-- needs an approval carries HQ's approval on the product delegation; Karryam
-- Admin verifies it and consumes it exactly once, in the same transaction
-- that records the operation intent. This table is that durable, append-only
-- consumption record (the evidence of who approved what).
--
-- The local approval workflow (approval_references) and the two-reviewer
-- high-risk certifications (high_risk_certifications) are retired. Their
-- rows are kept unchanged as historical evidence; the runtime role keeps
-- read access only (scripts/migrate.js), so nothing new can be written.

CREATE TABLE karryam_admin.hq_approval_consumptions (
  approval_id     uuid PRIMARY KEY,
  operation_id    uuid NOT NULL UNIQUE REFERENCES karryam_admin.operation_requests (id),
  requester_ref   text NOT NULL CHECK (requester_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$'),
  approver_ref    text NOT NULL CHECK (approver_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$'),
  section         text NOT NULL CHECK (section IN ('verification','referral','campaigns','support','customers','finance','pricing','operations','providers','vendors','platform','analytics')),
  command_digest  text NOT NULL CHECK (command_digest ~ '^sha256:[0-9a-f]{64}$'),
  approved_at     timestamptz NOT NULL,
  expires_at      timestamptz NOT NULL,
  consumed_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hq_approval_independent CHECK (approver_ref <> requester_ref),
  CONSTRAINT hq_approval_lifetime CHECK (expires_at > approved_at AND expires_at <= approved_at + interval '24 hours'),
  CONSTRAINT hq_approval_consumed_in_force CHECK (consumed_at < expires_at)
);

CREATE TRIGGER hq_approval_consumptions_no_update_delete BEFORE UPDATE OR DELETE ON karryam_admin.hq_approval_consumptions
  FOR EACH ROW EXECUTE FUNCTION karryam_admin.reject_mutation();
CREATE TRIGGER hq_approval_consumptions_no_truncate BEFORE TRUNCATE ON karryam_admin.hq_approval_consumptions
  FOR EACH STATEMENT EXECUTE FUNCTION karryam_admin.reject_mutation();
