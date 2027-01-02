-- Which part of a business a vendor verification case checks (IDENTITY,
-- BUSINESS, BANK, LOCATION, BRAND, FOOD_KITCHEN), so the queue can tell a
-- vendor's cases apart. Additive; empty for other case families.
-- Earlier vendor cases were filed as fleet companies (COMPANY / OTHER):
-- the next sync re-observes and re-files them as VENDOR / VENDOR_BRANCH.
ALTER TABLE hq_verification_cases ADD COLUMN IF NOT EXISTS check_type VARCHAR(64);
