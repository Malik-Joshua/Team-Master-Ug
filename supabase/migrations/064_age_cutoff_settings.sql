-- Club age-group cut-off date.
--
-- Age groups (U13/U15/U17/U19/Senior) are calculated automatically from each
-- player's date of birth relative to this cut-off date, recalculated every
-- season (see lib/ageGroups.ts). Storing it as a club setting lets the admin
-- match their league's rule without any code change. Default is 1 January,
-- the most common cut-off.

ALTER TABLE club_settings
  ADD COLUMN IF NOT EXISTS age_cutoff_month SMALLINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS age_cutoff_day   SMALLINT NOT NULL DEFAULT 1;

-- Keep the values sane (a valid month, and a day that exists in any month).
ALTER TABLE club_settings
  DROP CONSTRAINT IF EXISTS club_settings_age_cutoff_month_chk,
  DROP CONSTRAINT IF EXISTS club_settings_age_cutoff_day_chk;
ALTER TABLE club_settings
  ADD CONSTRAINT club_settings_age_cutoff_month_chk CHECK (age_cutoff_month BETWEEN 1 AND 12),
  ADD CONSTRAINT club_settings_age_cutoff_day_chk   CHECK (age_cutoff_day BETWEEN 1 AND 31);
