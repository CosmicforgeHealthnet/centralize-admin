-- Registration identity and environment are immutable. Retain the separate
-- delegated operator proof trigger from migration 005.
ALTER TABLE hq_integration.hq_product_admin_contracts
  DROP CONSTRAINT hq_product_admin_contracts_certified,
  ADD CONSTRAINT hq_product_admin_contracts_certified CHECK (
    status NOT IN ('CERTIFIED','ACTIVE','SUPERSEDED') OR
    (certified_by IS NOT NULL AND certified_at IS NOT NULL)
  );

CREATE FUNCTION hq_integration.guard_staff_certification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('CERTIFIED','ACTIVE','SUPERSEDED')
     AND NEW.certified_by = NEW.validated_by
     AND NEW.operator_certification_decision_ref IS NULL
     AND (NEW.certified_by LIKE 'operator:%' OR NULLIF(trim(NEW.certification_evidence_ref), '') IS NULL
       OR NOT EXISTS (SELECT 1 FROM hq_integration.hq_product_admins
          WHERE id = NEW.product_admin_id AND environment = 'staging' AND product_id = 'karryam')) THEN
    RAISE EXCEPTION 'hq_product_admin_contracts_certified requires independent certification' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hq_product_admin_contracts_staff_certification BEFORE INSERT OR UPDATE
  ON hq_integration.hq_product_admin_contracts FOR EACH ROW EXECUTE FUNCTION hq_integration.guard_staff_certification();
