-- Preserve 006 for staff and 005 for delegated operators. Only the scheduled
-- service can certify a display-only revision of an existing staging contract.
CREATE OR REPLACE FUNCTION hq_integration.guard_staff_certification() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE parent hq_integration.hq_product_admin_contracts;
BEGIN
  IF NEW.status IN ('CERTIFIED','ACTIVE','SUPERSEDED')
     AND NEW.certified_by = NEW.validated_by
     AND NEW.operator_certification_decision_ref IS NULL THEN
    IF TG_OP='UPDATE' AND OLD.certified_by='service:pic-contract-maintenance'
        AND NEW.certification_evidence_ref IS DISTINCT FROM OLD.certification_evidence_ref THEN
      RAISE EXCEPTION 'immutable service evidence';
    END IF;
    IF NEW.certified_by = 'service:pic-contract-maintenance'
       AND NEW.certification_evidence_ref LIKE 'read-description-v1:%' THEN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'existing candidate required'; END IF;
      IF OLD.status IN ('CERTIFIED','ACTIVE','SUPERSEDED') THEN
        RETURN NEW;
      END IF;
      SELECT c.* INTO parent FROM hq_integration.hq_product_admins a
        JOIN hq_integration.hq_product_admin_contracts c ON c.id=a.current_contract_id
        WHERE a.id=NEW.product_admin_id AND c.product_admin_id=a.id AND c.status='ACTIVE'
          AND a.environment='staging' AND a.lifecycle_status='ENABLED';
      IF parent.id IS NULL OR NEW.status <> 'CERTIFIED' OR
         NEW.certification_evidence_ref IS DISTINCT FROM ('read-description-v1:' || parent.id || ':' || NEW.catalog_digest)
         OR (parent.catalog - 'capabilities') IS DISTINCT FROM (NEW.catalog - 'capabilities')
         OR jsonb_array_length(parent.catalog->'capabilities') IS DISTINCT FROM jsonb_array_length(NEW.catalog->'capabilities')
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements(parent.catalog->'capabilities') WITH ORDINALITY AS x(cap,n)
           CROSS JOIN LATERAL (SELECT NEW.catalog->'capabilities'->(x.n::int-1) AS cap) y
           WHERE (x.cap - 'description') IS DISTINCT FROM (y.cap - 'description')
              OR (x.cap IS DISTINCT FROM y.cap AND (x.cap->>'kind' IS DISTINCT FROM 'READ'
                  OR jsonb_typeof(y.cap->'description') IS DISTINCT FROM 'string'))
         ) THEN
        RAISE EXCEPTION 'service certification exceeds read description scope' USING ERRCODE='23514';
      END IF;
    ELSIF NEW.certified_by LIKE 'operator:%' OR NULLIF(trim(NEW.certification_evidence_ref), '') IS NULL
       OR NOT EXISTS (SELECT 1 FROM hq_integration.hq_product_admins
          WHERE id = NEW.product_admin_id AND environment = 'staging' AND product_id = 'karryam') THEN
      RAISE EXCEPTION 'hq_product_admin_contracts_certified requires independent certification' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
