-- Batch 2b gate, code review 1 CR1c-3 (FR-5, ADR-0006; OK-133): a teen's limit alert is one per
-- category, and its dedupe key holds that category, never an app id. The writer keys it so
-- (`alerts.limitReached`: `limit_reached:<child>:<date>:app_limit:<category>`); this CHECK is the
-- backstop the 072 CHECK (which reads `data` only) and the weekly check (OK-152) don't cover.
-- The category list is `PRODUCT_CATEGORIES` (packages/contracts visibility.ts), as 0xx's
-- `category_map` CHECK lists it.
--
-- `family_alerts` is a family-only table (no Track rows): no lock concern (README "Locks").
--
-- Rollback: ALTER TABLE family_alerts DROP CONSTRAINT family_alerts_category_key;

ALTER TABLE family_alerts ADD CONSTRAINT family_alerts_category_key CHECK (
  tier_at_write = 'detail'
  OR kind <> 'limit_reached'
  OR dedupe_key ~ ':(daily_budget|app_limit:(social|video|games|school|creativity|communication|browsing|other))$'
);
