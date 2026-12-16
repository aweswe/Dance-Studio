-- 0024_consolidated_fixes.sql
-- Consolidated fixes for partial/custom fees, expanded pricing plans, and terms acceptance tracking.

-- 1. Allow multiple / partial payments for the same student within a calendar month,
--    while keeping online gateway orders idempotent per (payment_order_id, for_month).
DROP INDEX IF EXISTS fee_payments_student_month_unique;

CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_order_month_unique
  ON fee_payments (payment_order_id, for_month)
  WHERE payment_order_id IS NOT NULL AND for_month IS NOT NULL;

-- 2. Expand payment_orders.plan CHECK constraint so all plans, custom links & rental orders can persist naturally
ALTER TABLE payment_orders DROP CONSTRAINT IF EXISTS payment_orders_plan_check;
ALTER TABLE payment_orders
  ADD CONSTRAINT payment_orders_plan_check CHECK (
    plan IS NULL OR plan IN (
      'monthly',
      'quarterly',
      'half-yearly',
      'annual',
      'drop-in',
      'all-access',
      'sibling',
      'zumba',
      'yoga',
      'custom',
      'studio_rental'
    )
  );

-- 3. Track mandatory Terms & Conditions acceptance timestamps on students & instructors
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;

ALTER TABLE instructors
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;
