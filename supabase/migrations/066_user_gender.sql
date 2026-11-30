-- Gender as a person-level attribute.
--
-- Supersedes players.gender (migration 065): gender now lives on user_profiles
-- so every user has it, the user can edit it themselves on their profile, and
-- it is captured at signup. The squad calculation reads user_profiles.gender
-- first, falling back to players.gender for any admin-set legacy value.

ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE user_profiles DROP CONSTRAINT IF EXISTS user_profiles_gender_chk;
ALTER TABLE user_profiles
  ADD CONSTRAINT user_profiles_gender_chk CHECK (gender IS NULL OR gender IN ('male', 'female'));

-- Capture gender through the signup wizard too (carried on the pending row
-- until the profile is created).
ALTER TABLE pending_signups ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE pending_signups DROP CONSTRAINT IF EXISTS pending_signups_gender_chk;
ALTER TABLE pending_signups
  ADD CONSTRAINT pending_signups_gender_chk CHECK (gender IS NULL OR gender IN ('male', 'female'));

-- Consolidate any gender already set on the players table into user_profiles.
UPDATE user_profiles up
SET gender = p.gender
FROM players p
WHERE p.user_id = up.user_id
  AND up.gender IS NULL
  AND p.gender IS NOT NULL;
