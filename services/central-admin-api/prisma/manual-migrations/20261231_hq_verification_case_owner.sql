-- The provider a vehicle case belongs to (same source service), so a
-- vehicle appears in its driver's or rider's profile. Additive; empty for
-- every other case. The next sync fills it from the product.
ALTER TABLE hq_verification_cases ADD COLUMN IF NOT EXISTS owner_id VARCHAR(128);
