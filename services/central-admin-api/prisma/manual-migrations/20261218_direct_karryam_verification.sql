-- The staging runner wraps the file and migration ledger entry in one transaction.
ALTER TABLE hq_verification_decisions
  DROP CONSTRAINT "CHK_hq_verification_decisions_action",
  ADD CONSTRAINT "CHK_hq_verification_decisions_action" CHECK (
    action IN ('APPROVE','REJECT','REQUEST_MORE_INFO','SUSPEND')
    OR (product_id = 'karryam' AND action = 'REOPEN_CASE'));

-- Keep historical commands, notes, actors and digests. Never touch in-flight
-- operations. A fresh confirmation must be based on the latest observation.
UPDATE product_action_requests SET status='CANCELLED', approval_expires_at=NULL, updated_at=now()
WHERE product_id='karryam' AND capability_id='karryam.verification.command.submit'
  AND status IN ('PENDING','APPROVED');
UPDATE hq_verification_decisions d
SET status='SUPERSEDED', failure_reason='FRESH_DECISION_REQUIRED', updated_at=now()
FROM product_action_requests r
WHERE d.action_request_id=r.id AND r.status='CANCELLED'
  AND d.product_id='karryam' AND r.product_id='karryam'
  AND r.capability_id='karryam.verification.command.submit' AND d.status='AWAITING_APPROVAL';
