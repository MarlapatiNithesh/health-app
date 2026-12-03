-- 012: Therapeutic & Goal Diet Plans + Manual Macro Target Mode
-- Preserves existing manual calorie_target / macro_targets rows as target_mode = 'manual'
-- while supporting user-selectable clinical & lifestyle diet presets from the Care tab.

ALTER TABLE nutrition_profiles
  ADD COLUMN IF NOT EXISTS active_diet_plan_key TEXT,
  ADD COLUMN IF NOT EXISTS target_mode TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS dietary_preference TEXT NOT NULL DEFAULT 'veg';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_nutrition_profiles_target_mode'
  ) THEN
    ALTER TABLE nutrition_profiles
      ADD CONSTRAINT chk_nutrition_profiles_target_mode
      CHECK (target_mode IN ('auto', 'preset', 'manual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_nutrition_profiles_dietary_preference'
  ) THEN
    ALTER TABLE nutrition_profiles
      ADD CONSTRAINT chk_nutrition_profiles_dietary_preference
      CHECK (dietary_preference IN ('veg', 'egg', 'non_veg'));
  END IF;
END $$;

-- Backfill existing users who already entered manual calorie or macro targets
UPDATE nutrition_profiles
   SET target_mode = 'manual'
 WHERE target_mode = 'auto'
   AND active_diet_plan_key IS NULL
   AND (
     calorie_target IS NOT NULL
     OR (macro_targets IS NOT NULL AND macro_targets <> '{}'::jsonb)
   );
